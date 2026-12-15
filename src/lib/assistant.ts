import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { accounts, buckets, transactions } from "@/db/schema";
import {
  bucketStatsOrEmpty,
  getAccountBalancesCents,
  getAllBucketMonthStats,
  getAvailableToAssignCents,
} from "@/lib/ledger";
import { listGoalsWithStats } from "@/lib/goals";
import { currentMonthKey, dollarsToCents, todayISO } from "@/lib/money";
import { scopedDb } from "@/lib/scoped-db";

/**
 * What /api/assistant can do for one household: read a summary, add an
 * expense or income, and undo an entry it added. Nothing else (no assigning,
 * no account or login changes).
 * Every row it writes carries ASSISTANT_NOTE, and undo only deletes rows that
 * carry it, so it can't remove what the family entered by hand.
 */
export const ASSISTANT_NOTE = "Added by Claude";

export async function assistantSummary(
  db: Db,
  householdId: string,
  monthKey: string = currentMonthKey(),
) {
  const [available, accountList, balances, bucketList, stats, goalRows, recent] =
    await Promise.all([
      getAvailableToAssignCents(db, householdId),
      db
        .select()
        .from(accounts)
        .where(eq(accounts.householdId, householdId))
        .orderBy(desc(accounts.isMain), asc(accounts.name)),
      getAccountBalancesCents(db, householdId),
      db
        .select()
        .from(buckets)
        .where(eq(buckets.householdId, householdId))
        .orderBy(asc(buckets.sortOrder), asc(buckets.name)),
      getAllBucketMonthStats(db, householdId, monthKey),
      listGoalsWithStats(db, householdId, monthKey),
      db
        .select()
        .from(transactions)
        .where(eq(transactions.householdId, householdId))
        .orderBy(desc(transactions.date), desc(transactions.createdAt))
        .limit(25),
    ]);

  const accountName = new Map(accountList.map((a) => [a.id, a.name]));
  const bucketName = new Map(bucketList.map((b) => [b.id, b.name]));

  return {
    monthKey,
    note: "All amounts are in cents. Bucket assigned/spent are this month only; remaining rolls over.",
    availableToAssignCents: available,
    accounts: accountList.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      isMain: a.isMain,
      balanceCents: balances.get(a.id) ?? 0,
    })),
    buckets: bucketList.map((b) => {
      const s = bucketStatsOrEmpty(stats, b.id);
      return {
        id: b.id,
        name: b.name,
        assignedThisMonthCents: s.assignedCents,
        spentThisMonthCents: s.spentCents,
        remainingCents: s.remainingCents,
      };
    }),
    goals: goalRows.map(({ goal, stats: g }) => ({
      id: goal.id,
      name: goal.name,
      targetCents: goal.targetCents,
      targetDate: goal.targetDate,
      currentCents: g.currentCents,
      thisMonthCents: g.thisMonthCents,
      suggestedMonthlyCents: g.suggestedMonthlyCents,
      onTrack: g.onTrack,
    })),
    recentTransactions: recent.map((t) => ({
      id: t.id,
      date: t.date,
      type: t.type,
      amountCents: t.amountCents,
      merchant: t.merchant,
      notes: t.notes,
      account: accountName.get(t.accountId) ?? null,
      bucket: t.bucketId ? (bucketName.get(t.bucketId) ?? null) : null,
    })),
  };
}

export const addTransactionInput = z.object({
  type: z.enum(["expense", "income"]),
  /** Dollars, e.g. "12.34" or 12.34. Always positive; the sign comes from type. */
  amount: z.union([z.string(), z.number()]),
  /** Bucket id or name (case-insensitive). Required for expenses. */
  bucket: z.string().trim().min(1).max(200).optional(),
  /** Account id or name. Defaults to the Main account. */
  account: z.string().trim().min(1).max(200).optional(),
  /** YYYY-MM-DD. Pass the household's local date; defaults to the server's. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  merchant: z.string().trim().max(200).optional(),
});

export type AddTransactionResult =
  | { ok: true; transaction: { id: string; type: string; amountCents: number; date: string; account: string; bucket: string | null } }
  | { ok: false; error: string };

function pick<T extends { id: string; name: string }>(rows: T[], idOrName: string) {
  const byId = rows.find((r) => r.id === idOrName);
  if (byId) return byId;
  const lower = idOrName.toLowerCase();
  const byName = rows.filter((r) => r.name.toLowerCase() === lower);
  return byName.length === 1 ? byName[0] : null;
}

export async function assistantAddTransaction(
  db: Db,
  householdId: string,
  raw: unknown,
): Promise<AddTransactionResult> {
  const parsed = addTransactionInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  const input = parsed.data;
  const cents = Math.abs(dollarsToCents(String(input.amount)));
  if (!Number.isFinite(cents) || cents <= 0 || cents > 100_000_000) {
    return { ok: false, error: "amount must be a positive dollar amount up to $1,000,000" };
  }
  if (input.type === "expense" && !input.bucket) {
    return { ok: false, error: "bucket is required for an expense" };
  }

  const [accountList, bucketList] = await Promise.all([
    db
      .select({ id: accounts.id, name: accounts.name, isMain: accounts.isMain })
      .from(accounts)
      .where(eq(accounts.householdId, householdId))
      .orderBy(desc(accounts.isMain)),
    db
      .select({ id: buckets.id, name: buckets.name })
      .from(buckets)
      .where(eq(buckets.householdId, householdId)),
  ]);

  const account = input.account ? pick(accountList, input.account) : accountList[0];
  if (!account) {
    return { ok: false, error: `No single account matches "${input.account ?? "Main"}". Accounts: ${accountList.map((a) => a.name).join(", ")}` };
  }
  let bucket: { id: string; name: string } | null = null;
  if (input.type === "expense") {
    bucket = pick(bucketList, input.bucket!);
    if (!bucket) {
      return { ok: false, error: `No single bucket matches "${input.bucket}". Buckets: ${bucketList.map((b) => b.name).join(", ")}` };
    }
  }

  const date = input.date ?? todayISO();
  const amountCents = input.type === "expense" ? -cents : cents;
  const [row] = await scopedDb(db, householdId)
    .insert(transactions, {
      accountId: account.id,
      bucketId: bucket?.id ?? null,
      type: input.type,
      amountCents,
      date,
      merchant: input.merchant || null,
      notes: ASSISTANT_NOTE,
      transferGroupId: null,
    })
    .returning({ id: transactions.id });

  return {
    ok: true,
    transaction: { id: row.id, type: input.type, amountCents, date, account: account.name, bucket: bucket?.name ?? null },
  };
}

/** Deletes one entry the assistant added. Hand-entered rows are never touched. */
export async function assistantUndo(
  db: Db,
  householdId: string,
  id: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const deleted = await db
    .delete(transactions)
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.householdId, householdId),
        eq(transactions.notes, ASSISTANT_NOTE),
      ),
    )
    .returning({ id: transactions.id });
  return deleted.length > 0;
}

