import { Webhook } from "svix";
import { headers } from "next/headers";
import {
  createUserWithWorkspace,
  softDeleteUserByClerkId,
  syncUserFromClerk,
} from "@/server/services/user";

export const runtime = "nodejs";

/**
 * Clerk webhook: keeps local users in sync with identity events.
 * Verified with svix signatures; unverified requests are rejected.
 */

interface ClerkUserEventData {
  id: string;
  email_addresses: Array<{ id: string; email_address: string }>;
  primary_email_address_id: string | null;
  first_name: string | null;
  last_name: string | null;
  image_url: string | null;
}

interface ClerkEvent {
  type: string;
  data: ClerkUserEventData;
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.CLERK_WEBHOOK_SECRET;
  if (!secret) {
    return Response.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const headerPayload = await headers();
  const svixId = headerPayload.get("svix-id");
  const svixTimestamp = headerPayload.get("svix-timestamp");
  const svixSignature = headerPayload.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature) {
    return Response.json({ error: "Missing svix headers" }, { status: 400 });
  }

  const body = await req.text();
  let event: ClerkEvent;
  try {
    event = new Webhook(secret).verify(body, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    }) as ClerkEvent;
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  const data = event.data;
  const primaryEmail =
    data.email_addresses?.find((e) => e.id === data.primary_email_address_id)
      ?.email_address ??
    data.email_addresses?.[0]?.email_address ??
    null;
  const name = [data.first_name, data.last_name].filter(Boolean).join(" ") || null;

  switch (event.type) {
    case "user.created":
      if (primaryEmail) {
        await createUserWithWorkspace({
          clerkId: data.id,
          email: primaryEmail,
          name,
          imageUrl: data.image_url,
        });
      }
      break;
    case "user.updated":
      await syncUserFromClerk({
        clerkId: data.id,
        email: primaryEmail,
        name,
        imageUrl: data.image_url,
      });
      break;
    case "user.deleted":
      await softDeleteUserByClerkId(data.id);
      break;
  }

  return Response.json({ received: true });
}
