// Retail Sales & Billing — a POS-style invoice workflow for Bottled Water and
// Ice, deliberately separate from Route Operations (tanker dispatch, truck
// loads, reconciliation), which stays exactly as-is for Bulk Water.
//
// This module still reuses the exact same sales_orders/sales_order_items/
// payments tables and the exact same order-creation logic (createSalesOrderFromItems,
// postCreditApprovalRevenue) that Sales already uses for Bulk Water — a retail
// sale IS a sales_order, an invoice IS that order's invoice_hno, a receipt IS
// the same thing under a different name. The one real difference: a retail
// sale has no dispatch stage at all. It settles at the counter, so stock
// leaves the warehouse and (for credit) Accounts Receivable is debited in the
// very same request that rings up the sale — never staged as "pending" the
// way a bulk-water credit order is until someone explicitly approves it.
const { Router } = require('express');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { PERM } = require('../middleware/permissions');
const { postStockMovement } = require('../utils/stockLedger');
const { logAudit } = require('../services/auditService');
const { streamInvoicePdf } = require('../utils/invoicePdf');
const { createSalesOrderFromItems, postCreditApprovalRevenue, getOrderWithItems } = require('./sales.routes');
const { buildRetailCustomerSearch } = require('../services/retailCustomerSearch');

const router = Router();

const RECORD_SALE_ROLES = ['Admin', 'Sales Manager', 'Cashier'];
const { CREW_ROLES, isCrew, requireCrewTruck, crewMaxDiscountPct } = require('../utils/crewTruck');

// The only two departments this module ever touches — Bulk Water never
// appears here. Adding a future retail department is a one-line addition.
const RETAIL_DEPARTMENTS = [
  { key: 'bottled_water', label: 'Bottled Water', categories: ['Bottled Water'] },
  { key: 'ice', label: 'Ice', categories: ['Ice Products'] }
];
const ALL_RETAIL_CATEGORIES = RETAIL_DEPARTMENTS.flatMap((d) => d.categories);
function findDepartment(key) { return RETAIL_DEPARTMENTS.find((d) => d.key === key); }

const BALANCE_SQL = `so.total_amount - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0)`;

// A retail order is defined as one whose lines are ALL in Bottled Water/Ice
// (enforced at creation below) — so, unlike Billing & Collections' general
// department math, no per-order fraction weighting is ever needed here: an
// order is either wholly retail or it isn't.
function retailOrderExistsSql(alias, paramIdx) {
  return `EXISTS (SELECT 1 FROM sales_order_items soi JOIN products p ON p.id = soi.product_id
            JOIN categories cat ON cat.id = p.category_id
            WHERE soi.sales_order_id = ${alias}.id AND cat.name = ANY($${paramIdx}))`;
}

router.get('/departments', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  res.json({ data: RETAIL_DEPARTMENTS.map((d) => ({ key: d.key, label: d.label })), error: null });
}));

router.get('/products', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const dept = findDepartment(req.query.department);
  if (!dept) throw new ApiError(400, 'department must be bottled_water or ice');
  // With ?warehouse_id=N only the products that have stock in that warehouse are listed, with the quantity on hand, so a sale
  // can only be started from stock that exists (the sale itself still re-checks the stock inside its transaction).
  if (req.query.warehouse_id !== undefined && req.query.warehouse_id !== '') {
    const warehouseId = Number(req.query.warehouse_id);
    if (!Number.isInteger(warehouseId) || warehouseId <= 0) throw new ApiError(400, 'warehouse_id must be a positive whole number');
    const { rows: inStock } = await pool.query(
      `SELECT p.id, p.name, p.sku, p.unit, sl.quantity AS stock FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN stock_levels sl ON sl.product_id = p.id AND sl.warehouse_id = $2 AND sl.quantity > 0
       WHERE c.name = ANY($1) AND p.is_active = true
       ORDER BY p.name`,
      [dept.categories, warehouseId]
    );
    return res.json({ data: inStock, error: null });
  }
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.sku, p.unit FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE c.name = ANY($1) AND p.is_active = true
     ORDER BY p.name`,
    [dept.categories]
  );
  res.json({ data: rows, error: null });
}));

router.get('/warehouses', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const dept = findDepartment(req.query.department);
  if (!dept) throw new ApiError(400, 'department must be bottled_water or ice');
  const { rows } = await pool.query(
    `SELECT DISTINCT w.id, w.code, w.name
     FROM warehouses w
     JOIN stock_levels sl ON sl.warehouse_id = w.id AND sl.quantity > 0
     JOIN products p ON p.id = sl.product_id AND p.is_active = true
     JOIN categories c ON c.id = p.category_id
     WHERE w.is_active = true AND c.name = ANY($1)
     ORDER BY w.name`,
    [dept.categories]
  );
  res.json({ data: rows, error: null });
}));

// Customer picker for the retail POS. Keep this bounded: customer tables can
// contain tens of thousands of records, and Cashier should only receive the
// minimal identity fields needed to create a retail invoice.
router.get('/customers/search', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const search = buildRetailCustomerSearch(req.query.q);
  if (!search) return res.json({ data: [], error: null });
  // ?department=ice|bottled_water: only the customers of that business (plus the ones not classified yet, who are offered in both,
  // and the ones that buy both). Ice customers are never offered on the Bottled Water screen and the other way round.
  let deptKey = null;
  if (req.query.department !== undefined && req.query.department !== '') {
    const dept = findDepartment(req.query.department);
    if (!dept) throw new ApiError(400, 'department must be bottled_water or ice');
    deptKey = dept.key;
  }
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.hno, c.phone, c.business_line
     FROM customers c
     WHERE c.status = 'active'
       AND ($4::text IS NULL OR c.business_line IS NULL OR c.business_line IN ('both', $4::text))
       AND (c.name ILIKE $1 OR COALESCE(c.phone, '') ILIKE $1
            OR regexp_replace(COALESCE(c.hno, ''), '[,\\s]', '', 'g') ILIKE $2)
     ORDER BY CASE
       WHEN regexp_replace(COALESCE(c.hno, ''), '[,\\s]', '', 'g') = $3 THEN 0
       WHEN c.name ILIKE $1 THEN 1 ELSE 2 END, c.name
     LIMIT 20`,
    [search.likeQuery, search.compactLikeQuery, search.compactQuery, deptKey]
  );
  res.json({ data: rows, error: null });
}));

// ---------------------------------------------------------------------
// 1/2/3. Sales Screen — cash settles and posts immediately; credit posts
// Accounts Receivable immediately too (no separate approval/dispatch stage —
// that's the one deliberate behavioral difference from the general Sales
// module's credit-order draft flow, since a retail sale is meant to be final
// the moment it's rung up, like any POS).
// ---------------------------------------------------------------------
router.post('/sales', requireRole(...RECORD_SALE_ROLES, ...CREW_ROLES), asyncHandler(async (req, res) => {
  const { customer_id, department, warehouse_id, discount, tax, payment_type, cash_payment_method, notes } = req.body;
  let { items } = req.body;
  if (!customer_id) throw new ApiError(400, 'customer_id is required');
  if (!warehouse_id) throw new ApiError(400, 'warehouse_id is required');
  if (!Array.isArray(items) || !items.length) throw new ApiError(400, 'At least one item is required');
  if (!['cash', 'credit'].includes(payment_type)) throw new ApiError(400, 'payment_type must be cash or credit');
  const dept = findDepartment(department);
  if (!dept) throw new ApiError(400, 'department must be bottled_water or ice');

  // The crew of a truck (the Driver and the Sales Rep) sell only the cartons on their own truck, at the list price, without discount or tax.
  const crewTruck = isCrew(req.user) ? await requireCrewTruck(req.user) : null;
  let crewDiscount = 0; // the discount of a sale from a truck: already inside the lines, so the order itself carries none
  if (crewTruck) {
    if (dept.key !== 'bottled_water') throw new ApiError(400, 'Only bottled water cartons are sold from a truck');
    if (!crewTruck.cargo_warehouse_id || Number(warehouse_id) !== Number(crewTruck.cargo_warehouse_id)) {
      throw new ApiError(403, 'You can only sell the cartons on your own truck');
    }
    if (Number(tax || 0) !== 0) throw new ApiError(400, 'A sale from a truck has no tax');
    if (!Number.isFinite(Number(discount || 0)) || Number(discount || 0) < 0) throw new ApiError(400, 'The discount cannot be negative');
    const { rows: prices } = await pool.query('SELECT id, name, unit_price FROM products WHERE id = ANY($1::int[])', [items.map((it) => Number(it.product_id)).filter(Number.isInteger)]);
    items = items.map((it) => {
      const p = prices.find((x) => x.id === Number(it.product_id));
      if (!p) throw new ApiError(400, 'Unknown product');
      if (!(Number(p.unit_price) > 0)) throw new ApiError(400, `${p.name} has no list price: ask the Sales Manager to set it`);
      return { product_id: p.id, quantity: it.quantity, unit_price: Number(p.unit_price) }; // the price comes from the list, never from the phone
    });
    // A discount on the whole sale, up to a limit. It is spread over the lines (each line keeps its own discount), so the invoice, the reports and the ledger agree.
    const asked = Math.round(Number(discount || 0) * 100) / 100;
    if (asked > 0) {
      const lineTotals = items.map((it) => Number(it.quantity) * it.unit_price);
      const saleTotal = lineTotals.reduce((n, v) => n + v, 0);
      const maxPct = crewMaxDiscountPct();
      if (asked > saleTotal * maxPct / 100 + 1e-9) throw new ApiError(400, `A discount of more than ${maxPct}% of the sale ($${(saleTotal * maxPct / 100).toFixed(2)}) is not allowed from a truck`);
      let left = asked;
      items = items.map((it, i) => {
        const part = i === items.length - 1 ? left : Math.min(left, Math.round((asked * lineTotals[i] / saleTotal) * 100) / 100);
        left = Math.round((left - part) * 100) / 100;
        return { ...it, discount: part };
      });
      crewDiscount = asked;
    }
  }

  const result = await withTransaction(async (client) => {
    const productIds = [...new Set(items.map((it) => Number(it.product_id)))];
    const { rows: matching } = await client.query(
      `SELECT p.id FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ANY($1) AND c.name = ANY($2)`,
      [productIds, dept.categories]
    );
    if (matching.length !== productIds.length) {
      throw new ApiError(400, `Every item on a ${dept.label} sale must be a ${dept.label} product.`);
    }

    // A customer registered for the other business cannot be sold to here (set it to Both if they buy both).
    const { rows: custRows } = await client.query('SELECT name, business_line FROM customers WHERE id = $1', [customer_id]);
    const line = custRows[0] && custRows[0].business_line;
    if (line && line !== 'both' && line !== dept.key) {
      const own = RETAIL_DEPARTMENTS.find((d) => d.key === line);
      const ownLabel = own ? own.label : line === 'bulk_water' ? 'Bulk Water (tank / drum)' : line;
      throw new ApiError(400, `${custRows[0].name} is registered as a ${ownLabel} customer, so this ${dept.label} sale is refused. If the customer also buys ${dept.label}, ask the Sales Manager to change the business line.`);
    }

    const order = await createSalesOrderFromItems(client, {
      customerId: customer_id, deliveryDate: null, items, discount: crewTruck ? 0 : discount, tax, deliveryFee: 0, notes: crewDiscount > 0 ? `${notes ? notes + ' · ' : ''}Truck discount $${crewDiscount.toFixed(2)}` : notes,
      saleType: payment_type, cashPaymentMethod: cash_payment_method || 'cash', deferApproval: !!crewTruck,
      costCenterIdInput: null, projectId: null,
      actorId: req.user.id, actorRole: req.user.role
    });

    // Retail has no dispatch stage — the sale is final the instant it's rung
    // up, for both cash and credit.
    const { rows: approvedRows } = await client.query(
      `UPDATE sales_orders SET status = 'approved',
              truck_id = COALESCE($2::int, (SELECT t.id FROM trucks t WHERE t.cargo_warehouse_id = $3::int LIMIT 1)) WHERE id = $1 RETURNING *`,
      [order.id, crewTruck ? crewTruck.id : null, warehouse_id]
    );
    let finalOrder = approvedRows[0];

    if (finalOrder.sale_type === 'credit') {
      await postCreditApprovalRevenue(client, finalOrder, req.user.id);
    }

    for (const it of items) {
      await postStockMovement(client, {
        productId: it.product_id, warehouseId: warehouse_id, movementType: 'OUT', quantity: it.quantity,
        referenceType: 'sales', referenceId: order.id, performedBy: req.user.id,
        notes: `${dept.label} sale ${finalOrder.invoice_hno || finalOrder.order_number}`
      });
    }

    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'sales_order', entityId: order.id, newValue: finalOrder });
    return finalOrder;
  });

  res.status(201).json({ data: result, error: null });
}));

// ---------------------------------------------------------------------
// 6. Sales List
// ---------------------------------------------------------------------
router.get('/sales', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const { department, status, search, date_from, date_to } = req.query;
  const params = [ALL_RETAIL_CATEGORIES];
  const conditions = [retailOrderExistsSql('so', 1)];

  if (department && department !== 'all') {
    const dept = findDepartment(department);
    if (!dept) throw new ApiError(400, 'department must be bottled_water, ice, or all');
    params.push(dept.categories); conditions.push(retailOrderExistsSql('so', params.length));
  }
  if (status) { params.push(status); conditions.push(`so.status = $${params.length}`); }
  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(c.name ILIKE $${params.length} OR so.invoice_hno ILIKE $${params.length} OR so.order_number ILIKE $${params.length})`);
  }
  if (date_from) { params.push(date_from); conditions.push(`so.order_date >= $${params.length}`); }
  if (date_to) { params.push(date_to); conditions.push(`so.order_date <= $${params.length}`); }

  const { rows } = await pool.query(
    `SELECT so.id, so.invoice_hno, so.order_number, so.order_date, so.sale_type, so.status, so.payment_status,
            so.total_amount, c.id AS customer_id, c.name AS customer_name,
            COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0) AS amount_paid,
            ${BALANCE_SQL} AS balance,
            (SELECT STRING_AGG(DISTINCT cat.name, ', ' ORDER BY cat.name) FROM sales_order_items soi
             JOIN products p ON p.id = soi.product_id JOIN categories cat ON cat.id = p.category_id
             WHERE soi.sales_order_id = so.id) AS department,
            (SELECT STRING_AGG(p2.name, ', ') FROM sales_order_items soi2 JOIN products p2 ON p2.id = soi2.product_id
             WHERE soi2.sales_order_id = so.id) AS products
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY so.created_at DESC LIMIT 500`,
    params
  );
  res.json({ data: rows, error: null });
}));

router.get('/sales/:id/invoice', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const order = await getOrderWithItems(req.params.id);
  if (!order) throw new ApiError(404, 'Retail invoice not found');
  const { rows } = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM sales_orders so WHERE so.id = $2 AND ${retailOrderExistsSql('so', 1)}
     ) AS is_retail`,
    [ALL_RETAIL_CATEGORIES, req.params.id]
  );
  if (!rows[0].is_retail) throw new ApiError(404, 'Retail invoice not found');
  streamInvoicePdf(res, order);
}));

// ---------------------------------------------------------------------
// 5. Customer Statement extras — the retail-specific slice (purchase
// history + last purchase) that the existing, department-agnostic
// GET /customers/:id/statement doesn't carry. Full invoice/payment ledger
// still comes from that existing endpoint — never duplicated here.
// ---------------------------------------------------------------------
router.get('/customers/:id/profile', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const departmentKey = req.query.department;
  const reqDept = departmentKey && departmentKey !== 'all' ? findDepartment(departmentKey) : null;
  if (departmentKey && departmentKey !== 'all' && !reqDept)
    throw new ApiError(400, 'department must be bottled_water, ice, or all');
  const params = [reqDept ? reqDept.categories : ALL_RETAIL_CATEGORIES];
  const deptCondition = retailOrderExistsSql('so', 1);

  const { rows: custRows } = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
  if (!custRows[0]) throw new ApiError(404, 'Customer not found');

  const [balanceRows, purchaseRows, paymentRows] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(${BALANCE_SQL}), 0) AS balance FROM sales_orders so
       WHERE so.customer_id = $${params.length + 1} AND so.status NOT IN ('cancelled','reversed') AND ${deptCondition}`,
      [...params, req.params.id]
    ),
    pool.query(
      `SELECT so.id, so.invoice_hno, so.order_date, so.sale_type, so.total_amount, so.payment_status,
              (SELECT STRING_AGG(p.name, ', ') FROM sales_order_items soi JOIN products p ON p.id = soi.product_id WHERE soi.sales_order_id = so.id) AS products
       FROM sales_orders so
       WHERE so.customer_id = $${params.length + 1} AND ${deptCondition}
       ORDER BY so.order_date DESC LIMIT 50`,
      [...params, req.params.id]
    ),
    pool.query(
      `SELECT p.payment_date, p.transaction_hno AS receipt_number, p.amount, p.method, u.full_name AS recorded_by_name
       FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id JOIN users u ON u.id = p.recorded_by
       WHERE so.customer_id = $1 AND p.voided_at IS NULL AND ${retailOrderExistsSql('so', 2)}
       ORDER BY p.payment_date DESC LIMIT 50`,
      [req.params.id, ALL_RETAIL_CATEGORIES]
    )
  ]);

  res.json({
    data: {
      customer: custRows[0],
      outstanding_balance: Number(balanceRows.rows[0].balance),
      purchase_history: purchaseRows.rows,
      payment_history: paymentRows.rows,
      last_purchase_date: purchaseRows.rows[0]?.order_date || null
    },
    error: null
  });
}));

// Cashier-safe customer ledger: retail invoices and their payments only.
// Never use the department-agnostic customer statement for retail users,
// since that would disclose Bulk Water receivables to a Cashier.
router.get('/customers/:id/statement', requireRole(...PERM.RETAIL_OPS), asyncHandler(async (req, res) => {
  const customerId = Number(req.params.id);
  const { rows: customerRows } = await pool.query(
    `SELECT id, hno, name, phone FROM customers WHERE id = $1`, [customerId]
  );
  if (!customerRows[0]) throw new ApiError(404, 'Customer not found');

  const { rows } = await pool.query(
    `SELECT entry_date, entry_type, reference, amount, sales_order_id, payment_id FROM (
       SELECT so.order_date AS entry_date, 'invoice' AS entry_type,
              COALESCE(so.invoice_hno, so.order_number) AS reference, so.total_amount AS amount,
              so.created_at AS sort_key, so.id AS sales_order_id, NULL::int AS payment_id
       FROM sales_orders so
       WHERE so.customer_id = $1 AND so.status NOT IN ('cancelled','reversed')
         AND ${retailOrderExistsSql('so', 2)}
       UNION ALL
       SELECT p.payment_date AS entry_date, 'payment' AS entry_type,
              COALESCE(p.transaction_hno, so.order_number) AS reference, -p.amount AS amount,
              (p.payment_date::timestamp AT TIME ZONE 'UTC') AS sort_key, so.id AS sales_order_id, p.id AS payment_id
       FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id
       WHERE so.customer_id = $1 AND p.voided_at IS NULL AND ${retailOrderExistsSql('so', 2)}
     ) ledger ORDER BY entry_date, sort_key`,
    [customerId, ALL_RETAIL_CATEGORIES]
  );

  let balance = 0;
  const statement = rows.map((entry) => {
    balance += Number(entry.amount);
    return { ...entry, running_balance: balance };
  });
  res.json({ data: { customer: customerRows[0], statement, closing_balance: balance }, error: null });
}));

// ---------------------------------------------------------------------
// 8. Reports
// ---------------------------------------------------------------------
function deptParams(req) {
  const departmentKey = req.query.department;
  const dept = departmentKey && departmentKey !== 'all' ? findDepartment(departmentKey) : null;
  if (departmentKey && departmentKey !== 'all' && !dept)
    throw new ApiError(400, 'department must be bottled_water, ice, or all');
  const params = [dept ? dept.categories : ALL_RETAIL_CATEGORIES];
  return { params, condition: retailOrderExistsSql('so', 1) };
}

router.get('/reports/cash-sales', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT so.id, so.invoice_hno, so.order_date, c.name AS customer_name, so.total_amount
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE so.sale_type = 'cash' AND so.status NOT IN ('cancelled','reversed') AND ${condition}
     ORDER BY so.order_date DESC LIMIT 500`,
    params
  );
  res.json({ data: { rows, total: rows.reduce((s, r) => s + Number(r.total_amount), 0) }, error: null });
}));

router.get('/reports/credit-sales', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT so.id, so.invoice_hno, so.order_date, c.name AS customer_name, so.total_amount,
            COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0) AS amount_paid,
            ${BALANCE_SQL} AS balance, so.payment_status
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE so.sale_type = 'credit' AND so.status NOT IN ('cancelled','reversed') AND ${condition}
     ORDER BY so.order_date DESC LIMIT 500`,
    params
  );
  res.json({ data: { rows, total: rows.reduce((s, r) => s + Number(r.total_amount), 0) }, error: null });
}));

router.get('/reports/outstanding-invoices', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT so.id, so.invoice_hno, so.order_date, c.name AS customer_name, so.total_amount,
            COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0) AS amount_paid,
            ${BALANCE_SQL} AS balance, so.payment_status
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE so.status NOT IN ('cancelled','reversed') AND ${condition} AND ${BALANCE_SQL} > 0.005
     ORDER BY so.order_date ASC LIMIT 500`,
    params
  );
  res.json({ data: { rows, total: rows.reduce((s, r) => s + Number(r.balance), 0) }, error: null });
}));

router.get('/reports/paid-invoices', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT so.id, so.invoice_hno, so.order_date, c.name AS customer_name, so.total_amount, so.sale_type
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE so.payment_status = 'paid' AND so.status NOT IN ('cancelled','reversed') AND ${condition}
     ORDER BY so.order_date DESC LIMIT 500`,
    params
  );
  res.json({ data: { rows, total: rows.reduce((s, r) => s + Number(r.total_amount), 0) }, error: null });
}));

router.get('/reports/daily-sales', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT so.order_date AS day, SUM(so.total_amount) AS total, COUNT(*) AS invoice_count
     FROM sales_orders so
     WHERE so.status NOT IN ('cancelled','reversed') AND so.order_date >= CURRENT_DATE - 29 AND ${condition}
     GROUP BY so.order_date ORDER BY so.order_date`,
    params
  );
  res.json({ data: rows, error: null });
}));

router.get('/reports/monthly-sales', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT date_trunc('month', so.order_date)::date AS month, SUM(so.total_amount) AS total, COUNT(*) AS invoice_count
     FROM sales_orders so
     WHERE so.status NOT IN ('cancelled','reversed') AND so.order_date >= CURRENT_DATE - INTERVAL '11 months' AND ${condition}
     GROUP BY 1 ORDER BY 1`,
    params
  );
  res.json({ data: rows, error: null });
}));

router.get('/reports/top-customers', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const { params, condition } = deptParams(req);
  const { rows } = await pool.query(
    `SELECT c.id, c.name, SUM(so.total_amount) AS total, COUNT(*) AS invoice_count
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE so.status NOT IN ('cancelled','reversed') AND ${condition}
     GROUP BY c.id, c.name ORDER BY total DESC LIMIT 10`,
    params
  );
  res.json({ data: rows, error: null });
}));

router.get('/reports/top-products', requireRole(...PERM.RETAIL_REPORT), asyncHandler(async (req, res) => {
  const dept = findDepartment(req.query.department);
  const categories = dept ? dept.categories : ALL_RETAIL_CATEGORIES;
  const { rows } = await pool.query(
    `SELECT p.id, p.name, SUM(soi.quantity) AS units_sold, SUM(soi.subtotal) AS revenue
     FROM sales_order_items soi
     JOIN products p ON p.id = soi.product_id
     JOIN categories cat ON cat.id = p.category_id
     JOIN sales_orders so ON so.id = soi.sales_order_id
     WHERE cat.name = ANY($1) AND so.status NOT IN ('cancelled','reversed')
     GROUP BY p.id, p.name ORDER BY revenue DESC LIMIT 10`,
    [categories]
  );
  res.json({ data: rows, error: null });
}));

module.exports = router;
