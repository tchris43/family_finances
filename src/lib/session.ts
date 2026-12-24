import { AsyncLocalStorage } from "node:async_hooks";
import type { Session } from "next-auth";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { scopedDb } from "@/lib/scoped-db";

type AssistantUser = { id: string; email: string; householdId: string };

/**
 * Set only by /api/assistant, after the key check, for the length of one
 * action call. Lets that call run the app's own server actions as the
 * configured login, so Claude gets exactly the app's validation and math.
 * AUDIT: nothing else may call runAsAssistant; it skips the cookie check.
 */
const assistantUser = new AsyncLocalStorage<AssistantUser>();

export function runAsAssistant<T>(user: AssistantUser, fn: () => Promise<T>) {
  return assistantUser.run(user, fn);
}

export function isAssistantCall(): boolean {
  return assistantUser.getStore() !== undefined;
}

export async function requireSession() {
  const asAssistant = assistantUser.getStore();
  const session: Session | null = asAssistant
    ? ({
        user: asAssistant,
        expires: new Date(Date.now() + 60_000).toISOString(),
      } as Session)
    : await auth();
  if (!session?.user?.householdId) {
    throw new Error("Unauthorized");
  }
  const householdId = session.user.householdId;
  const db = getDb();
  return {
    session,
    householdId,
    db,
    /** Household-bound query helper — prefer this over raw `db` for tenant tables. */
    scoped: scopedDb(db, householdId),
  };
}
