"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createExpense, deleteTransaction } from "@/app/spend/actions";
import { formatCents } from "@/lib/money";

type Option = { id: string; name: string };

const MAX_CENTS = 9_999_999_99;

/**
 * Phone quick-add: type the amount, tap a bucket, done. Tapping the bucket
 * IS the save, so a purchase is two steps. A banner offers Undo in case the
 * wrong bucket got tapped.
 */
export function QuickAddPurchase({
  accounts,
  mainAccountId,
  buckets,
}: {
  accounts: Option[];
  mainAccountId: string;
  buckets: Option[];
}) {
  const [cents, setCents] = useState(0);
  const [merchant, setMerchant] = useState("");
  const [accountId, setAccountId] = useState(mainAccountId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    amountRef.current?.focus();
  }, []);

  // ATM-style entry read from the input's value, not keydown: Android
  // keyboards report keydown as "Unidentified", but the value always changes.
  // "$12.34" + "5" → digits 12345 → $123.45; backspace drops the last digit.
  function onAmountChange(value: string) {
    const digits = value.replace(/\D/g, "").replace(/^0+/, "");
    setCents(Math.min(Number(digits || "0"), MAX_CENTS));
  }

  function save(bucket: Option) {
    if (pending) return;
    if (cents <= 0) {
      setError("Type the amount first.");
      amountRef.current?.focus();
      return;
    }
    setError(null);
    const fd = new FormData();
    fd.set("amount", (cents / 100).toFixed(2));
    fd.set("bucketId", bucket.id);
    fd.set("accountId", accountId);
    fd.set("date", todayLocal());
    fd.set("merchant", merchant);
    const text = `${formatCents(cents)} to ${bucket.name}${merchant.trim() ? ` · ${merchant.trim()}` : ""}`;

    startTransition(async () => {
      try {
        const result = await createExpense(fd);
        if (result.error || !result.id) {
          setError(result.error ?? "Could not save. Try again.");
          return;
        }
        setSaved({ id: result.id, text });
        setCents(0);
        setMerchant("");
        amountRef.current?.focus();
      } catch {
        setError("Could not save. Check your connection and try again.");
      }
    });
  }

  function undo() {
    if (!saved) return;
    const fd = new FormData();
    fd.set("id", saved.id);
    startTransition(async () => {
      try {
        await deleteTransaction(fd);
        setSaved(null);
      } catch {
        setError("Could not undo. Delete it from Recent activity on Home.");
      }
    });
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      {saved ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-teal-300 bg-teal-50 px-4 py-3 text-sm text-teal-900"
        >
          <span>Saved {saved.text}</span>
          <button
            type="button"
            onClick={undo}
            disabled={pending}
            className="shrink-0 font-medium underline disabled:opacity-50"
          >
            Undo
          </button>
        </div>
      ) : null}

      <label className="block">
        <span className="sr-only">Amount</span>
        <input
          ref={amountRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="done"
          value={formatCents(cents)}
          onChange={(e) => onAmountChange(e.target.value)}
          aria-label="Amount"
          className="w-full rounded-xl border border-[var(--border)] bg-white px-4 py-4 text-center font-serif text-5xl tabular-nums outline-none focus:border-[var(--accent)]"
        />
      </label>

      <div className="flex gap-2">
        <input
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          placeholder="Where? (optional)"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-white px-3 py-2 text-sm"
        />
        {accounts.length > 1 ? (
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="Account"
            className="max-w-[40%] rounded-md border border-[var(--border)] bg-white px-2 py-2 text-sm"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? <p className="text-sm text-amber-900">{error}</p> : null}

      <div>
        <p className="mb-2 text-sm text-[var(--muted)]">
          Tap a bucket to save
        </p>
        <div className="grid grid-cols-2 gap-2">
          {buckets.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => save(b)}
              disabled={pending}
              className="min-h-14 rounded-lg border border-[var(--border)] bg-white px-3 py-3 text-left text-base font-medium active:bg-[var(--accent)] active:text-white disabled:opacity-60"
            >
              {b.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
