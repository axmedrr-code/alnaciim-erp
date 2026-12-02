// Bulk Customer Import — this ERP's customer registration is HNO-based: HNO
// is the one permanent, unique identifier a customer is looked up by
// everywhere (POS included), matching the predecessor system's account
// numbering.
//
// QuickBooks-Desktop-style behavior: one upload does the whole import in one
// pass. Every row that's individually valid gets written — a bad row never
// blocks or rolls back the good ones around it, because with a 26,000-row
// legacy file, thousands of imperfect rows are expected and the operator
// needs the clean 24,000 in today, not after a full data-cleanup pass. Each
// row is written with its own statement (not one all-or-nothing
// transaction), and every row that couldn't be written is collected into an
// error report the operator downloads and fixes separately.
//
// Uses the `xlsx` (SheetJS) npm package to parse both .xlsx and .csv. Note:
// that package has known unfixed advisories (prototype pollution / ReDoS —
// GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9). This endpoint is gated to
// Admin/Sales Manager only, matching every other write-path in this ERP.
const { Router } = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { pool, withTransaction } = require('../config/db');
const { nextHno } = require('../services/hnoService');
const { resolveCostCenterId } = require('../services/accountingService');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const { safeCustomerImportFailure } = require('../services/customerImportErrors');

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// Exact column order the template ships with and the import expects.
const TEMPLATE_COLUMNS = ['HNO', 'Name', 'Customer Phone', 'Guarantor Name', 'Tel', 'Status'];
const VALID_STATUSES = ['active', 'inactive', 'suspended', 'closed'];
const ERROR_REPORT_COLUMNS = ['Excel Row Number', 'HNO', 'Customer Name', 'Error Reason', 'Suggested Fix'];

// Header matching is case/whitespace-tolerant — "hno", " HNO ", "Hno" all
// resolve to the same field, since real-world spreadsheets are never
// perfectly consistent.
function normalizeHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const FIELD_MAP = {
  'hno': 'hno', 'name': 'name', 'customer phone': 'customer_phone',
  'guarantor name': 'guarantor_name', 'tel': 'guarantor_phone', 'status': 'status'
};

// HNO is a plain tank number (7739) — never stored or matched with a
// thousands separator. Excel renders a numeric-formatted HNO cell with its
// display grouping (e.g. "14,054"), so every comma and stray space is
// stripped right here, at the only place HNO ever enters the system.
function normalizeHno(value) {
  return String(value == null ? '' : value).replace(/[,\s]/g, '');
}

function parseWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new ApiError(400, 'The uploaded file has no readable sheet');
  const raw = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  return raw.map((row, i) => {
    const mapped = { _row: i + 2 }; // +2: header row + 1-based
    for (const [key, value] of Object.entries(row)) {
      const field = FIELD_MAP[normalizeHeader(key)];
      if (field) mapped[field] = typeof value === 'string' ? value.trim() : value;
    }
    if (mapped.hno !== undefined) mapped.hno = normalizeHno(mapped.hno);
    return mapped;
  });
}

// Status never fails the import — blank or unrecognized text both fall back
// to Active, since that's the correct default for legacy rows either way.
function normalizeStatus(value) {
  const s = String(value || '').trim().toLowerCase();
  return VALID_STATUSES.includes(s) ? s : 'active';
}

// Only two things can ever skip a row: missing HNO, or missing Name. Phone
// numbers are never validated strictly enough to reject a row — bad or
// missing phone data just gets stored as-is or blank.
function validateRow(row) {
  if (!row.hno) return { reason: 'Missing HNO', fix: 'Enter a unique HNO value for this row' };
  if (!row.name) return { reason: 'Empty customer name', fix: 'Enter the customer\'s name for this row' };
  return null;
}

function errorRow(row, reason, fix) {
  return { row: row._row, hno: row.hno || null, name: row.name || null, reason, fix };
}

// One-shot import: parse, validate, and write in the same request. HNO is the
// permanent physical tank number stamped on the drum — set once, at INSERT,
// from the file's own value, and NEVER auto-generated or reassigned
// afterward. A row whose HNO already exists is not an error: it's an update
// to that customer's Name/Phone/Guarantor/Status, exactly like re-registering
// the same drum with corrected details. Two rows in the same file sharing an
// HNO behave the same way — the first inserts, the second updates the row
// just inserted — so no separate in-file duplicate tracking is needed. A bad
// row never blocks or rolls back the good ones around it.
router.post('/customers/import', requireRole('Admin', 'Sales Manager'), upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'No file uploaded');
  const rows = parseWorkbook(req.file.buffer);
  if (!rows.length) throw new ApiError(400, 'The file has no data rows');

  // The customers of this file belong to one salesperson (his customers: he finds only them on Truck Sales). Optional: without it nothing changes.
  let owner = null;
  if (req.body && req.body.sales_rep_id) {
    const id = Number(req.body.sales_rep_id);
    const { rows: reps } = Number.isInteger(id) ? await pool.query(`SELECT u.id, u.full_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.is_active AND r.name = 'Sales Rep'`, [id]) : { rows: [] };
    if (!reps[0]) throw new ApiError(400, 'The salesperson must be an active Sales Rep');
    owner = reps[0];
  }
  const errors = [];
  const candidates = [];

  for (const row of rows) {
    const invalid = validateRow(row);
    if (invalid) { errors.push(errorRow(row, invalid.reason, invalid.fix)); continue; }
    candidates.push(row);
  }

  let imported = 0, updated = 0, otherRep = 0;

  // Each row is its own statement/round-trip (no shared transaction) so a
  // failure on one row — a stray DB constraint, a bad value — can't roll back
  // every good row already written before it.
  for (const row of candidates) {
    const status = normalizeStatus(row.status);
    try {
      // Existing customers are the common re-import case, so update directly
      // by immutable HNO with one round-trip. The upsert handles a concurrent
      // insert race without ever changing HNO or duplicating the customer.
      const { rows: updatedRows } = await pool.query(
        `UPDATE customers SET name = $1, phone = $2, guarantor_name = $3, guarantor_phone = $4, status = $5, sales_rep_id = COALESCE($7::int, sales_rep_id)
         WHERE hno = $6 AND ($7::int IS NULL OR sales_rep_id IS NULL OR sales_rep_id = $7::int) RETURNING id`,
        [row.name, row.customer_phone || null, row.guarantor_name || null, row.guarantor_phone || null, status, row.hno, owner ? owner.id : null]
      );
      if (updatedRows[0]) {
        updated++;
        continue;
      }
      if (owner) {
        const { rows: existing } = await pool.query('SELECT c.id, u.full_name AS rep_name FROM customers c LEFT JOIN users u ON u.id = c.sales_rep_id WHERE c.hno = $1', [row.hno]);
        if (existing[0]) {
          otherRep++;
          errors.push(errorRow(row, `This HNO already belongs to another salesperson (${existing[0].rep_name || 'another'})`, 'A company with two places has one HNO for each place: give this place its own HNO in the file, or move the customer to the other salesperson.'));
          continue;
        }
      }

      const { rows: insertedRows } = await pool.query(
        `INSERT INTO customers (code, hno, name, type, phone, guarantor_name, guarantor_phone, status, sales_rep_id)
         VALUES ($1,$2,$3,'retail',$4,$5,$6,$7,$8)
         ON CONFLICT (hno) DO NOTHING RETURNING id`,
        [row.hno, row.hno, row.name, row.customer_phone || null, row.guarantor_name || null, row.guarantor_phone || null, status, owner ? owner.id : null]
      );
      if (insertedRows[0]) {
        const customerId = insertedRows[0].id;
        await pool.query(`UPDATE customers SET code = $1 WHERE id = $2`, [`CUST-${String(customerId).padStart(4, '0')}`, customerId]);
        imported++;
      } else {
        // Another import may have inserted this HNO between the UPDATE and
        // INSERT. Re-read/update it as a normal customer refresh.
        const { rows: racedUpdate } = await pool.query(
          `UPDATE customers SET name = $1, phone = $2, guarantor_name = $3, guarantor_phone = $4, status = $5, sales_rep_id = COALESCE($7::int, sales_rep_id)
           WHERE hno = $6 AND ($7::int IS NULL OR sales_rep_id IS NULL OR sales_rep_id = $7::int) RETURNING id`,
          [row.name, row.customer_phone || null, row.guarantor_name || null, row.guarantor_phone || null, status, row.hno, owner ? owner.id : null]
        );
        if (!racedUpdate[0]) throw new Error('Customer HNO conflict could not be resolved');
        updated++;
      }
    } catch (err) {
      const safeFailure = safeCustomerImportFailure(err);
      errors.push(errorRow(row, safeFailure.reason, safeFailure.fix));
    }
  }

  await logAudit(pool, {
    userId: req.user.id, action: 'CREATE', entityType: 'bulk_import', entityId: null,
    newValue: { total: rows.length, imported, updated, errors: errors.length, sales_rep: owner ? owner.full_name : null }
  });

  res.status(201).json({
    data: {
      total: rows.length, imported, updated, skipped: errors.length, belongs_to_other_salesperson: otherRep, sales_rep: owner ? owner.full_name : null,
      errors_count: errors.length,
      errors
    },
    error: null
  });
}));

// Error Report download — takes back exactly the error rows the import
// response returned (nothing is persisted server-side) and renders them as an
// .xlsx the operator can filter/fix and re-import.
router.post('/customers/error-report', requireRole('Admin', 'Sales Manager'), asyncHandler(async (req, res) => {
  const { errors } = req.body;
  if (!Array.isArray(errors)) throw new ApiError(400, 'errors is required');

  const aoa = [ERROR_REPORT_COLUMNS, ...errors.map((e) => [e.row, e.hno || '', e.name || '', e.reason, e.fix || ''])];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Import Errors');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="customer-import-errors.xlsx"');
  res.send(buffer);
}));

// Downloadable starter template — header row + one worked example, matching
// exactly the columns this endpoint parses.
router.get('/customers/template', requireRole('Admin', 'Sales Manager'), asyncHandler(async (req, res) => {
  const example = ['1001', 'Jane Customer', '7793418', '', '', 'Active'];
  const ws = XLSX.utils.aoa_to_sheet([TEMPLATE_COLUMNS, example]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Customers');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="customer-import-template.xlsx"');
  res.send(buffer);
}));

// ---------------------------------------------------------------------------
// Customers + what they owe, from the old lists of ONE salesperson. Columns (by header): Customer Number (the customer's phone), Customer Name, Balance.
// No HNO is given (the Ice and Bottled Water customers have none). A customer of this salesperson with the same name is found (phone completed), otherwise registered (retail, his customer).
// The balance becomes ONE "opening balance" invoice (no items, is_opening: left out of the sales reports) that WAITS (status pending) until the Sales Manager confirms the
// import (POST /customer-balances/confirm); then the Cashier collects it. It never posts to the ledger: Finance is not touched.
// Each row is its own transaction; a customer that already has an opening invoice is never given a second one.
// ---------------------------------------------------------------------------
const HEADER_ALIASES = { 'customer number': 'phone', 'customer phone': 'phone', 'phone': 'phone', 'customer name': 'name', 'name': 'name', 'balance': 'balance' };
// A workbook with one sheet per salesperson (sheets named like them): the sheet of the chosen salesperson is read; otherwise the first sheet.
function pickSheet(wb, repName) {
  const n = String(repName).trim().toLowerCase();
  const hit = wb.SheetNames.find((x) => { const k = x.trim().toLowerCase(); return k && (k === n || n.includes(k) || k.includes(n)); });
  return hit || wb.SheetNames[0];
}
function parseBalanceRows(buffer, repName) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheet = wb.Sheets[pickSheet(wb, repName)];
  const grid = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true }) : [];
  if (!grid.length) return [];
  const cols = {};
  grid[0].forEach((h, i) => { const k = HEADER_ALIASES[String(h).trim().toLowerCase()]; if (k && cols[k] === undefined) cols[k] = i; });
  if (cols.name === undefined || cols.balance === undefined) throw new ApiError(400, 'The first row must have the columns: Customer Number, Customer Name, Balance');
  return grid.slice(1).map((r, i) => ({ _row: i + 2, name: String(r[cols.name] ?? '').trim(), phone: cols.phone === undefined ? '' : String(r[cols.phone] ?? '').trim(), balance: r[cols.balance] }))
    .filter((r) => r.name || r.phone || String(r.balance).trim() !== '');
}

router.post('/customer-balances/import', requireRole('Admin', 'Sales Manager'), upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'No file uploaded');
  const id = Number(req.body && req.body.sales_rep_id);
  const { rows: reps } = Number.isInteger(id) && id > 0
    ? await pool.query(`SELECT u.id, u.full_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.is_active AND r.name = 'Sales Rep'`, [id]) : { rows: [] };
  if (!reps[0]) throw new ApiError(400, 'Choose an active Sales Rep: the customers of the file become his');
  const rep = reps[0];
  const rows = parseBalanceRows(req.file.buffer, rep.full_name);
  if (!rows.length) throw new ApiError(400, 'The file has no data rows');

  const errors = [];
  const bad = (r, reason, fix) => errors.push({ row: r._row, hno: null, name: r.name || null, reason, fix });
  const seen = new Set();
  const stats = { total: rows.length, customers_new: 0, customers_found: 0, invoices: 0, invoice_total: 0, credits: 0 };

  for (const r of rows) {
    const key = r.name.toLowerCase().replace(/\s+/g, ' ');
    if (!r.name) { bad(r, 'Missing customer name', 'Write the customer name'); continue; }
    const text = String(r.balance).replace(/[,$\s]/g, '');
    const balance = text === '' ? NaN : Number(text);
    if (!Number.isFinite(balance)) { bad(r, 'The balance is not a number', 'Write the balance as a number, for example 125.50'); continue; }
    if (seen.has(key)) { bad(r, 'This name is twice in the file', 'Two places of one company need two different names (for example "Name - Hargeysa" and "Name - Burco")'); continue; }
    seen.add(key);
    const amount = Math.round(balance * 100) / 100;
    const phone = r.phone && !/^lama qorin$/i.test(r.phone) ? r.phone.slice(0, 30) : null;

    try {
      const outcome = await withTransaction(async (client) => {
        const { rows: found } = await client.query(`SELECT id, phone FROM customers WHERE sales_rep_id = $1 AND lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = $2`, [rep.id, key]);
        if (found.length > 1) return { error: ['This name is already twice in the customers of this salesperson', 'Rename one of them, then import again'] };
        let customerId, isNew = false;
        if (found[0]) {
          customerId = found[0].id;
          if (phone && !found[0].phone) await client.query('UPDATE customers SET phone = $1 WHERE id = $2', [phone, customerId]);
        } else {
          // Customers of the Ice and Bottled Water sales have no HNO (it belongs to the bulk-water accounts): only the internal code.
          const ins = await client.query(`INSERT INTO customers (code, name, type, phone, status, sales_rep_id) VALUES ($1,$2,'retail',$3,'active',$4) RETURNING id`, [`TMP-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.slice(0, 20), r.name, phone, rep.id]);
          customerId = ins.rows[0].id; isNew = true;
          await client.query('UPDATE customers SET code = $1 WHERE id = $2', [`CUST-${String(customerId).padStart(4, '0')}`, customerId]);
        }
        if (amount < 0) return { customerId, isNew, credit: amount };
        if (amount === 0) return { customerId, isNew };
        const { rows: has } = await client.query(`SELECT id, total_amount FROM sales_orders WHERE customer_id = $1 AND is_opening AND status NOT IN ('cancelled','reversed')`, [customerId]);
        if (has[0]) return { customerId, isNew, hasOpening: Number(has[0].total_amount) };
        const costCenterId = await resolveCostCenterId(client, null, 'CC-SALES');
        const invoiceHno = await nextHno(client, 'invoice');
        const orderNumber = `OB-${String(customerId).padStart(6, '0')}-${Date.now().toString(36).toUpperCase()}`;
        const { rows: so } = await client.query(
          `INSERT INTO sales_orders (order_number, invoice_hno, customer_id, sale_type, status, payment_status, sales_rep_id, subtotal, total_amount, notes, cost_center_id, is_opening, order_date)
           VALUES ($1,$2,$3,'credit','pending','unpaid',$4,$5,$5,$6,$7,true,CURRENT_DATE) RETURNING id`,
          [orderNumber, invoiceHno, customerId, rep.id, amount, 'Opening balance (imported from the old list)', costCenterId]);
        return { customerId, isNew, invoiced: amount };
      });
      if (outcome.error) { bad(r, outcome.error[0], outcome.error[1]); continue; }
      if (outcome.isNew) stats.customers_new++; else stats.customers_found++;
      if (outcome.invoiced) { stats.pending_invoices = (stats.pending_invoices || 0) + 1; stats.invoices++; stats.invoice_total = Math.round((stats.invoice_total + outcome.invoiced) * 100) / 100; }
      if (outcome.credit) { stats.credits++; bad(r, `The balance is negative (${outcome.credit}): the customer was saved, but no opening invoice was made`, 'A customer credit is entered by hand (a payment in advance)'); }
      if (outcome.hasOpening !== undefined) bad(r, `This customer already has an opening balance invoice (${outcome.hasOpening})`, 'Nothing was added; correct it from the customer statement if it is wrong');
    } catch (err) {
      bad(r, 'The row could not be saved', 'Check the name, the phone and the balance of this row');
    }
  }

  await logAudit(pool, { userId: req.user.id, action: 'CREATE', entityType: 'bulk_import', entityId: null, newValue: { kind: 'customer_balances', sales_rep: rep.full_name, ...stats, errors: errors.length } });
  res.status(201).json({ data: { ...stats, sales_rep: rep.full_name, errors_count: errors.length, errors }, error: null });
}));

// The opening-balance invoices that wait for the confirmation of the Sales Manager, per salesperson.
router.get('/customer-balances/pending', requireRole('Admin', 'Sales Manager'), asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT so.sales_rep_id, u.full_name AS sales_rep, COUNT(*)::int AS invoices, COALESCE(SUM(so.total_amount), 0)::float AS total
     FROM sales_orders so LEFT JOIN users u ON u.id = so.sales_rep_id
     WHERE so.is_opening AND so.status = 'pending' AND so.opening_confirmed_at IS NULL GROUP BY so.sales_rep_id, u.full_name ORDER BY u.full_name`);
  res.json({ data: rows, error: null });
}));

// The Sales Manager confirms the imported balances of one salesperson: they become debts the Cashier (and the salesman's truck) can collect.
router.post('/customer-balances/confirm', requireRole('Admin', 'Sales Manager'), asyncHandler(async (req, res) => {
  const id = Number(req.body && req.body.sales_rep_id);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'Choose the salesperson whose imported balances you confirm');
  const result = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE sales_orders SET status = 'delivered', opening_confirmed_at = now(), opening_confirmed_by = $2
       WHERE is_opening AND status = 'pending' AND opening_confirmed_at IS NULL AND sales_rep_id = $1 RETURNING id, total_amount`, [id, req.user.id]);
    const total = rows.reduce((n, r) => n + Number(r.total_amount), 0);
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'bulk_import', entityId: null, newValue: { kind: 'customer_balances_confirmed', sales_rep_id: id, invoices: rows.length, total: Math.round(total * 100) / 100 } });
    return { invoices: rows.length, total: Math.round(total * 100) / 100 };
  });
  res.json({ data: result, error: null });
}));

module.exports = router;
