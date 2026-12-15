import type { Metadata } from "next";
import { and, asc, count, desc, eq, gte } from "drizzle-orm";
import Link from "next/link";
import { accounts, buckets, transactions } from "@/db/schema";
import { requireSession } from "@/lib/session";
import { timedPage } from "@/lib/page-timing";
import { QuickAddPurchase } from "./quick-add-purchase";

// Its own manifest, so "Add to Home Screen" from this page makes an icon
// that opens straight here (the main app icon still opens Home).
export const metadata: Metadata = {
  title: "Add purchase",
  manifest: "/add.webmanifest",
  appleWebApp: { capable: true, title: "Add purchase" },
};

/** How far back to look when putting the most-used buckets first. */
const USAGE_DAYS = 90;

async function AddPage() {
  const { householdId, db } = await requireSession();

  const since = new Date();
  since.setDate(since.getDate() - USAGE_DAYS);
  const sinceISO = since.toISOString().slice(0, 10);

  const [accountList, bucketList, usage] = await Promise.all([
    db
      .select({ id: accounts.id, name: accounts.name, isMain: accounts.isMain })
      .from(accounts)
      .where(eq(accounts.householdId, householdId))
      .orderBy(desc(accounts.isMain), asc(accounts.name)),
    db
      .select({ id: buckets.id, name: buckets.name })
      .from(buckets)
      .where(eq(buckets.householdId, householdId))
      .orderBy(asc(buckets.sortOrder), asc(buckets.name)),
    db
      .select({ bucketId: transactions.bucketId, uses: count() })
      .from(transactions)
      .where(
        and(
          eq(transactions.householdId, householdId),
          eq(transactions.type, "expense"),
          gte(transactions.date, sinceISO),
        ),
      )
      .groupBy(transactions.bucketId),
  ]);

  // Most-used buckets first, so the usual one is a thumb's reach away.
  // Ties keep the household's own bucket order.
  const uses = new Map(usage.map((u) => [u.bucketId, Number(u.uses)]));
  const ranked = bucketList
    .map((b, i) => ({ ...b, i, uses: uses.get(b.id) ?? 0 }))
    .sort((a, b) => b.uses - a.uses || a.i - b.i)
    .map(({ id, name }) => ({ id, name }));

  const main = accountList[0];

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-8 pt-4">
      <div className="flex items-center justify-between">
        <h1 className="font-serif text-2xl tracking-tight">Add purchase</h1>
        <Link href="/" className="text-sm text-[var(--accent)]">
          Home
        </Link>
      </div>
      {!main || ranked.length === 0 ? (
        <p className="mt-6 text-sm text-[var(--muted)]">
          Add an account and at least one bucket first.{" "}
          <Link href="/" className="text-[var(--accent)] underline">
            Go to Home
          </Link>
        </p>
      ) : (
        <QuickAddPurchase
          accounts={accountList.map(({ id, name }) => ({ id, name }))}
          mainAccountId={main.id}
          buckets={ranked}
        />
      )}
    </main>
  );
}

export default timedPage("/add", AddPage);
