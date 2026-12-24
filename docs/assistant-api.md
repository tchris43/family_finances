# Assistant API (`/api/assistant`)

Lets Claude (in Taylor's "Finances" project) do anything a signed-in family
member can do in the app, over plain HTTPS. Production URL (Dec 2026):
`https://family-finances-topaz.vercel.app`. Off until both Vercel settings below are present; while off,
every request gets 404.

## Turning it on

1. On your computer, in this repo (PowerShell or Terminal):
   `git pull` then `npm install` then `npm run assistant:key`. It prints a
   **key** and its **SHA-256**.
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

### Everything else: run an app action
```bash
curl -s -X POST "$APP_URL/api/assistant/actions" \
  -H "Authorization: Bearer $FAMILY_FINANCES_API_KEY" -H "Content-Type: application/json" \
  -d '{"action":"assignToBucket","fields":{"bucketId":"<id>","amount":"200","monthKey":"2026-12"}}'
```
Runs the same server action the app's buttons run, as the
`ASSISTANT_USER_EMAIL` login, with the same checks. Get ids from `/summary` or
`/export`. Amounts are dollars as strings. `monthKey` is `YYYY-MM` and
defaults to the server's current month; dates are `YYYY-MM-DD`. Returns
`{"ok":true,"result":...}` or 400/404 with `error`.

| Action | Fields |
| --- | --- |
| createExpense | amount, bucketId, accountId, date, merchant?, notes? |
| createIncome | amount, accountId, date, merchant?, notes? |
| createTransfer | amount, fromAccountId, toAccountId, date, notes? |
| deleteTransaction | id (deletes any transaction; both legs of a transfer) |
| createAccount | name, type (checking, savings, credit, loan, investment, other), institution?, startingBalance, isMain? (true) |
| setMainAccount | accountId |
| adjustAccountBalance | accountId, newBalance, date |
| assignToBucket | bucketId, amount (negative un-assigns), monthKey? |
| transferBucketToBucket | fromBucketId, toBucketId, amount, monthKey? |
| settlePersonalDebt | amount, monthKey? |
| transferBucketToPersonalDebt | fromBucketId, amount, monthKey? |
| createBucket | name, fundKind (necessary or unnecessary) |
| saveBucketLayout | necessaryIds, unnecessaryIds (comma-separated, in order) |
| deleteBucket | bucketId |
| createPlannedExpense | name, bucketId, amount, dueDate, recurrence (once, monthly, yearly), priority? |
| deletePlannedExpense | id |
| createGoal | name, amount (target), targetDate?, priority? |
| assignToGoal | goalId, amount, monthKey? |
| transferFromGoal | fromGoalId, toKind (goal or bucket), toId, amount, monthKey? |
| updateGoal | goalId, amount (target), priority, targetDate? |
| deleteGoal | goalId |
| addCashflowPaycheck | label?, amount |
| addCashflowExpense | label, amount, bucketId? |
| pullGoalsIntoCashflow | (none) |
| restoreGoalToCashflow | goalId |
| updateCashflowLine | id, label, amount |
| deleteCashflowLine | id |
| createNote | (none) returns redirectTo with the new note's id |
| updateNote | id, title, body |
| deleteNote | id |
| addShoppingItem | label |
| toggleShoppingItem | id |
| deleteShoppingItem | id |
| clearCheckedShoppingItems | (none) |

The source of truth for each action's fields is its `formData.get(...)`
calls in `src/app/**/actions.ts`; the list lives in
`src/lib/assistant-actions.ts`.

### Everything the household has
```bash
curl -s "$APP_URL/api/assistant/export" -H "Authorization: Bearer $FAMILY_FINANCES_API_KEY"
```
Same as the app's backup download (password hashes left out).

## What it can't do
Change passwords, make recovery codes, create invites or reset links, or sign
anyone up. A leaked key can't lock the family out of their logins. To shut it
off, delete either Vercel setting and redeploy.
