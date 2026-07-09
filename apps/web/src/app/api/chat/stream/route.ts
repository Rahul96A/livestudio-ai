import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import { prisma } from "@livestudio/db";
import { streamCompletion, type ChatMessage, type ContentPart } from "@livestudio/ai";
import { sendMessageSchema } from "@livestudio/shared/schemas";
import { calcCostMicroUsd, getModel } from "@livestudio/shared/models";
import { planAllowsModel } from "@livestudio/shared/plans";
import { truncate } from "@livestudio/shared/utils";
import type { ChatStreamEvent } from "@livestudio/shared/events";
import { ensureUserFromClerk } from "@/server/services/user";
import { assertHasCredits, debitForAiUsage } from "@/server/services/credits";
import { checkRateLimit, RATE_LIMITS } from "@/server/rate-limit";
import { buildProjectContext } from "@livestudio/agents";
import { isAppError } from "@livestudio/shared/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/chat/stream — the conversational AI endpoint.
 *
 * Accepts a user message (optionally branching from parentMessageId),
 * streams the assistant reply as SSE ChatStreamEvents, and persists the
 * full exchange with token usage, cost, artifacts, and branch pointers.
 * Stop-generation works by aborting the fetch: the partial message is
 * persisted with finishReason "aborted".
 */

const SYSTEM_PROMPT_BASE = `You are LiveStudio AI, an expert software engineer embedded in a live coding workspace. You collaborate with the user on their project.

Guidelines:
- Be direct and concrete. Show code, not vague descriptions.
- Use fenced code blocks with a language tag for all code. When producing a complete, self-contained file or document worth keeping, put it in a code fence — the workspace extracts these as artifacts.
- When the user asks you to build or change something in their project, tell them to use Agent mode (the ⚡ toggle) so you can edit files directly — then briefly outline what you would do.
- You can see the project's file tree and key files in the context below. Reference real paths.
- Keep explanations tight; senior-engineer tone.`;

function sseEncode(event: ChatStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Extract fenced code blocks over 10 lines as artifacts. */
function extractArtifacts(text: string): Array<{
  kind: string;
  title: string;
  language: string | null;
  content: string;
}> {
  const artifacts: Array<{ kind: string; title: string; language: string | null; content: string }> = [];
  const re = /```([a-zA-Z0-9+#-]*)(?:[ \t]+([^\n]*))?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = re.exec(text)) !== null) {
    const language = match[1] || null;
    const meta = (match[2] ?? "").trim();
    const content = match[3] ?? "";
    if (content.split("\n").length < 10) continue;
    index += 1;
    const kind =
      language === "html"
        ? "html"
        : language === "mermaid"
          ? "mermaid"
          : language === "svg"
            ? "svg"
            : language === "json"
              ? "json"
              : language === "markdown" || language === "md"
                ? "markdown"
                : "code";
    artifacts.push({
      kind,
      title: meta || `${language || "code"} snippet ${index}`,
      language,
      content,
    });
  }
  return artifacts;
}

export async function POST(req: NextRequest): Promise<Response> {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = await ensureUserFromClerk(clerkUserId);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let input;
  try {
    input = sendMessageSchema.parse(await req.json());
  } catch (e) {
    return Response.json({ error: "Invalid request", details: String(e) }, { status: 400 });
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: input.conversationId },
    include: { project: { include: { workspace: true } } },
  });
  if (!conversation || conversation.deletedAt) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  // Authorization: must be workspace member or project collaborator
  const membership = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: conversation.project.workspaceId,
        userId: user.id,
      },
    },
  });
  const collaborator = membership
    ? null
    : await prisma.projectCollaborator.findUnique({
        where: {
          projectId_userId: { projectId: conversation.projectId, userId: user.id },
        },
      });
  if (!membership && !collaborator) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await checkRateLimit(RATE_LIMITS.chatSend, user.id);
    await assertHasCredits(conversation.project.workspaceId);
  } catch (e) {
    if (isAppError(e)) {
      return Response.json({ error: e.message, code: e.code }, { status: e.httpStatus });
    }
    throw e;
  }

  const model = getModel(input.modelId);
  if (!planAllowsModel(conversation.project.workspace.plan, model.minPlan)) {
    return Response.json(
      { error: `${model.label} requires the ${model.minPlan} plan` },
      { status: 402 },
    );
  }

  // Determine parent: explicit (branch/edit) or current active leaf
  const parentId = input.parentMessageId ?? conversation.activeLeafId ?? null;
  if (parentId) {
    const parent = await prisma.message.findFirst({
      where: { id: parentId, conversationId: conversation.id },
      select: { id: true },
    });
    if (!parent) {
      return Response.json({ error: "Parent message not found" }, { status: 400 });
    }
  }

  // Persist the user message
  const userParts: ContentPart[] = [{ type: "text", text: input.content }];
  for (const att of input.attachments) {
    if (att.mimeType.startsWith("image/")) {
      userParts.push({ type: "image", mimeType: att.mimeType, dataBase64: att.dataBase64 });
    }
  }
  const userMessage = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      userId: user.id,
      role: "USER",
      parts: userParts as unknown as object[],
      text: input.content,
      parentId,
    },
  });

  // Build history along the branch (walk up from the user message)
  const historyRows: Array<{ role: string; parts: unknown }> = [];
  {
    let cursor: string | null = userMessage.parentId;
    const chain: Array<{ role: string; parts: unknown; parentId: string | null }> = [];
    while (cursor) {
      const row: { role: string; parts: unknown; parentId: string | null } | null =
        await prisma.message.findUnique({
          where: { id: cursor },
          select: { role: true, parts: true, parentId: true },
        });
      if (!row) break;
      chain.push(row);
      cursor = row.parentId;
    }
    chain.reverse();
    historyRows.push(...chain);
  }

  const history: ChatMessage[] = historyRows
    .filter((m) => m.role === "USER" || m.role === "ASSISTANT")
    .slice(-40)
    .map((m) => ({
      role: m.role === "USER" ? ("user" as const) : ("assistant" as const),
      parts: (m.parts as ContentPart[]).filter(
        (p) => p.type === "text" || p.type === "image",
      ),
    }));
  history.push({ role: "user", parts: userParts });

  const projectContext = await buildProjectContext(prisma, conversation.projectId);
  const system = `${SYSTEM_PROMPT_BASE}\n\n## Project context\n${truncate(projectContext, 24_000)}`;

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  req.signal.addEventListener("abort", () => abortController.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) =>
        controller.enqueue(encoder.encode(sseEncode(event)));

      let text = "";
      let reasoning = "";
      let finishReason = "stop";
      let usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
      const startedAt = Date.now();

      // Create the assistant row up-front so the id is stable for the client
      const assistantMessage = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: "ASSISTANT",
          parts: [],
          text: "",
          parentId: userMessage.id,
          modelId: input.modelId,
        },
      });

      send({ type: "message_start", messageId: assistantMessage.id, modelId: input.modelId });

      try {
        for await (const chunk of streamCompletion(
          {
            modelId: input.modelId,
            system,
            messages: history,
            maxOutputTokens: Math.min(model.maxOutputTokens, 16_000),
            temperature: 0.5,
            reasoningEffort: input.reasoningEffort,
          },
          abortController.signal,
        )) {
          if (chunk.type === "text") {
            text += chunk.delta;
            send({ type: "text_delta", delta: chunk.delta });
          } else if (chunk.type === "reasoning") {
            reasoning += chunk.delta;
            send({ type: "reasoning_delta", delta: chunk.delta });
          } else if (chunk.type === "finish") {
            finishReason = chunk.reason;
            usage = chunk.usage;
          }
        }
      } catch (e) {
        if (abortController.signal.aborted) {
          finishReason = "aborted";
        } else {
          finishReason = "error";
          const message = e instanceof Error ? e.message : "Provider error";
          send({ type: "error", message, code: "PROVIDER_ERROR" });
          await prisma.message.update({
            where: { id: assistantMessage.id },
            data: { error: message.slice(0, 1000) },
          });
        }
      }

      // Persist final assistant state
      const parts: ContentPart[] = [];
      if (reasoning) {
        parts.push({ type: "text", text: "" }); // keep index 0 stable for text
      }
      const storedParts: Array<Record<string, unknown>> = [];
      if (reasoning) storedParts.push({ type: "reasoning", text: reasoning });
      if (text) storedParts.push({ type: "text", text });

      const artifacts = extractArtifacts(text);
      const costMicroUsd = calcCostMicroUsd(
        input.modelId,
        usage.inputTokens,
        usage.outputTokens,
      );

      await prisma.$transaction(async (tx) => {
        await tx.message.update({
          where: { id: assistantMessage.id },
          data: {
            parts: storedParts as unknown as object[],
            text,
            finishReason,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            reasoningTokens: usage.reasoningTokens,
            costMicroUsd,
            latencyMs: Date.now() - startedAt,
            artifacts: {
              create: artifacts.map((a) => ({
                kind: a.kind,
                title: a.title.slice(0, 200),
                language: a.language,
                content: a.content,
              })),
            },
          },
        });
        await tx.conversation.update({
          where: { id: conversation.id },
          data: {
            activeLeafId: assistantMessage.id,
            modelId: input.modelId,
            ...(conversation.title === "New chat"
              ? { title: truncate(input.content.replace(/\s+/g, " "), 60) }
              : {}),
          },
        });
        if (usage.inputTokens + usage.outputTokens > 0) {
          await tx.usageRecord.create({
            data: {
              workspaceId: conversation.project.workspaceId,
              userId: user.id,
              kind: "AI_CHAT",
              modelId: input.modelId,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              costMicroUsd,
              ref: assistantMessage.id,
            },
          });
        }
      });

      if (costMicroUsd > 0n) {
        await debitForAiUsage({
          workspaceId: conversation.project.workspaceId,
          costMicroUsd,
          ref: assistantMessage.id,
        });
      }

      const createdArtifacts = await prisma.artifact.findMany({
        where: { messageId: assistantMessage.id },
      });
      for (const artifact of createdArtifacts) {
        send({
          type: "artifact",
          artifact: {
            id: artifact.id,
            kind: artifact.kind as "code",
            title: artifact.title,
            language: artifact.language ?? undefined,
            content: artifact.content,
            version: artifact.version,
          },
        });
      }

      send({
        type: "message_end",
        messageId: assistantMessage.id,
        finishReason,
        usage,
      });
      controller.close();
      void parts;
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
