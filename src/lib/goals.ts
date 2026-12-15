import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { assignments, goals } from "@/db/schema";
import { currentMonthKey } from "@/lib/money";

export type GoalStats = {
  currentCents: number;
  remainingCents: number;
  progressRatio: number;
  /** Net assigns to this goal in the given month (usually current). */
  thisMonthCents: number;
  suggestedMonthlyCents: number | null;
  monthsRemaining: number | null;
  onTrack: boolean | null;
  estimatedCompletion: string | null;
};

/**
 * Goal progress = sum of assigns to that goal (spends never move goals).
 * Scoped to the household so a caller can't pass a goal id from elsewhere.
 */
export async function getGoalCurrentCents(
  db: Db,
  householdId: string,
  goalId: string,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${assignments.amountCents}), 0)`,
    })
    .from(assignments)
    .where(
      and(
        eq(assignments.householdId, householdId),
        eq(assignments.goalId, goalId),
      ),
    );
  return Number(row?.total ?? 0);
}

/** Net contribution to a goal in one plan month (assigns in − transfers out). */
export async function getGoalMonthContributedCents(
  db: Db,
  householdId: string,
  goalId: string,
  monthKey: string,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${assignments.amountCents}), 0)`,
    })
    .from(assignments)
    .where(
      and(
        eq(assignments.householdId, householdId),
        eq(assignments.goalId, goalId),
        eq(assignments.monthKey, monthKey),
      ),
    );
  return Number(row?.total ?? 0);
}

export function monthsBetween(from: Date, to: Date): number {
  const years = to.getFullYear() - from.getFullYear();
  const months = to.getMonth() - from.getMonth();
  return Math.max(years * 12 + months, 0);
}

export async function getGoalStats(
  db: Db,
  householdId: string,
  goal: {
    id: string;
    targetCents: number;
    targetDate: string | null;
    createdAt: Date;
  },
  monthKey: string = currentMonthKey(),
): Promise<GoalStats> {
  const [currentCents, thisMonthCents] = await Promise.all([
    getGoalCurrentCents(db, householdId, goal.id),
    getGoalMonthContributedCents(db, householdId, goal.id, monthKey),
  ]);
  return computeGoalStats(goal, currentCents, thisMonthCents);
}

/** The stats math, given a goal's all-time and this-month assign totals. */
export function computeGoalStats(
  goal: {
    targetCents: number;
    targetDate: string | null;
    createdAt: Date;
  },
  currentCents: number,
  thisMonthCents: number,
): GoalStats {
  const remainingCents = Math.max(goal.targetCents - currentCents, 0);
  const progressRatio =
    goal.targetCents > 0
      ? Math.min(currentCents / goal.targetCents, 1)
      : 0;

  if (!goal.targetDate) {
    return {
      currentCents,
      remainingCents,
      progressRatio,
      thisMonthCents,
      suggestedMonthlyCents: null,
      monthsRemaining: null,
      onTrack: null,
      estimatedCompletion: null,
    };
  }

  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const target = new Date(goal.targetDate + "T12:00:00");
  const monthsRemaining = Math.max(monthsBetween(today, target), 1);

  const suggestedMonthlyCents = Math.ceil(remainingCents / monthsRemaining);

  const created = new Date(goal.createdAt);
  created.setHours(12, 0, 0, 0);
  const monthsElapsed = Math.max(monthsBetween(created, today), 1);
  const avgMonthly = currentCents / monthsElapsed;
  const projectedCents = currentCents + avgMonthly * monthsRemaining;
  const onTrack =
    remainingCents === 0 ? true : projectedCents >= goal.targetCents * 0.98;

  let estimatedCompletion: string | null = null;
  if (remainingCents === 0) {
    estimatedCompletion = "Reached";
  } else if (avgMonthly > 0) {
    const monthsNeeded = Math.ceil(remainingCents / avgMonthly);
    const est = new Date(today);
    est.setMonth(est.getMonth() + monthsNeeded);
    estimatedCompletion = `${est.getFullYear()}-${String(est.getMonth() + 1).padStart(2, "0")}`;
  }

  return {
    currentCents,
    remainingCents,
    progressRatio,
    thisMonthCents,
    suggestedMonthlyCents,
    monthsRemaining,
    onTrack,
    estimatedCompletion,
  };
}

export async function listGoalsWithStats(
  db: Db,
  householdId: string,
  monthKey: string = currentMonthKey(),
) {
  const listQuery = db
    .select()
    .from(goals)
    .where(eq(goals.householdId, householdId))
    .orderBy(asc(goals.priority), asc(goals.name));

  // One grouped query for every goal's totals, not two queries per goal.
  // CONTRACT: same numbers as getGoalCurrentCents / getGoalMonthContributedCents.
  const totalsQuery = db
    .select({
      goalId: assignments.goalId,
      total: sql<number>`coalesce(sum(${assignments.amountCents}), 0)`,
      inMonth: sql<number>`coalesce(sum(${assignments.amountCents}) filter (where ${assignments.monthKey} = ${monthKey}), 0)`,
    })
    .from(assignments)
    .where(
      and(
        eq(assignments.householdId, householdId),
        isNotNull(assignments.goalId),
      ),
    )
    .groupBy(assignments.goalId);
  const [list, totals] = await Promise.all([listQuery, totalsQuery]);
  const byGoal = new Map(totals.map((t) => [t.goalId, t]));

  return list.map((goal) => {
    const t = byGoal.get(goal.id);
    return {
      goal,
      stats: computeGoalStats(
        goal,
        Number(t?.total ?? 0),
        Number(t?.inMonth ?? 0),
      ),
    };
  });
}
