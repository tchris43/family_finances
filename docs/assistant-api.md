# Assistant API (`/api/assistant`)

Lets Claude (in Taylor's "Finances" project) read balances and log purchases
over plain HTTPS. Off until both Vercel settings below are present; while off,
every request gets 404.

## Turning it on

1. On your computer, in this repo: `npm run assistant:key`. It prints a **key**
   and its **SHA-256**.
2. Vercel → family-finances → Settings → Environment Variables (Production):
   - `ASSISTANT_API_KEY_SHA256` = the SHA-256 line (never the key itself)
   - `ASSISTANT_USER_EMAIL` = the login whose household Claude acts for
   Then redeploy (Deployments → latest → Redeploy) so the settings take effect.
3. In the Claude project's cloud environment, save the **key** as the
   environment variable `FAMILY_FINANCES_API_KEY`, and allow the app's host
   under network access.

To turn it off: delete either Vercel setting and redeploy. To replace the key:
run step 1 again and update both places.

## Calls

Every call sends `Authorization: Bearer $FAMILY_FINANCES_API_KEY`.
Amounts in responses are integer **cents**.

### Read everything
```bash
curl -s "$APP_URL/api/assistant/summary" -H "Authorization: Bearer $FAMILY_FINANCES_API_KEY"
```
Returns `availableToAssignCents`, `accounts[]` (balance), `buckets[]`
(assigned and spent this month, `remainingCents` with rollover), `goals[]`,
and the 25 most recent transactions.

### Add a purchase or income
```bash
curl -s -X POST "$APP_URL/api/assistant/transactions" \
  -H "Authorization: Bearer $FAMILY_FINANCES_API_KEY" -H "Content-Type: application/json" \
  -d '{"type":"expense","amount":"12.34","bucket":"Groceries","merchant":"Costco","date":"2026-12-14"}'
```
- `type`: `expense` or `income`. `amount`: positive dollars.
- `bucket`: id or exact name, case-insensitive (required for expenses).
- `account`: id or name; defaults to the Main account.
- `date`: `YYYY-MM-DD` in the family's local time (defaults to the server's UTC date, so pass it).
- Every entry gets the note "Added by Claude". Returns 201 with the new `id`;
  400 with an `error` that lists valid bucket/account names when one doesn't match.

### Undo an entry Claude added
```bash
curl -s -X DELETE "$APP_URL/api/assistant/transactions/<id>" -H "Authorization: Bearer $FAMILY_FINANCES_API_KEY"
```
Only deletes rows with the "Added by Claude" note; hand-entered ones return 404.

## What it can't do
Assign or move money between buckets or goals, edit accounts, buckets or
goals, or touch logins and passwords.
