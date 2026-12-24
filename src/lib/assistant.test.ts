/**
 * /api/assistant: key check, and what the assistant may read and write.
 * Fails if: a wrong or missing key gets in, the API answers while switched
 * off, an entry lands in the wrong household or with the wrong sign, or undo
 * can delete a hand-entered transaction.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { transactions } from "@/db/schema";
import { checkAssistantKey, sha256Hex } from "@/lib/assistant-auth";
import {
  ASSISTANT_NOTE,
  assistantAddTransaction,
  assistantSummary,
  assistantUndo,
} from "@/lib/assistant";
import { getAccountBalanceCents, getBucketMonthStats } from "@/lib/ledger";
import { createTestDb, fixtures } from "@/test/test-db";

const KEY = "k".repeat(43);
const ENV = { keySha256: sha256Hex(KEY), email: "Taylor@Example.com" };

describe("checkAssistantKey", () => {
  it("accepts the right key and returns the lower-cased login email", () => {
    expect(checkAssistantKey(`Bearer ${KEY}`, ENV)).toEqual({ ok: true, email: "taylor@example.com" });
  });
  it("refuses a wrong, short, or missing key with 401", () => {
    expect(checkAssistantKey(`Bearer ${"x".repeat(43)}`, ENV)).toEqual({ ok: false, status: 401 });
    expect(checkAssistantKey("Bearer short", ENV)).toEqual({ ok: false, status: 401 });
    expect(checkAssistantKey(KEY, ENV)).toEqual({ ok: false, status: 401 });
    expect(checkAssistantKey(null, ENV)).toEqual({ ok: false, status: 401 });
  });
  it("is switched off (404) until both settings are present and the hash is well-formed", () => {
    expect(checkAssistantKey(`Bearer ${KEY}`, { email: ENV.email })).toEqual({ ok: false, status: 404 });
    expect(checkAssistantKey(`Bearer ${KEY}`, { keySha256: ENV.keySha256 })).toEqual({ ok: false, status: 404 });
    expect(checkAssistantKey(`Bearer ${KEY}`, { ...ENV, keySha256: KEY })).toEqual({ ok: false, status: 404 });
  });
});

let db: Db;
let close: () => Promise<void>;
let f: ReturnType<typeof fixtures>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  f = fixtures(db);
});
afterAll(async () => {
  await close();
});

describe("assistantAddTransaction", () => {
  it("adds an expense by bucket name to the Main account, negative and labeled", async () => {
    const h = await f.household();
    const acct = await f.account(h, 10_000);
    const groceries = await f.bucket(h, "Groceries");
    const res = await assistantAddTransaction(db, h, {
      type: "expense", amount: "12.34", bucket: "groceries", date: "2026-12-14", merchant: "Costco",
    });
    expect(res).toMatchObject({ ok: true, transaction: { amountCents: -1_234, bucket: "Groceries" } });
    expect(await getAccountBalanceCents(db, h, acct)).toBe(8_766);
    expect((await getBucketMonthStats(db, h, groceries, "2026-12")).spentCents).toBe(1_234);
    const [row] = await db.select().from(transactions).where(eq(transactions.householdId, h));
    expect(row.notes).toBe(ASSISTANT_NOTE);
  });

  it("adds income as positive with no bucket", async () => {
    const h = await f.household();
    await f.account(h, 0);
    const res = await assistantAddTransaction(db, h, { type: "income", amount: 500 });
    expect(res).toMatchObject({ ok: true, transaction: { amountCents: 50_000, bucket: null } });
  });

  it("refuses a bucket from another household, a missing bucket, and bad amounts", async () => {
    const h = await f.household();
    await f.account(h, 0);
    const other = await f.household();
    const theirs = await f.bucket(other, "Theirs");
    expect((await assistantAddTransaction(db, h, { type: "expense", amount: 5, bucket: theirs })).ok).toBe(false);
    expect((await assistantAddTransaction(db, h, { type: "expense", amount: 5 })).ok).toBe(false);
    expect((await assistantAddTransaction(db, h, { type: "income", amount: "0" })).ok).toBe(false);
    expect((await assistantAddTransaction(db, h, { type: "income", amount: "abc" })).ok).toBe(false);
    expect((await assistantAddTransaction(db, h, { type: "transfer", amount: 5 })).ok).toBe(false);
    const rows = await db.select().from(transactions).where(eq(transactions.householdId, h));
    expect(rows).toHaveLength(0);
  });
});

describe("assistantUndo", () => {
  it("deletes its own entry but never a hand-entered one or another household's", async () => {
    const h = await f.household();
    const acct = await f.account(h, 0);
    await f.bucket(h, "Fun");
    const added = await assistantAddTransaction(db, h, { type: "expense", amount: 3, bucket: "Fun" });
    if (!added.ok) throw new Error(added.error);
    await f.tx(h, acct, "expense", -999, "2026-12-01");
    const [handEntered] = await db.select().from(transactions)
      .where(eq(transactions.amountCents, -999));

    expect(await assistantUndo(db, await f.household(), added.transaction.id)).toBe(false);
    expect(await assistantUndo(db, h, handEntered.id)).toBe(false);
    expect(await assistantUndo(db, h, added.transaction.id)).toBe(true);
    expect(await assistantUndo(db, h, added.transaction.id)).toBe(false);
    expect(await getAccountBalanceCents(db, h, acct)).toBe(-999);
  });
});

describe("assistantSummary", () => {
  it("reports buckets and balances with the same numbers as the ledger", async () => {
    const h = await f.household();
    const acct = await f.account(h, 20_000);
    const b = await f.bucket(h, "Gas");
    await f.assign(h, b, 6_000, "2026-12");
    await f.tx(h, acct, "expense", -2_500, "2026-12-03", b);
    const s = await assistantSummary(db, h, "2026-12");
    expect(s.accounts[0].balanceCents).toBe(17_500);
    expect(s.buckets[0]).toMatchObject({ name: "Gas", assignedThisMonthCents: 6_000, spentThisMonthCents: 2_500, remainingCents: 3_500 });
    expect(s.availableToAssignCents).toBe(14_000);
    expect(s.recentTransactions[0]).toMatchObject({ bucket: "Gas", account: "checking account" });
  });
});
