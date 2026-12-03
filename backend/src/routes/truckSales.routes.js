const { Router } = require('express');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const { CREW_ROLES, findCrewTruck, crewMaxDiscountPct } = require('../utils/crewTruck');

// Truck Sales: what the crew of a truck (the Driver and the Sales Rep) needs on the road. The sale itself is POST /retail/sales and the
// collection is POST /billing/payments (both guarded for the crew: own truck, list price, own customers); this router adds what they need
// around them: which truck and cartons they have, finding or registering the customer, who owes, and today's totals.
const router = Router();
const ROLES = [...CREW_ROLES, 'Admin'];
const num = (v) => Number(v || 0);
const BALANCE = `so.total_amount - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.sales_order_id = so.id AND p.voided_at IS NULL), 0)`;

// A user finds only HIS customers: the ones registered by him or given to him (customers.sales_rep_id), and the ones he has sold to.
// $3 is the user id.
const MINE = `(c.sales_rep_id = $3 OR EXISTS (SELECT 1 FROM sales_orders mo WHERE mo.customer_id = c.id AND mo.sales_rep_id = $3 AND mo.status NOT IN ('cancelled', 'reversed')))`;

async function myTruck(req) {
  return findCrewTruck(req.user.id);
}
async function mustHaveTruck(req) {
  const truck = await myTruck(req);
  if (!truck) throw new ApiError(403, 'No truck is assigned to you. Ask the Route Supervisor to assign you to a truck.');
  return truck;
}

// ------------------------------------------------------------------ my truck and the cartons on it
router.get('/my-truck', requireRole(...ROLES), asyncHandler(async (req, res) => {
  const truck = await myTruck(req);
  if (!truck) return res.json({ data: { truck: null, stock: [] }, error: null });
  const stock = truck.cargo_warehouse_id ? (await pool.query(
    `SELECT p.id AS product_id, p.sku, p.name, p.unit, p.unit_price::float AS unit_price, sl.quantity::float AS quantity
     FROM stock_levels sl JOIN products p ON p.id = sl.product_id JOIN categories pc ON pc.id = p.category_id AND pc.name = 'Bottled Water' WHERE sl.warehouse_id = $1 AND sl.quantity > 0 ORDER BY p.name`, [truck.cargo_warehouse_id])).rows : [];
  res.json({ data: { truck: { id: truck.id, plate_number: truck.plate_number, cargo_warehouse_id: truck.cargo_warehouse_id, driver_name: truck.driver_name, salesman_name: truck.salesman_name }, stock, max_discount_pct: crewMaxDiscountPct() }, error: null });
}));

// ------------------------------------------------------------------ the customer: find one, or register a new one on the spot
router.get('/customers', requireRole(...ROLES), asyncHandler(async (req, res) => {
  await mustHaveTruck(req);
  const q = String(req.query.q || '').trim();
  const compact = q.replace(/[,\s]/g, '');
  if (q.length < 2 || compact.length < 2) return res.json({ data: [], error: null });
  // a phone number is found whatever way it was typed (+252 90 ..., 090-..., spaces): it is compared as digits only (3 or more)
  const digits = q.replace(/\D/g, '');
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.hno, c.code, c.phone, c.credit_limit::float AS credit_limit
     FROM customers c
     WHERE c.status = 'active' AND (c.business_line IS NULL OR c.business_line IN ('bottled_water', 'both'))
       AND ${MINE}
       AND (c.name ILIKE $1 OR COALESCE(c.phone, '') ILIKE $1 OR regexp_replace(COALESCE(c.hno, ''), '[,\\s]', '', 'g') ILIKE $2
            OR (length($4) >= 3 AND regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g') LIKE '%' || $4 || '%'))
     ORDER BY c.name LIMIT 20`, [`%${q}%`, `%${compact}%`, req.user.id, digits]);
  res.json({ data: rows, error: null });
}));

// A customer registered from the truck is a Bottled Water retail customer with a tiny credit limit: cash only, until the Sales Manager
// sets a real credit limit (0 would mean unlimited).
router.post('/customers', requireRole(...ROLES), asyncHandler(async (req, res) => {
  const truck = await mustHaveTruck(req);
  const name = String((req.body && req.body.name) || '').trim();
  const phone = String((req.body && req.body.phone) || '').trim();
  if (name.length < 2 || name.length > 150) throw new ApiError(400, 'Enter the customer name (2 to 150 characters)');
  if (phone.length > 30) throw new ApiError(400, 'The phone number is too long');
  const customer = await withTransaction(async (client) => {
    if (phone) {
      const dupe = (await client.query(`SELECT id, name, COALESCE(hno, code) AS hno, sales_rep_id FROM customers WHERE phone = $1 AND status = 'active' LIMIT 1`, [phone])).rows[0];
      if (dupe && dupe.sales_rep_id === req.user.id) throw new ApiError(409, `This phone number already belongs to ${dupe.name} (${dupe.hno}): search for the customer instead`);
      // another person's customer is not shown to this user: no name, only the number of the record
      if (dupe) throw new ApiError(409, `This phone number is already registered (${dupe.hno}) under another seller: ask the Sales Manager to give the customer to you`);
    }
    // Ice and Bottled Water customers have NO HNO (the HNO is for the other business lines); they are known by a CUST- code
    const ins = await client.query(
      `INSERT INTO customers (code, name, type, phone, credit_limit, business_line, sales_rep_id)
       VALUES ($1, $2, 'retail', $3, 0.01, 'bottled_water', $4) RETURNING id`,
      [`TMP-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.slice(0, 20), name, phone || null, req.user.id]);
    const { rows } = await client.query(
      `UPDATE customers SET code = $1 WHERE id = $2 RETURNING id, name, hno, code, phone, credit_limit::float AS credit_limit`,
      [`CUST-${String(ins.rows[0].id).padStart(4, '0')}`, ins.rows[0].id]);
    await logAudit(client, { userId: req.user.id, action: 'CREATE', entityType: 'customer', entityId: rows[0].id, newValue: { ...rows[0], registered_from_truck: truck.plate_number } });
    return rows[0];
  });
  res.status(201).json({ data: customer, error: null });
}));

// ------------------------------------------------------------------ who owes for cartons sold from this truck
router.get('/debtors', requireRole(...ROLES), asyncHandler(async (req, res) => {
  const truck = await mustHaveTruck(req);
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.hno, c.code, c.phone, SUM(${BALANCE})::float AS owed, MAX(so.order_date) AS last_sale
     FROM sales_orders so JOIN customers c ON c.id = so.customer_id
     WHERE (so.truck_id = $1 OR (so.is_opening AND c.sales_rep_id = $2)) AND so.status NOT IN ('pending', 'cancelled', 'reversed')
     GROUP BY c.id, c.name, c.hno, c.code, c.phone HAVING SUM(${BALANCE}) > 0.005 ORDER BY c.name`, [truck.id, req.user.id]);
  res.json({ data: rows, error: null });
}));

// ------------------------------------------------------------------ today's totals of the truck: the cash to hand over
router.get('/today', requireRole(...ROLES), asyncHandler(async (req, res) => {
  const truck = await mustHaveTruck(req);
  const sales = (await pool.query(
    `SELECT COUNT(*)::int AS invoices,
            COALESCE(SUM(so.total_amount) FILTER (WHERE so.sale_type = 'cash'), 0)::float AS cash_sales,
            COALESCE(SUM(so.total_amount) FILTER (WHERE so.sale_type = 'credit'), 0)::float AS credit_sales
     FROM sales_orders so WHERE so.truck_id = $1 AND so.order_date = CURRENT_DATE AND so.status NOT IN ('pending', 'cancelled', 'reversed')`, [truck.id])).rows[0];
  const collected = (await pool.query(
    `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.method = 'cash'), 0)::float AS cash, COALESCE(SUM(p.amount), 0)::float AS total
     FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id
     WHERE so.truck_id = $1 AND p.payment_date = CURRENT_DATE AND p.voided_at IS NULL AND so.sale_type = 'credit'`, [truck.id])).rows[0];
  res.json({ data: {
    plate_number: truck.plate_number, invoices: sales.invoices, cash_sales: num(sales.cash_sales), credit_sales: num(sales.credit_sales),
    collected: num(collected.total), collected_cash: num(collected.cash), to_hand_over: num(sales.cash_sales) + num(collected.cash)
  }, error: null });
}));

// What happened to the money this user collected: waiting for the Sales Manager, waiting for the Cashier, approved, or rejected (with the reason)
router.get('/my-collections', requireRole(...ROLES), asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.id, p.transaction_hno AS receipt_number, p.amount::float AS amount, p.method, p.reference_number AS book_number, p.payment_date, p.approval_status, p.reject_reason, c.name AS customer_name, (so.sale_type = 'cash' AND NOT so.is_opening) AS is_sale
     FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id JOIN customers c ON c.id = so.customer_id
     WHERE p.recorded_by = $1 AND p.payment_date >= CURRENT_DATE - 30 ORDER BY p.id DESC LIMIT 100`, [req.user.id]);
  res.json({ data: rows, error: null });
}));

module.exports = router;
