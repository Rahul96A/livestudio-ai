import { z } from "zod";
import { truncate } from "@livestudio/shared/utils";
import { defineTool } from "./registry";
import { fail, ok } from "./context";
import { isPrivateHostname } from "./net-guard";

/**
 * Web tools: search (Tavily) and fetch (with SSRF protection).
 */

interface TavilyResult {
  title: string;
  url: string;
  content: string;
  score: number;
}

export const webSearchTool = defineTool({
  name: "web_search",
  description:
    "Search the web for documentation, error messages, or library usage. Returns titles, URLs, and content snippets.",
  schema: z.object({
    query: z.string().min(2).max(400),
    max_results: z.number().int().min(1).max(10).default(5),
  }),
  async execute(args) {
    const apiKey = process.env.TAVILY_API_KEY;
    if (!apiKey) {
      return fail(
        "Web search is not configured on this deployment (TAVILY_API_KEY missing).",
      );
    }
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query: args.query,
        max_results: args.max_results,
        search_depth: "basic",
      }),
    });
    if (!res.ok) {
      return fail(`Search failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { results?: TavilyResult[] };
    const results = data.results ?? [];
    if (results.length === 0) return ok("No results.");
    return ok(
      results
        .map(
          (r, i) =>
            `${i + 1}. ${r.title}\n   ${r.url}\n   ${truncate(r.content.replace(/\s+/g, " "), 400)}`,
        )
        .join("\n\n"),
    );
  },
});

export const fetchUrlTool = defineTool({
  name: "fetch_url",
  description:
    "Fetch a public HTTP(S) URL and return its text content (HTML is reduced to readable text). Use for reading docs or API responses.",
  schema: z.object({
    url: z.string().url().max(2000),
  }),
  async execute(args) {
    const parsed = new URL(args.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return fail("Only http/https URLs are allowed");
    }
    if (await isPrivateHostname(parsed.hostname)) {
      return fail("Fetching private/internal addresses is not allowed");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(args.url, {
        signal: controller.signal,
        redirect: "follow",
        headers: { "user-agent": "LiveStudioAI/1.0 (+https://livestudio.ai)" },
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (
        !contentType.includes("text/") &&
        !contentType.includes("json") &&
        !contentType.includes("xml")
      ) {
        return fail(`Unsupported content type: ${contentType}`);
      }
      const raw = await res.text();
      const text = contentType.includes("html") ? htmlToText(raw) : raw;
      return ok(`HTTP ${res.status}\n\n${truncate(text, 50_000)}`);
    } catch (e) {
      return fail(
        e instanceof DOMException && e.name === "AbortError"
          ? "Fetch timed out after 20s"
          : `Fetch failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  },
});

/** Strip scripts/styles/tags and collapse whitespace for LLM consumption. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}
