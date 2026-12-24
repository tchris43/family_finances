import { getDb } from "@/db";
import { assistantAddTransaction } from "@/lib/assistant";
import { json, refreshPages, withAssistantKey } from "../respond";

/** POST /api/assistant/transactions: add an expense or income. See docs/assistant-api.md. */
export async function POST(request: Request) {
  return withAssistantKey(request, async ({ householdId }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Body must be JSON" }, 400);
    }
    const result = await assistantAddTransaction(getDb(), householdId, body);
    if (!result.ok) return json({ error: result.error }, 400);
    refreshPages();
    return json(result.transaction, 201);
  });
}
