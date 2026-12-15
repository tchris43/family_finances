import { and, desc, eq, ilike, inArray, or, SQL } from "drizzle-orm";
import Link from "next/link";
import { auth, signOut } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { GettingStarted } from "@/components/getting-started";
import { TourSync } from "@/components/guided-tour";
import { OptimisticTransactionsProvider } from "@/components/optimistic-transactions";
import { QuickAddTransaction } from "@/components/quick-add-transaction";
import { RecentActivityList } from "@/components/recent-activity";
import { SubmitButton } from "@/components/submit-button";
import { getDb } from "@/db";
import {
  accounts,
  buckets,
  households,
  transactions,
  users,
} from "@/db/schema";
import { listGoalsWithStats } from "@/lib/goals";
import {
  getAccountBalancesCents,
  getAvailableToAssignCents,
} from "@/lib/ledger";
import { formatCents } from "@/lib/money";
import { listUpcomingPlannedExpenses } from "@/lib/planned-expenses";
import { timedPage } from "@/lib/page-timing";

async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const session = await auth();
  if (!session?.user) return null;

  const householdId = session.user.householdId;
  if (!householdId) {
    throw new Error(
      "Signed in, but session is missing householdId. Check AUTH_SECRET matches between deploys and re-login.",
    );
  }

  const db = getDb();
  const query = (q ?? "").trim();

  // Everything here is independent, so it all loads at the same time.
  // AUDIT: nothing below reads another's result; only a search needs a
  // second round (it matches bucket and account names).
  const [
    [household],
    [me],
    householdAccounts,
    bucketList,
    available,
    balances,
    recentList,
    goalRows,
    upcomingBills,
    [anyTx],
  ] = await Promise.all([
    db.select().from(households).where(eq(households.id, householdId)).limit(1),
    db
      .select({ recoveryCodeHash: users.recoveryCodeHash })
      .from(users)
      .where(
        and(eq(users.id, session.user.id), eq(users.householdId, householdId)),
      )
      .limit(1),
    db
      .select()
      .from(accounts)
      .where(eq(accounts.householdId, householdId))
      .orderBy(desc(accounts.isMain)),
    db.select().from(buckets).where(eq(buckets.householdId, householdId)),
    getAvailableToAssignCents(db, householdId),
    getAccountBalancesCents(db, householdId),
    // Without a search the list needs nothing else, so it loads in this round too.
    query
      ? Promise.resolve(null)
      : db
          .select()
          .from(transactions)
          .where(eq(transactions.householdId, householdId))
          .orderBy(desc(transactions.date), desc(transactions.createdAt))
          .limit(50),
    listGoalsWithStats(db, householdId),
    listUpcomingPlannedExpenses(db, householdId, 5),
    db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.householdId, householdId))
      .limit(1),
  ]);
  const needsRecoveryCode = !me?.recoveryCodeHash;
  const hasTransactions = !!anyTx;

  const matchingBucketIds = query
    ? bucketList
        .filter((b) => b.name.toLowerCase().includes(query.toLowerCase()))
        .map((b) => b.id)
    : [];
  const matchingAccountIds = query
    ? householdAccounts
        .filter((a) => a.name.toLowerCase().includes(query.toLowerCase()))
        .map((a) => a.id)
    : [];

  const searchParts: SQL[] = [];
  if (query) {
    searchParts.push(ilike(transactions.merchant, `%${query}%`));
    searchParts.push(ilike(transactions.notes, `%${query}%`));
    searchParts.push(ilike(transactions.type, `%${query}%`));
    if (matchingBucketIds.length) {
      searchParts.push(inArray(transactions.bucketId, matchingBucketIds));
    }
    if (matchingAccountIds.length) {
      searchParts.push(inArray(transactions.accountId, matchingAccountIds));
    }
  }

  const withBalances = householdAccounts.map((account) => ({
    ...account,
    balanceCents: balances.get(account.id) ?? 0,
  }));

  // A search needs the bucket/account names first, so it runs in a second round.
  const txList =
    recentList ??
    (await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.householdId, householdId), or(...searchParts)),
      )
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(50));

  const main = withBalances.find((a) => a.isMain) ?? withBalances[0];

  const accountName = Object.fromEntries(
    householdAccounts.map((a) => [a.id, a.name]),
  );
  const bucketName = Object.fromEntries(bucketList.map((b) => [b.id, b.name]));

  const showOnboarding = !household?.onboardedAt;

  return (
    <>
      <TourSync
        onboarded={!showOnboarding}
        householdName={household?.name ?? "there"}
      />
      <AppNav availableCents={available} />
      <OptimisticTransactionsProvider
        searching={!!query}
        transactions={txList.map((tx) => ({
          id: tx.id,
          type: tx.type,
          amountCents: tx.amountCents,
          date: tx.date,
          merchant: tx.merchant,
          notes: tx.notes,
          accountId: tx.accountId,
          bucketId: tx.bucketId,
        }))}
      >
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl tracking-tight">
              {household?.name ?? "Household"}
            </h1>
            <p className="mt-2 text-[var(--muted)]">
              Signed in as {session.user.email}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {main ? (
              <span
                data-tour="add-transaction"
                className="inline-flex rounded-md"
              >
                <QuickAddTransaction
                  accounts={householdAccounts.map((a) => ({
                    id: a.id,
                    name: a.name,
                  }))}
                  buckets={bucketList.map((b) => ({ id: b.id, name: b.name }))}
                  mainAccountId={main.id}
                />
              </span>
            ) : null}
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/login" });
              }}
            >
              <SubmitButton
                pendingLabel="Signing out…"
                className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--foreground)]"
              >
                Sign out
              </SubmitButton>
            </form>
          </div>
        </header>

        {needsRecoveryCode ? (
          <Link
            href="/accounts#recovery"
            className="mt-6 block rounded-lg border border-amber-300 bg-amber-50/80 p-4 text-sm text-amber-900 hover:border-amber-400"
          >
            <span className="font-medium">Save a recovery code</span> so you
            can never get locked out if you forget your password. Takes a
            minute →
          </Link>
        ) : null}

        <GettingStarted
          hasAccounts={householdAccounts.length > 0}
          hasBuckets={bucketList.length > 0}
          hasTransactions={hasTransactions}
        />

        <section className="mt-10">
          <div
            data-tour="available"
            className="rounded-lg border border-[var(--border)] bg-white/60 p-5"
          >
            <p className="text-sm text-[var(--muted)]">Available to Assign</p>
            <p className="mt-1 font-serif text-3xl tabular-nums">
              {formatCents(available)}
            </p>
            <Link
              href="/plan"
              className="mt-2 inline-block text-sm text-[var(--accent)] hover:underline"
            >
              Assign on Plan →
            </Link>
          </div>
        </section>

        <section className="mt-10">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-serif text-xl">Upcoming</h2>
            <Link
              href="/plan"
              className="text-sm text-[var(--accent)] hover:underline"
            >
              Plan
            </Link>
          </div>
          {upcomingBills.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--muted)]">
              No planned expenses.{" "}
              <Link href="/plan" className="text-[var(--accent)] underline">
                Add on Plan
              </Link>
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {upcomingBills.map(({ expense, covered, bucketName }) => (
                <li
                  key={expense.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div>
                    <p className="font-medium">{expense.name}</p>
                    <p className="text-sm text-[var(--muted)]">
                      {expense.dueDate} · {bucketName}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums text-sm">
                      {formatCents(expense.amountCents)}
                    </p>
                    <p
                      className={`text-xs ${
                        covered ? "text-teal-800" : "text-amber-800"
                      }`}
                    >
                      {covered ? "Covered" : "Not covered"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-serif text-xl">Goals</h2>
            <Link
              href="/goals"
              className="text-sm text-[var(--accent)] hover:underline"
            >
              All goals
            </Link>
          </div>
          {goalRows.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--muted)]">
              No goals yet.{" "}
              <Link href="/goals" className="text-[var(--accent)] underline">
                Add one
              </Link>
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {goalRows.slice(0, 3).map(({ goal, stats }) => (
                <li
                  key={goal.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div>
                    <p className="font-medium">{goal.name}</p>
                    <p className="text-sm text-[var(--muted)]">
                      {Math.round(stats.progressRatio * 100)}%
                      {stats.onTrack === null
                        ? ""
                        : stats.onTrack
                          ? " · on track"
                          : " · behind"}
                    </p>
                  </div>
                  <p className="tabular-nums text-sm">
                    {formatCents(stats.currentCents)} /{" "}
                    {formatCents(goal.targetCents)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-serif text-xl">Accounts</h2>
            <Link
              href="/accounts"
              className="text-sm text-[var(--accent)] hover:underline"
            >
              Manage
            </Link>
          </div>
          {withBalances.length === 0 ? (
            <p className="mt-3 text-[var(--muted)]">
              No accounts yet.{" "}
              <Link href="/accounts" className="text-[var(--accent)] underline">
                Add an account
              </Link>
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {withBalances.map((account) => (
                <li
                  key={account.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div>
                    <p className="font-medium">
                      {account.name}
                      {account.isMain ? (
                        <span className="ml-2 text-xs font-normal text-[var(--muted)]">
                          Main
                        </span>
                      ) : null}
                    </p>
                    <p className="text-sm text-[var(--muted)]">
                      {account.type}
                      {account.institution ? ` · ${account.institution}` : ""}
                    </p>
                  </div>
                  <p className="tabular-nums">
                    {formatCents(account.balanceCents)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="font-serif text-xl">Recent activity</h2>
            <form className="flex gap-2">
              <input
                name="q"
                defaultValue={query}
                placeholder="Search merchant, bucket, account…"
                className="rounded-md border border-[var(--border)] bg-white px-3 py-1.5 text-sm"
              />
              <SubmitButton
                pendingLabel="…"
                className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
              >
                Search
              </SubmitButton>
            </form>
          </div>
          <RecentActivityList
            accountName={accountName}
            bucketName={bucketName}
            searching={!!query}
          />
        </section>
      </main>
      </OptimisticTransactionsProvider>
    </>
  );
}

export default timedPage("/", HomePage);
