# Test data inside the UAT database (Neon TEST) - read-only inventory

Date: 2026-11-28 (inventory) and 2026-11-29 (status below). The inventory in sections 1-3 is the state of 2026-11-28, taken with SELECT queries only on Neon TEST ("ALNACIIM TEST - NOT RAILWAY DATA").

## Status (2026-11-29)

| Step | Done | Result |
|---|---|---|
| C1 - deactivate the 198 active test accounts (incl. 3 Admin) | yes, approved by the owner | 0 active test accounts; ids saved for undo. PR #50 keeps the suites from leaving new ones active. |
| C2 - deactivate test master data | yes, approved by the owner | 20 warehouses, 250 products, 41 suppliers, 342 customers, 55 machines, 200 trucks set inactive (nothing deleted; ids saved). Now active: 5 warehouses, 22 products, 6 suppliers, 14,140 customers, 6 machines, 2 trucks (the real and UAT rows). PR #54 makes the Playwright teardown, the backend suites and the procurement phase tests deactivate what they create, also when a suite crashes. |
| Bulk Water classification | yes | The 14,140 imported customers are Bulk Water (drum / tank) customers; no Ice or Bottled Water customer exists yet (PR #51, #52). |
| C3 - the test invoices, payments and ledger entries (about $92k) | **no, owner's decision** | They still count in the sales and finance reports: deactivating hides rows from pick lists, it does not remove them from the books. |
| A - a second test database for the automatic suites | **no, owner's decision** | The only complete fix; creating the Neon branch is an account action for the owner. |

The inventory below is kept as it was on 2026-11-28.

**Nothing was changed, deleted or deactivated while the inventory was taken.**
"Test-like" means a name / code / SKU / batch / PO prefix of `E2E`, `TST`, `UATWF`, `WSEP`, `PWB`, `AU`, `QC` (the prefixes the automatic test suites use).
Real UAT accounts (`uat.*`, 21 of them) and the imported customers are not counted as test data.

## 1. What is there

| Area | Test-like | Total | Share |
|---|---|---|---|
| Customers | 325 (308 active) | 14,465 | 2% |
| Sales orders (not cancelled/reversed) | **421** | 483 | **87%** |
| Sales value | **$92,688** | $94,249 | **98%** |
| Products | 243 (235 active) | n/a | |
| Warehouses (E2E / TST / UATWF / WSEP) | 28 (20 active) holding 33,728 units | | |
| Suppliers | 49 (41 active) | | |
| Production batches | 158 | 164 | 96% |
| Purchase orders | 35 | 99 | 35% |
| Purchase requisitions | 11 | 383 | 3% |
| Machines / trucks / qaades / departments | 55 / 66 / 10 / 1 | | |
| Route runs | 43 | 194 | 22% |
| Logistics incidents | 4 | 57 | 7% |
| Journal entries (description with a test prefix) | 125 | 988 | 13% |
| Test user accounts (`@alnaciim.test`, not `uat.*`) | 213 (**198 active**) | | |

## 2. Why it matters for the UAT

* **Dashboards show test money.** 98% of the sales value is test data. Ledger balances (posted entries, all sources): Sales Revenue - Water 4000 = $91,809.50 credit, Accounts Receivable 1100 = $69,104.50 debit, Cash on Hand 1000 = $14,063.35 debit. A Sales Manager or Finance Officer looking at the Overview, Receivables, Top Debtors or the Trial Balance sees mostly "E2E" customers.
* **Pick lists** (customers, products, warehouses, routes, suppliers) contain "E2E ..." rows next to the real ones.
* **Production list** hides `TST-` / `E2E-` batches by default (a switch exists); the other lists do not.

## 3. Security note

198 test accounts are **active**. Their passwords are random or unknown (created with minted tokens or random hashes), so nobody can sign in, but they are active accounts with real roles, including **Admin**: `usr.adm2@alnaciim.test`, `aud.Admin@alnaciim.test`, `au.k0@alnaciim.test`. Two of these groups (`au.k*`, `aud.*`) were created today by my own read-only audit script; the others come from the older test suites. `e2e.*` accounts of the Playwright suite are deactivated by its teardown. The real Admin is `admin@alnaciim.com`.

## 4. Options (your decision)

**A. A second test database (recommended, the only real fix).** Create another Neon branch/database for the automatic tests and point the suites at it (`TEST_DATABASE_URL`); keep the UAT database for people only. Creating the database is an account action, so it is yours; I can then change the code/guard and the runner scripts.

**B. Hide test data in the screens (stop-gap).** Dashboards and lists skip rows with the test prefixes (the production list already does). It hides rather than removes, and every new list needs the filter.

**C. Clean the current UAT database (only with your approval, per item).** Prefer **deactivate** over delete (the ledger and audit logs are append-only and reference these rows).
1. Deactivate the 198 active test accounts (no password is lost; the real `uat.*` and `admin@alnaciim.com` are excluded).
2. Deactivate test warehouses, products, suppliers, machines, trucks and customers (`is_active = false` / `status = 'inactive'`) so they leave the pick lists.
3. Financial effect: the test invoices and payments stay in the ledger. Removing them from the books needs reversal entries or a database reset, which is a separate decision (a reset of the TEST database loses the UAT progress too).

Draft statements for 1 (NOT RUN; review before use):

```sql
-- test accounts: deactivate, never touch uat.* or the real admin
UPDATE users SET is_active = false
 WHERE email ~* '@alnaciim\.test$' AND email !~ '^uat\.' AND email <> 'admin@alnaciim.com' AND is_active;
```

## 5. What I recommend

1. **A + C1** now: new test database for the suites, and deactivate the leftover test accounts (small, reversible).
2. Decide about the ledger (C3) only after the UAT of the Finance reports, because a reset removes the UAT's own entries too.
