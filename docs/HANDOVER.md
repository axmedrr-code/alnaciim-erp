# Al-Naciim ERP — Engineering handover

Status: working TEST system; all modules below are built and covered by tests.
This file contains **no secrets**. Credentials are handed over separately (see section 9).

## 1. What this is

ERP for Al-Naciim Water Company: sales and POS, customers and billing, inventory,
production (including blow moulding), procurement, truck sales and logistics,
finance and accounting, maintenance, tanks, reports.

| Part | Folder | Stack |
|---|---|---|
| API | `backend/` | Node 22, Express 4, `pg`, JWT, validation schemas in `backend/src/validation/schemas.js` |
| ERP web app | `frontend/` | React 18, Vite, React Router, vitest |
| POS web app | `pos/` | React/Vite, separate Vercel project, **same backend and database** |
| Database | `database/` | PostgreSQL; numbered migrations `database/migrations/NNN_*.sql` (001–056) |
| Docs | `docs/` | `DEPLOY_TEST.md`, `DESIGN.md`, `PROCUREMENT_MODULE_PLAN.md`, `UAT_PLAN.md`, `ERP_COMPLETION_REPORT.md`, `INTEGRATION_ARCHITECTURE_PROPOSAL.md` |

Routes live in `backend/src/routes/*.routes.js` (one file per area, e.g. `procurement`,
`production`, `blowMoulding`, `truckSales`). Role rules are in
`backend/src/middleware/permissions.js` (e.g. `MANAGE` = Admin + Production Manager for blow moulding).

## 2. Environments

```
GitHub main
  ├─ frontend/ → Vercel  alnaciim-erp-test      https://alnaciim-erp-test.vercel.app
  ├─ pos/      → Vercel  alnaciim-pos-test
  └─ backend/  → Render  alnaciim-erp-test-api  https://alnaciim-erp-test-api.onrender.com  (health: /health)
                   └─ Neon PostgreSQL (TEST)
```

- Only TEST is covered here. Details: `docs/DEPLOY_TEST.md`.
- The Render free instance sleeps; the first request can take 20–50 s.
- The ERP/POS stack is **independent** from any other company system (Odoo, WMS, NUWACO,
  GEEDSAN, Railway). Do not share code, databases, env values or deployments with them.

## 3. Run locally

```
# database: local PostgreSQL, then
cd backend  && cp .env.example .env   # fill DATABASE_URL and JWT_SECRET yourself
npm install && npm run migrate && npm run seed     # ONLY on an empty database
npm run dev                                          # API on PORT (default 4000)

cd frontend && npm install && npm run dev            # set VITE_API_URL=http://localhost:4000/api/v1
cd pos      && npm install && npm run dev
```

Never run `migrate` or `seed` against a database that already has data.

## 4. Tests

| Kind | Command | Notes |
|---|---|---|
| Backend unit | `cd backend && npm run test:unit` | no database |
| Backend e2e | `npm run test:e2e:<area>` (see `backend/package.json`) | needs a database; they create an isolated `e2e` schema (`tests/e2e/testSchema.js`) and run against the HTTP API. New migrations must also be applied to that schema. |
| Frontend | `cd frontend && npm test` | vitest; last known result 348/348 |

Last known results: blow-moulding e2e 52/52, production e2e 101/101, uat-workflows 153/153.
Do not weaken assertions or mock the database to make a test pass.

## 5. Deploy TEST

1. Merge the PR into `main`.
2. **Backend first**: Render → service `alnaciim-erp-test-api` → Manual Deploy → *Deploy latest commit*.
3. Wait for `/health` = 200.
4. **Then frontend**: Vercel deploy of `frontend/` (and `pos/` if it changed). Frontend-only change: Vercel only.
5. If the PR has a migration, apply it to the TEST database **before** step 2
   (`backend/src/scripts/apply-migration.js`).

## 6. Conventions

- One branch per change (`feat/...`), PR into `main`, no force-push.
- A migration is a new numbered file; never edit an applied one.
- Money and stock changes run inside one DB transaction (`withTransaction`); stock goes through
  `postStockMovement` in `backend/src/utils/stockLedger.js`.
- Deleting or resetting records needs explicit owner approval.
- No secrets in git, logs, PRs or chat.

## 7. Business rules that are easy to get wrong

**Procurement.** PO (authorized → sent) → receive (stock IN, journal Dr Inventory 1200 / Cr Payable 2000)
→ supplier invoice → 3-way match → approval (the registrar cannot approve their own) → payment request
→ decision by Admin / Operation Manager (the requester cannot approve their own). Direct PO payments are closed (409).

**Moving-average cost.** `updateAverageCost` (stockLedger.js) runs after the IN movement:
`new = (stockBefore × oldCost + qty × cost) / (stockBefore + qty)`, 4 decimals; if there was no stock, cost = incoming cost.
Used on PO receive and blow-moulding output. Not recomputed on void or on historical data.

**Bill of materials.** One BOM per product (`product_id` UNIQUE). Editable via `PUT /production/bom/:id`.
A recipe may use the empty bottle (blow-moulding output) instead of the preform — never both, or the preform is counted twice.

**Blow moulding** (migrations 055, 056; tables `blow_shift_logs`, `production_loss_rules`, `production_workers`).
- One non-voided log per worker per day. `POST /production/blow/logs` (single) and `POST /production/blow/logs/bulk` (up to 50 workers, all or nothing, duplicate workers rejected).
- A log posts preform OUT (good + damaged) and empty-bottle IN (good), in raw-material warehouses. Bottle cost = preform unit cost.
- Free allowance 20 pcs/day (rule in `production_loss_rules`, changeable). Chargeable = damaged − allowance, at the preform unit cost.
- The Production Manager approves or waives the charge; approved charges feed Salary Deductions. Void is refused after approval.

**Truck cash sales.** Wait for Sales Manager and Cashier approval; drivers and sales reps see approved/rejected news
(banner and bell) for 7 days (`useCollectionNews.js`).

## 8. Open items and known notes

- No dedicated "Empty bottles" list for the different sizes (category/filter).
- Blow-moulding test data exists on TEST (product 656, warehouse 662, workers BLW-01/BLW-02, two logs) — clean up before real use.
- Pending truck collections are still counted in cash/collector reports.
- The "My collections" card sits inside the Today card.
- Average cost is not recomputed on void; "Caag faaruq 500ml" cost stays 0 until a new blow log.
- Accounts payable (2000) shows an open accrual from received POs.
- Backups: the Render TEST runtime has no `pg_dump`, so scheduled backups are disabled there.
- Production is **not** covered by this handover.

## 9. Access to hand over (by the owner, not through this file)

| System | Give the team | How |
|---|---|---|
| GitHub `axmedrr-code/alnaciim-erp` | Collaborator / team access with their own accounts | GitHub invitation |
| Render service | Team membership | Render invitation |
| Vercel (ERP + POS projects) | Team membership | Vercel invitation |
| Neon TEST project | Team membership | Neon invitation |
| Secrets (`DATABASE_URL`, `JWT_SECRET`, test logins) | Only what they need | Password manager; rotate any value that was ever sent over chat or email |

Each engineer signs in with their own account; nobody shares one login. After handover, rotate the TEST secrets.
