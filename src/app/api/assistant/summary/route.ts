import { getDb } from "@/db";
import { assistantSummary } from "@/lib/assistant";
import { json, withAssistantKey } from "../respond";

/** GET /api/assistant/summary: Available, buckets, goals, accounts, recent activity. */
export async function GET(request: Request) {
  return withAssistantKey(request, async ({ householdId }) =>
    json(await assistantSummary(getDb(), householdId)),
  );
}
