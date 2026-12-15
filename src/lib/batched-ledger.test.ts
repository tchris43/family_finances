/**
 * Contract tests: the whole-household loaders that pages use for speed must
 * return exactly what the one-row-at-a-time ledger functions return.
 * Fails if: the math in a batched loader drifts from its single-row twin
 * (e.g. the `<=` month filter becomes `<`, or a transaction type leaks in).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import { assignments, goals } from "@/db/schema";
import {
  getAccountBalanceCents,
  getAccountBalancesCents,
  getAllBucketMonthStats,
  bucketStatsOrEmpty,
  getBucketMonthStats,
} from "@/lib/ledger";
import { getGoalStats, listGoalsWithStats } from "@/lib/goals";
import { createTestDb, fixtures } from "@/test/test-db";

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

/** A household with rows spread over months, types and a debt account. */
async function busyHousehold() {
  const h = await f.household();
  const checking = await f.account(h, 50_000);
  const card = await f.account(h, -2_000, "credit");
  const empty = await f.account(h, 1_234);
  const groceries = await f.bucket(h, "Groceries");
  const fun = await f.bucket(h, "Fun");
  const idle = await f.bucket(h, "Idle");

  await f.tx(h, checking, "income", 300_000, "2026-01-15");
  await f.tx(h, checking, "expense", -4_500, "2026-01-20", groceries);
  await f.tx(h, checking, "expense", -6_000, "2026-02-03", groceries);
  await f.tx(h, card, "expense", -1_999, "2026-02-28", fun);
  await f.tx(h, checking, "expense", -700, "2026-03-01", fun);
  await f.tx(h, checking, "transfer", -10_000, "2026-02-10");
  await f.tx(h, card, "transfer", 10_000, "2026-02-10");
  await f.tx(h, checking, "adjustment", 333, "2026-02-11");
  // A refund booked as a positive expense: abs() must treat it the same in both.
  await f.tx(h, checking, "expense", 500, "2026-02-12", groceries);

  await f.assign(h, groceries, 20_000, "2026-01");
  await f.assign(h, groceries, 15_000, "2026-02");
  await f.assign(h, fun, 5_000, "2026-02");
  await f.assign(h, fun, -1_000, "2026-03");
  await f.assign(h, null, -2_500, "2026-02"); // personal debt settlement

  // Another household's rows must never show up.
  const other = await f.household();
  const otherAcct = await f.account(other, 0);
  const otherBucket = await f.bucket(other);
  await f.tx(other, otherAcct, "expense", -99_999, "2026-02-01", otherBucket);
  await f.assign(other, otherBucket, 99_999, "2026-02");

  return { h, accountIds: [checking, card, empty], bucketIds: [groceries, fun, idle] };
}

describe("getAccountBalancesCents", () => {
  it("matches getAccountBalanceCents for every account", async () => {
    const { h, accountIds } = await busyHousehold();
    const map = await getAccountBalancesCents(db, h);
    expect(map.size).toBe(accountIds.length);
    for (const id of accountIds) {
      expect(map.get(id)).toBe(await getAccountBalanceCents(db, h, id));
    }
  });
});

describe("getAllBucketMonthStats", () => {
  it("matches getBucketMonthStats for every bucket and month", async () => {
    const { h, bucketIds } = await busyHousehold();
    for (const month of ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04"]) {
      const map = await getAllBucketMonthStats(db, h, month);
      for (const id of bucketIds) {
        expect(bucketStatsOrEmpty(map, id)).toEqual(
          await getBucketMonthStats(db, h, id, month),
        );
      }
    }
  });
});

describe("listGoalsWithStats", () => {
  it("matches getGoalStats for every goal", async () => {
    const h = await f.household();
    const [car, house, none] = await db
      .insert(goals)
      .values([
        { householdId: h, name: "Car", targetCents: 1_000_000, targetDate: "2028-06-01" },
        { householdId: h, name: "House", targetCents: 5_000_000 },
        { householdId: h, name: "Untouched", targetCents: 100 },
      ])
      .returning();
    await db.insert(assignments).values([
      { householdId: h, goalId: car.id, amountCents: 40_000, monthKey: "2026-11" },
      { householdId: h, goalId: car.id, amountCents: 25_000, monthKey: "2026-12" },
      { householdId: h, goalId: house.id, amountCents: 90_000, monthKey: "2026-12" },
      { householdId: h, goalId: house.id, amountCents: -10_000, monthKey: "2026-12" },
    ]);
    const rows = await listGoalsWithStats(db, h, "2026-12");
    expect(rows.map((r) => r.goal.id).sort()).toEqual(
      [car.id, house.id, none.id].sort(),
    );
    for (const { goal, stats } of rows) {
      expect(stats).toEqual(await getGoalStats(db, h, goal, "2026-12"));
    }
  });
});
