import { runAssistantAction } from "@/lib/assistant-actions";
import { runAsAssistant } from "@/lib/session";
import { json, withAssistantKey } from "../respond";

/**
 * POST /api/assistant/actions  {"action": "assignToBucket", "fields": {...}}
 * Runs one of the app's own actions as the configured login. List and field
 * names: docs/assistant-api.md.
 */
export async function POST(request: Request) {
  return withAssistantKey(request, async (user) => {
    let body: { action?: unknown; fields?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ error: "Body must be JSON" }, 400);
    }
    if (typeof body.action !== "string") {
      return json({ error: "action (string) is required" }, 400);
    }
    const fields =
      body.fields && typeof body.fields === "object" && !Array.isArray(body.fields)
        ? (body.fields as Record<string, unknown>)
        : {};
    const outcome = await runAsAssistant(user, () =>
      runAssistantAction(body.action as string, fields),
    );
    return outcome.ok
      ? json({ ok: true, result: outcome.result })
      : json({ error: outcome.error }, outcome.status);
  });
}
