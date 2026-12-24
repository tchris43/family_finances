/**
 * /api/assistant/actions runs the app's own server actions as the configured
 * login. Fails if: the assistant context leaks outside runAsAssistant, an
 * action lands in the wrong household, a security action becomes reachable,
 * or Claude's transactions stop being labeled.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { transactions } from "@/db/schema";
import { createTestDb, fixtures } from "@/test/test-db";

let db: Db;
let close: () => Promise<void>;

vi.mock("@/db", () => ({ getDb: () => db }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// Outside an assistant call, requireSession falls back to the cookie session:
// here, nobody is signed in.
vi.mock("@/auth", () => ({ auth: async () => null }));

const { ASSISTANT_ACTIONS, runAssistantAction } = await import("@/lib/assistant-actions");
const { requireSession, runAsAssistant } = await import("@/lib/session");
const { ASSISTANT_NOTE } = await import("@/lib/assistant");
const { getAvailableToAssignCents, getBucketMonthStats } = await import("@/lib/ledger");

let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
  f = fixtures(db);
});
afterAll(async () => {
  await close();
});

const asUser = (householdId: string) => ({ id: "00000000-0000-0000-0000-000000000001", email: "t@example.com", householdId });

describe("runAssistantAction", () => {
  it("adds an expense in the assistant's household, labeled", async () => {
    const h = await f.household();
    const acct = await f.account(h, 10_000);
    const bucket = await f.bucket(h, "Gas");
    const out = await runAsAssistant(asUser(h), () =>
      runAssistantAction("createExpense", { amount: "40", bucketId: bucket, accountId: acct, date: "2026-12-20" }),
    );
    expect(out.ok).toBe(true);
    const rows = await db.select().from(transactions).where(eq(transactions.householdId, h));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amountCents: -4_000, notes: ASSISTANT_NOTE });
  });

  it("assigns money to a bucket, moving Available exactly as the app does", async () => {
    const h = await f.household();
    await f.account(h, 50_000);
    const bucket = await f.bucket(h, "Groceries");
    const out = await runAsAssistant(asUser(h), () =>
      runAssistantAction("assignToBucket", { bucketId: bucket, amount: "125.50", monthKey: "2026-12" }),
    );
    expect(out.ok).toBe(true);
    expect(await getAvailableToAssignCents(db, h)).toBe(50_000 - 12_550);
    expect((await getBucketMonthStats(db, h, bucket, "2026-12")).assignedCents).toBe(12_550);
  });

  it("can't touch another household's bucket", async () => {
    const h = await f.household();
    await f.account(h, 50_000);
    const theirs = await f.bucket(await f.household(), "Theirs");
    const out = await runAsAssistant(asUser(h), () =>
      runAssistantAction("assignToBucket", { bucketId: theirs, amount: "10" }),
    );
    expect(out.ok).toBe(false);
    expect(await getAvailableToAssignCents(db, h)).toBe(50_000);
  });

  it("returns an action's own error message as a failure", async () => {
    const h = await f.household();
    await f.account(h, 0);
    const out = await runAsAssistant(asUser(h), () =>
      runAssistantAction("createExpense", { amount: "0", bucketId: "x" }),
    );
    expect(out).toMatchObject({ ok: false, status: 400 });
  });

  it("has no login, password, recovery-code or admin actions, and refuses unknown names", async () => {
    for (const name of ["changePassword", "createRecoveryCode", "createInvite", "createResetLink", "signUp", "resetPassword", "recoverWithCode", "toString", "constructor"]) {
      expect(Object.hasOwn(ASSISTANT_ACTIONS, name)).toBe(false);
      expect(await runAssistantAction(name, {})).toMatchObject({ ok: false, status: 404 });
    }
  });
});

describe("requireSession", () => {
  it("uses the assistant login only inside runAsAssistant", async () => {
    const h = await f.household();
    const inside = await runAsAssistant(asUser(h), () => requireSession());
    expect(inside.householdId).toBe(h);
    await expect(requireSession()).rejects.toThrow("Unauthorized");
  });
});
