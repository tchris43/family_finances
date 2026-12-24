import { getDb } from "@/db";
import { buildHouseholdBackup } from "@/lib/backup";
import { json, withAssistantKey } from "../respond";

/**
 * GET /api/assistant/export: every row the household has (same as the app's
 * backup download; password hashes left out), with the ids actions need.
 */
export async function GET(request: Request) {
  return withAssistantKey(request, async ({ householdId }) =>
    json(await buildHouseholdBackup(getDb(), householdId)),
  );
}
