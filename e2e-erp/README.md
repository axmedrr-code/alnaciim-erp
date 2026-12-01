# Real-browser end-to-end tests (Playwright)

These tests drive the **real ERP in a real browser** (the Microsoft Edge that is already installed, through Playwright's `msedge`
channel, so no browser is downloaded). They sign in through the actual login form, click through the actual pages and check the
result in the database.

## What runs

`npm test` starts a **local** stack and tears it down again:

| Part | How | Notes |
|---|---|---|
| Backend | `node src/index.js` on `:4000` | throwaway JWT secret, scheduled backups disabled |
| Frontend | `npm run dev` (Vite) on `:5173` | proxies `/api` to the local backend |
| Database | the isolated **test** database | Neon TEST or a local test database |

Nothing here touches production, Railway, Render or Vercel.

## Run it

```powershell
$env:TEST_DATABASE_URL = '<Neon TEST or local test database URL>'
$env:TEST_DATABASE_EXPECT_HOST = '<its host name>'   # pins the target; must equal the URL's host
$env:TEST_DATABASE_SSL = 'true'                      # for Neon
cd e2e-erp
npm install
npm test            # all specs, one after another
npx playwright test tests/auth.spec.js      # one file
npx playwright show-report                  # HTML report (screenshots and traces of failures)
```

## Keep the tests away from the working data (own schema)

The same Neon TEST database is also used for real work and UAT. The tests create, change and reset data (test users, trucks, stores, stock), so they
must not run in the schema that holds that work (`public`). Give them a schema of their own **inside the same database** (no extra database needed):

```powershell
# once: creates the schema "e2e" with the project schema and seed (does nothing if it exists; never touches "public")
cd backend
node src/scripts/create-test-schema.js e2e

# every run (the backend tests and this suite): the same variables as above, plus
$env:TEST_DATABASE_SCHEMA = 'e2e'
```

With `TEST_DATABASE_SCHEMA` set, the tests, the backend they start and the global setup/teardown use `search_path=e2e`; "public" is never read or changed.
Without it nothing changes (the old behaviour). `public` is refused as a value. When the project schema changes (a new migration), drop the
test schema (`DROP SCHEMA e2e CASCADE`) and create it again.

`lib/guard.js` refuses to run unless the database host is `localhost` or `*.neon.tech`, is not Railway, and equals
`TEST_DATABASE_EXPECT_HOST`. It never reads `DATABASE_URL`.
Ports 4000 and 5173 must be free (stop any dev servers first).
This suite sits beside the older `e2e/` suite (different users, `e2e.<key>`; different data): both use ports 4000 and 5173, so run them one after the other.

## Test data and passwords

`global-setup.js` creates (or resets) users `e2e.<key>@alnaciim.test` and an isolated department, two warehouses, two products and
a customer, all marked `E2E`. Every user gets a **random password that lives only in the test process' environment**: it is never
printed or written to disk. `global-teardown.js` deactivates the accounts afterwards. The real UAT accounts and departments are
never touched.

## What is covered

| Spec | Flow |
|---|---|
| `auth.spec.js` | login/logout, wrong password and unknown account (same message), deactivated account, `/login` while signed in, **password change ends the other sessions and keeps this one** |
| `access.spec.js` | for 7 roles: the menu equals the policy; every page opens or shows "You do not have access"; unknown URL; the API refuses what the menu hides |
| `storekeeper.spec.js` | Raw-Materials storekeeper sees only the own warehouse; records a movement (stock changes); a finished good into the RM warehouse is refused |
| `cashier-sale.spec.js` | Cashier has no Reports tab; cash sale (invoice saved, stock down); too-large quantity and negative price refused; credit sale |
| `emergency-request.spec.js` | storekeeper raises an **emergency** request (reason and date required) → Department Head approves → Operation Manager approves and signs → storekeeper sees both signatures |
| `production.spec.js` | a Technician has no Materials & Goods tab and cannot plan an order; a Production Manager plans a bottling order (listed first) → starts → completes it (raw material leaves the store through the BOM) → the completer cannot approve → a **different** manager approves with a reason and only then the finished goods enter stock |
| `collector.spec.js` | the Collector finds a customer by HNO and sees the debt (created through the API by the Cashier) → a zero amount is refused → a cash payment gets receipt numbers and is saved against the customer, the balance refreshes → the receipts appear in Payment History and add up to the amount paid → no access to Finance |
| `procurement.spec.js` | a Procurement Officer raises a purchase order → goods cannot be received yet → the officer cannot authorize it → the Operation Manager authorizes and signs it → the officer sends it → the storekeeper receives 60 accepted / 10 damaged / 5 rejected (only 60 enter stock, notes kept) → cannot receive into another warehouse → receives the rest and the order closes as received |
| `finance.spec.js` | a Finance Officer: an unbalanced journal entry cannot be saved → saved as a draft (ledger unchanged) → posted (cash +40) → the trial balance stays balanced → reversed with an offsetting entry (cash back) → no PO authorization panel |
| `truck-cartons.spec.js` | the Storekeeper loads 20 cartons of bottled water on a truck → the Cashier sells 5 from the truck on the Retail screen → the Storekeeper sees loaded 20 / sold 5 / on the truck 15 (a Data Entry Operator sees it but cannot load or receive) → counts 13 and receives them: only 13 go back into the store, the 2 missing stay counted on the truck → Logistics sees the shortage |
| `truck-sales.spec.js` | the Sales Rep of the truck lands on Truck Sales (minimal shell) and sees the truck, the crew and the cartons with the price → registers a customer on the spot and sells 4 cartons for cash at the list price → a credit sale to that new customer is refused until a limit is set → the Driver of the truck sells 3 cartons on credit to a customer with a credit account → the Sales Rep collects 30 of what the customer owes → Today shows the cash to hand over (cash sales + cash collected) → the crew cannot open the console, other roles cannot open Truck Sales |
| `logistics.spec.js` | a Data Entry Operator reports damaged goods (a route is required) → cannot investigate or resolve → a Route Supervisor investigates and resolves with notes (too-short notes refused; saved in the database) → a Cashier is refused the page |

## Limits

Only Edge (Chromium) is used. The suite checks the main flows of five roles; it is not a replacement for the staff UAT in
`docs/UAT_PLAN.md`. Tests leave their E2E data in the test database (each run uses unique request titles).
