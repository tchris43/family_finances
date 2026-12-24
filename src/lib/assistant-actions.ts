import {
  adjustAccountBalance,
  createAccount,
  setMainAccount,
} from "@/app/accounts/actions";
import {
  addCashflowExpense,
  addCashflowPaycheck,
  deleteCashflowLine,
  pullGoalsIntoCashflow,
  restoreGoalToCashflow,
  updateCashflowLine,
} from "@/app/cashflow/actions";
import {
  assignToGoal,
  createGoal,
  deleteGoal,
  transferFromGoal,
  updateGoal,
} from "@/app/goals/actions";
import { createNote, deleteNote, updateNote } from "@/app/notes/actions";
import {
  assignToBucket,
  createBucket,
  deleteBucket,
  saveBucketLayout,
  settlePersonalDebt,
  transferBucketToBucket,
  transferBucketToPersonalDebt,
} from "@/app/plan/actions";
import {
  createPlannedExpense,
  deletePlannedExpense,
} from "@/app/plan/planned-expense-actions";
import {
  addShoppingItem,
  clearCheckedShoppingItems,
  deleteShoppingItem,
  toggleShoppingItem,
} from "@/app/shopping/actions";
import {
  createExpense,
  createIncome,
  createTransfer,
  deleteTransaction,
} from "@/app/spend/actions";
import { ASSISTANT_NOTE } from "@/lib/assistant";

/**
 * Every money and planning action a signed-in family member can take in the
 * app, by name, so Claude can do the same through /api/assistant/actions.
 * Each runs the app's own server action (same validation, same math).
 *
 * Deliberately left out: password change, recovery codes, admin invites and
 * reset links, sign-up. A leaked key must not be able to lock the family out
 * of their own logins. Field names for each action: docs/assistant-api.md.
 */
type Action = (formData: FormData) => Promise<unknown>;

export const ASSISTANT_ACTIONS: Record<string, Action> = {
  // Transactions
  createExpense,
  createIncome,
  createTransfer,
  deleteTransaction,
  // Accounts
  createAccount,
  setMainAccount,
  adjustAccountBalance,
  // Plan: buckets and assigning
  assignToBucket,
  transferBucketToBucket,
  settlePersonalDebt,
  transferBucketToPersonalDebt,
  createBucket,
  saveBucketLayout,
  deleteBucket,
  createPlannedExpense,
  deletePlannedExpense,
  // Goals
  createGoal,
  assignToGoal,
  transferFromGoal,
  updateGoal,
  deleteGoal,
  // Cashflow
  addCashflowPaycheck,
  addCashflowExpense,
  pullGoalsIntoCashflow,
  restoreGoalToCashflow,
  updateCashflowLine,
  deleteCashflowLine,
  // Notes and shopping
  createNote,
  updateNote,
  deleteNote,
  addShoppingItem,
  toggleShoppingItem,
  deleteShoppingItem,
  clearCheckedShoppingItems,
};

/** Actions that write a transaction row get the "Added by Claude" note unless one is given. */
const LABELED = new Set(["createExpense", "createIncome", "createTransfer"]);

export type ActionOutcome =
  | { ok: true; result: unknown }
  | { ok: false; status: 400 | 404; error: string };

export async function runAssistantAction(
  name: string,
  fields: Record<string, unknown>,
): Promise<ActionOutcome> {
  if (!Object.hasOwn(ASSISTANT_ACTIONS, name)) {
    return {
      ok: false,
      status: 404,
      error: `Unknown action "${name}". Actions: ${Object.keys(ASSISTANT_ACTIONS).join(", ")}`,
    };
  }
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    // Checkbox fields in the app read "on"; accept true for them.
    formData.set(key, value === true ? "on" : String(value));
  }
  if (LABELED.has(name) && !formData.get("notes")) {
    formData.set("notes", ASSISTANT_NOTE);
  }

  try {
    const result = await ASSISTANT_ACTIONS[name](formData);
    if (result && typeof result === "object" && "error" in result && result.error) {
      return { ok: false, status: 400, error: String(result.error) };
    }
    return { ok: true, result: result ?? null };
  } catch (err) {
    // Some actions end by sending the browser to another page (e.g. a new
    // note). That's success; report where it would have gone.
    const digest = (err as { digest?: unknown })?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) {
      return { ok: true, result: { redirectTo: digest.split(";")[2] ?? null } };
    }
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Action failed",
    };
  }
}
