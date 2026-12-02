const { Router } = require('express');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const schemas = require('../validation/schemas');
const { nextHno } = require('../services/hnoService');
const { logAudit } = require('../services/auditService');
const { PERM } = require('../middleware/permissions');
const { customerReadPolicy } = require('../services/customerReadPolicy');

const router = Router();
router.param('id', (req, res, next, v) => (/^\d+$/.test(String(v)) && Number(v) <= 2147483647 ? next() : next(new ApiError(404, 'Record not found'))));
const CUSTOMER_READ_ROLES = [...new Set([...PERM.SALES_FIN, 'Driver', 'Data Entry Operator'])];
// Full historical customer ledgers are for Sales/Finance management. Collectors
// use the payment-specific Billing search, and Drivers use only route HNO lookup.
const CUSTOMER_LEDGER_ROLES = PERM.SALES_FIN;

router.get('/', requireRole(...CUSTOMER_READ_ROLES), asyncHandler(async (req, res) => {
  const { type, search, hno, hno_like, limit, qaade_id, status } = req.query;
  const access = customerReadPolicy(req.user.role, req.query);
  if (!access) throw new ApiError(400, 'Driver and Data Entry customer lookup requires an HNO');
  if (access.hnoOnly && search) throw new ApiError(400, 'Driver and Data Entry customer lookup only supports HNO');
  const conditions = [];
  const params = [];
  let suggestOrder = null; // set for the HNO type-ahead (hno_like) only
  if (type) { params.push(type); conditions.push(`c.type = $${params.length}`); }
  if (status) { params.push(status); conditions.push(`c.status = $${params.length}`); }
  if (qaade_id) { params.push(qaade_id); conditions.push(`c.qaade_id = $${params.length}`); }
  if (hno) {
    // Every drum has exactly one HNO — this is an exact lookup, never a
    // fuzzy/contains/startsWith search. Commas/spaces are ignored on both
    // sides only so a legacy row still stored as "7,739" (pending cleanup)
    // is found by typing the plain number "7739".
    params.push(hno.replace(/[,\s]/g, ''));
    conditions.push(`regexp_replace(c.hno, '[,\\s]', '', 'g') = $${params.length}`);
  } else if (hno_like) {
    // Type-ahead for the POS HNO box: a PARTIAL HNO typed so far (digits, prefix or any part). It only ever
    // matches the HNO itself - never names - and the operator still has to pick one; selecting it runs the
    // normal exact lookup. Wildcards in the input are stripped so it cannot widen the match.
    // Number-based only: just the DIGITS typed are used (letters, '-', wildcards, commas and spaces are ignored), and
    // only HNOs that are PURELY a number (e.g. 1520, "7,739") are suggested - text HNOs such as "HNO-C-00004" or
    // "Total Persons" never appear.
    const typed = String(hno_like).replace(/\D/g, '');
    if (!typed) {
      conditions.push('FALSE'); // no digits typed -> no suggestions
    } else {
      params.push(`%${typed}%`);
      conditions.push(`regexp_replace(c.hno, '[,\\s]', '', 'g') ILIKE $${params.length}`);
      conditions.push(`regexp_replace(c.hno, '[,\\s]', '', 'g') ~ '^[0-9]+$'`); // pure-number HNOs only (drum/bulk-water customers)
      // Best match first: the exact number, then HNOs that START with what was typed, then the rest; shorter
      // (closer) numbers before longer ones, then numeric order. So typing 1152 lists 1152, 11520... before 11152.
      params.push(typed);
      const t = `$${params.length}`;
      const norm = `regexp_replace(c.hno, '[,\\s]', '', 'g')`;
      suggestOrder = `(${norm} = ${t}) DESC, (${norm} LIKE ${t} || '%') DESC, length(${norm}), ${norm}`;
    }
  } else if (search) {
    params.push(`%${search}%`);
    // The light pick-list (?lookup=1) is also searched by HNO and phone, as a person looks a customer up by any of them.
    conditions.push((req.query.lookup || req.query.offset !== undefined) && !access.hnoOnly
      ? `(c.name ILIKE $${params.length} OR c.code ILIKE $${params.length} OR c.hno ILIKE $${params.length} OR c.phone ILIKE $${params.length})`
      : `(c.name ILIKE $${params.length} OR c.code ILIKE $${params.length})`);
  }
  // ?lookup=1&business_line=ice|bottled_water|bulk_water: only the customers of that business (plus the ones not classified yet; a
  // customer that buys 'both' Ice and Bottled Water is also offered on those two, never as a Bulk Water customer).
  if (req.query.lookup && req.query.business_line && !access.hnoOnly) {
    const line = String(req.query.business_line);
    if (!['ice', 'bottled_water', 'bulk_water'].includes(line)) throw new ApiError(400, 'business_line must be ice, bottled_water or bulk_water');
    params.push(line);
    conditions.push(line === 'bulk_water'
      ? `(c.business_line IS NULL OR c.business_line = $${params.length})`
      : `(c.business_line IS NULL OR c.business_line IN ('both', $${params.length}))`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  // ?limit=N&offset=M (the Customers screen): one page of the list plus the total, searched by name, code, HNO and phone.
  let pageOffset = null;
  if (req.query.offset !== undefined && !access.hnoOnly) {
    pageOffset = Number(req.query.offset);
    if (!Number.isInteger(pageOffset) || pageOffset < 0) throw new ApiError(400, 'offset must be a whole number from 0');
  }
  // Optional row cap (an integer 1-50, so it is safe to inline); the POS suggestion list uses 8.
  const requestedLimit = Math.min(Math.max(parseInt(limit, 10) || 0, 0), access.maxResults);
  const rowLimit = access.hnoOnly ? (requestedLimit || access.maxResults) : requestedLimit;
  const finalLimit = rowLimit || (pageOffset !== null ? 25 : 0); // a page without a limit is 25 rows
  const customerColumns = access.hnoOnly
    ? 'c.id, c.hno, c.name, c.type, c.phone, c.guarantor_name, c.guarantor_phone, c.status'
    : 'c.*';
  // ?lookup=1: a light list for pick-lists (id, HNO, name, type, phone). It skips the price, balance and last-delivery
  // sub-queries, which cost seconds over ~14,000 customers and are not needed to choose a customer in a drop-down.
  if (req.query.lookup && !access.hnoOnly) {
    const { rows: light } = await pool.query(
      `SELECT c.id, c.hno, c.name, c.type, c.phone, c.status, c.qaade_id FROM customers c ${where} ORDER BY c.name${rowLimit ? ` LIMIT ${rowLimit}` : ''}`,
      params
    );
    return res.json({ data: light, error: null });
  }
  // Real price/liter for Bulk Water, resolved by the customer's own price
  // tier — the same lookup tanks.routes.js uses, since the POS no longer
  // sources price from a tank record at all.
  const { rows } = await pool.query(
    `SELECT ${customerColumns}, q.name AS qaade_name, q.qaade_code,
            COALESCE(
              (SELECT pl.unit_price FROM price_lists pl
               JOIN products p ON p.id = pl.product_id JOIN categories cat ON cat.id = p.category_id
               WHERE cat.name = 'Bulk Water' AND pl.customer_type = c.type
                 AND pl.effective_from <= CURRENT_DATE AND (pl.effective_to IS NULL OR pl.effective_to >= CURRENT_DATE)
               ORDER BY pl.effective_from DESC LIMIT 1),
              (SELECT p.unit_price FROM products p JOIN categories cat ON cat.id = p.category_id
               WHERE cat.name = 'Bulk Water' LIMIT 1)
            ) AS bulk_water_price_per_liter,
            COALESCE(
              (SELECT SUM(so.total_amount - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0))
               FROM sales_orders so WHERE so.customer_id = c.id AND NOT (so.is_opening AND so.status = 'pending') AND so.status NOT IN ('cancelled','reversed')),
              0
            ) AS outstanding_balance,
            (SELECT MAX(so.order_date) FROM sales_orders so
             JOIN sales_order_items soi ON soi.sales_order_id = so.id
             JOIN products p ON p.id = soi.product_id JOIN categories cat ON cat.id = p.category_id
             WHERE so.customer_id = c.id AND cat.name = 'Bulk Water' AND so.status = 'delivered'
            ) AS last_delivery_date
     FROM customers c LEFT JOIN qaades q ON q.id = c.qaade_id
     ${where} ORDER BY ${suggestOrder || (hno_like ? 'c.hno' : 'c.name')}${pageOffset !== null ? ', c.id' : ''}${finalLimit ? ` LIMIT ${finalLimit}` : ''}${pageOffset ? ` OFFSET ${pageOffset}` : ''}`,
    params
  );
  if (pageOffset !== null) {
    const { rows: counted } = await pool.query(`SELECT count(*)::int AS total FROM customers c ${where}`, params);
    return res.json({ data: rows, total: counted[0].total, error: null });
  }
  res.json({ data: rows, error: null });
}));

router.get('/:id', requireRole(...PERM.SALES_FIN), asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*, q.name AS qaade_name, q.qaade_code FROM customers c LEFT JOIN qaades q ON q.id = c.qaade_id WHERE c.id = $1`,
    [req.params.id]
  );
  if (!rows[0]) throw new ApiError(404, 'Customer not found');
  res.json({ data: rows[0], error: null });
}));

// HNO is issued once, automatically, at registration — mirroring the
// predecessor system's permanent customer account number.
router.post('/', requireRole('Admin', 'Sales Manager'), validate(schemas.customerCreate), asyncHandler(async (req, res) => {
  const { code, name, type, phone, email, address, city, credit_limit, payment_terms_days, sales_rep_id, qaade_id, business_line } = req.body;

  const result = await withTransaction(async (client) => {
    const hno = await nextHno(client, 'customer');
    const { rows } = await client.query(
      `INSERT INTO customers (code, hno, name, type, phone, email, address, city, credit_limit, payment_terms_days, sales_rep_id, qaade_id, business_line)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [code, hno, name, type, phone || null, email || null, address || null, city || null, credit_limit || 0, payment_terms_days || 0, sales_rep_id || null, qaade_id || null, business_line || null]
    );
    await logAudit(client, { userId: req.user.id, action: 'CREATE', entityType: 'customer', entityId: rows[0].id, newValue: rows[0] });
    return rows[0];
  });

  res.status(201).json({ data: result, error: null });
}));

router.put('/:id', requireRole('Admin', 'Sales Manager'), validate(schemas.customerUpdate), asyncHandler(async (req, res) => {
  const fields = ['name', 'type', 'phone', 'email', 'address', 'city', 'credit_limit', 'payment_terms_days', 'sales_rep_id', 'qaade_id', 'business_line', 'status', 'is_active'];
  const updates = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { params.push(req.body[f]); updates.push(`${f} = $${params.length}`); }
  }
  params.push(req.params.id);

  const result = await withTransaction(async (client) => {
    const { rows: before } = await client.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
    if (!before[0]) throw new ApiError(404, 'Customer not found');
    const { rows } = await client.query(`UPDATE customers SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`, params);
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'customer', entityId: rows[0].id, oldValue: before[0], newValue: rows[0] });
    return rows[0];
  });

  res.json({ data: result, error: null });
}));

// Customer account statement: every invoice (debit) and payment (credit) in date order
// with a running balance — the standard bulk-water customer ledger / open-balance view.
router.get('/:id/statement', requireRole(...CUSTOMER_LEDGER_ROLES), asyncHandler(async (req, res) => {
  const { rows: customerRows } = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
  if (!customerRows[0]) throw new ApiError(404, 'Customer not found');

  const { rows: entries } = await pool.query(
    `SELECT entry_date, entry_type, reference, amount, sales_order_id, payment_id FROM (
       SELECT so.order_date AS entry_date, 'invoice' AS entry_type, COALESCE(so.invoice_hno, so.order_number) AS reference, so.total_amount AS amount, so.created_at AS sort_key, so.id AS sales_order_id, NULL::int AS payment_id
       FROM sales_orders so WHERE so.customer_id = $1 AND NOT (so.is_opening AND so.status = 'pending') AND so.status NOT IN ('cancelled','reversed')
       UNION ALL
       SELECT p.payment_date AS entry_date, 'payment' AS entry_type, COALESCE(p.transaction_hno, so.order_number) AS reference, -p.amount AS amount, (p.payment_date::timestamp AT TIME ZONE 'UTC') AS sort_key, so.id AS sales_order_id, p.id AS payment_id
       FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id WHERE so.customer_id = $1 AND p.voided_at IS NULL
     ) ledger
     ORDER BY entry_date, sort_key`,
    [req.params.id]
  );

  let balance = 0;
  const statement = entries.map((e) => {
    balance += Number(e.amount);
    return { ...e, running_balance: balance };
  });

  res.json({ data: { customer: customerRows[0], statement, closing_balance: balance }, error: null });
}));

// Broader activity timeline (not just financial): orders, dispatches/deliveries, and
// payments in one feed — "customer activity history" from the legacy system.
router.get('/:id/activity', requireRole(...CUSTOMER_LEDGER_ROLES), asyncHandler(async (req, res) => {
  const { rows: customerRows } = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
  if (!customerRows[0]) throw new ApiError(404, 'Customer not found');

  const { rows: activity } = await pool.query(
    `SELECT event_date, event_type, reference, details FROM (
       SELECT so.created_at AS event_date, 'order_created' AS event_type, COALESCE(so.invoice_hno, so.order_number) AS reference,
              ('Status: ' || so.status || ' · Total: $' || so.total_amount || ' · ' || so.sale_type) AS details
       FROM sales_orders so WHERE so.customer_id = $1
       UNION ALL
       SELECT COALESCE(d.confirmed_at, d.dispatch_time) AS event_date, 'delivery' AS event_type, so.order_number AS reference,
              ('Status: ' || d.status || COALESCE(' · ' || d.quantity_delivered || ' delivered', '')) AS details
       FROM deliveries d JOIN sales_orders so ON so.id = d.sales_order_id WHERE so.customer_id = $1
       UNION ALL
       SELECT (p.payment_date::timestamp AT TIME ZONE 'UTC') AS event_date, 'payment' AS event_type, COALESCE(p.transaction_hno, so.order_number) AS reference,
              ('$' || p.amount || ' via ' || p.method || CASE WHEN p.voided_at IS NOT NULL THEN ' (REVERSED)' ELSE '' END) AS details
       FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id WHERE so.customer_id = $1
     ) feed
     ORDER BY event_date DESC NULLS LAST
     LIMIT 200`,
    [req.params.id]
  );

  res.json({ data: { customer: customerRows[0], activity }, error: null });
}));

module.exports = router;
