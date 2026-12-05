// Blow moulding: the station before the filling line. Each worker's daily log turns preforms into empty bottles
// (preforms OUT of the raw-material store, good empty bottles IN to the empty-bottle store) and records the bottles
// damaged. Up to the free allowance per worker per day is normal damage; each piece above it is chargeable to the worker
// at the preform's unit cost, and a Production Manager approves or waives the charge. Approved charges are listed per
// worker per month for salaries (there is no payroll module, so nothing is posted to pay).
const { Router } = require('express');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { PERM } = require('../middleware/permissions');
const { postStockMovement, updateAverageCost } = require('../utils/stockLedger');
const { validate } = require('../middleware/validate');
const schemas = require('../validation/schemas');
const { logAudit } = require('../services/auditService');

const router = Router();
const MANAGE = ['Admin', 'Production Manager'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/** Free allowance (pcs per worker per day) and what is chargeable above it. Pure, so it can be unit-tested. */
function blowCharge({ damaged, allowance, unitCost }) {
  const d = Math.max(Number(damaged) || 0, 0);
  const a = Math.max(Number(allowance) || 0, 0);
  const chargeable = Math.max(d - a, 0);
  const amount = Math.round(chargeable * Math.max(Number(unitCost) || 0, 0) * 100) / 100;
  return { allowance: a, chargeable, amount };
}

const LOG_SELECT = `
  SELECT l.*, w.code AS worker_code, w.full_name AS worker_name, m.code AS machine_code,
         pp.name AS preform_name, pp.unit AS preform_unit, bp.name AS bottle_name,
         rw.name AS raw_warehouse_name, bw.name AS bottle_warehouse_name,
         ru.full_name AS recorded_by_name, du.full_name AS decided_by_name,
         ROUND(100 * l.damaged_qty / NULLIF(l.good_qty + l.damaged_qty, 0), 2) AS loss_pct
  FROM blow_shift_logs l
  JOIN production_workers w ON w.id = l.worker_id
  LEFT JOIN machines m ON m.id = l.machine_id
  JOIN products pp ON pp.id = l.preform_product_id
  JOIN products bp ON bp.id = l.bottle_product_id
  JOIN warehouses rw ON rw.id = l.raw_warehouse_id
  JOIN warehouses bw ON bw.id = l.bottle_warehouse_id
  JOIN users ru ON ru.id = l.recorded_by
  LEFT JOIN users du ON du.id = l.decided_by`;

// ---- workers ----
router.get('/workers', requireRole(...PERM.PRODUCTION_VIEW), asyncHandler(async (req, res) => {
  const all = req.query.include_inactive === 'true';
  const { rows } = await pool.query(
    `SELECT * FROM production_workers WHERE ($1 OR is_active) ORDER BY is_active DESC, full_name`, [all]);
  res.json({ data: rows, error: null });
}));

router.post('/workers', requireRole(...MANAGE), validate(schemas.productionWorkerCreate), asyncHandler(async (req, res) => {
  const { code, full_name, station, phone } = req.body;
  const row = await withTransaction(async (client) => {
    const dupe = (await client.query('SELECT id FROM production_workers WHERE lower(code) = lower($1)', [code])).rows[0];
    if (dupe) throw new ApiError(409, `Worker code ${code} is already used`);
    const created = (await client.query(
      `INSERT INTO production_workers (code, full_name, station, phone) VALUES ($1,$2,$3,$4) RETURNING *`,
      [code, full_name, station || 'blow', phone || null])).rows[0];
    await logAudit(client, { userId: req.user.id, action: 'CREATE', entityType: 'production_worker', entityId: created.id, newValue: created });
    return created;
  });
  res.status(201).json({ data: row, error: null });
}));

router.put('/workers/:id', requireRole(...MANAGE), validate(schemas.productionWorkerUpdate), asyncHandler(async (req, res) => {
  const row = await withTransaction(async (client) => {
    const old = (await client.query('SELECT * FROM production_workers WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!old) throw new ApiError(404, 'Worker not found');
    const b = req.body;
    const updated = (await client.query(
      `UPDATE production_workers SET full_name = COALESCE($1, full_name), station = COALESCE($2, station),
         phone = CASE WHEN $3::boolean THEN $4 ELSE phone END, is_active = COALESCE($5, is_active) WHERE id = $6 RETURNING *`,
      [b.full_name ?? null, b.station ?? null, b.phone !== undefined, b.phone ?? null, b.is_active ?? null, old.id])).rows[0];
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'production_worker', entityId: old.id, oldValue: old, newValue: updated });
    return updated;
  });
  res.json({ data: row, error: null });
}));

// ---- free allowance ----
router.get('/rules', requireRole(...PERM.PRODUCTION_VIEW), asyncHandler(async (req, res) => {
  const row = (await pool.query(
    `SELECT r.station, r.free_allowance, r.updated_at, u.full_name AS updated_by_name
     FROM production_loss_rules r LEFT JOIN users u ON u.id = r.updated_by WHERE r.station = 'blow'`)).rows[0];
  res.json({ data: row || { station: 'blow', free_allowance: '20' }, error: null });
}));

router.put('/rules', requireRole(...MANAGE), validate(schemas.blowRuleUpdate), asyncHandler(async (req, res) => {
  const row = await withTransaction(async (client) => {
    const old = (await client.query(`SELECT * FROM production_loss_rules WHERE station = 'blow' FOR UPDATE`)).rows[0];
    const updated = (await client.query(
      `INSERT INTO production_loss_rules (station, free_allowance, updated_by, updated_at) VALUES ('blow', $1, $2, now())
       ON CONFLICT (station) DO UPDATE SET free_allowance = $1, updated_by = $2, updated_at = now() RETURNING *`,
      [req.body.free_allowance, req.user.id])).rows[0];
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'production_loss_rule', entityId: null,
      oldValue: old || null, newValue: updated });
    return updated;
  });
  res.json({ data: row, error: null });
}));

// ---- daily logs ----
router.get('/logs', requireRole(...PERM.PRODUCTION_VIEW), asyncHandler(async (req, res) => {
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : null;
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : null;
  const worker = Number(req.query.worker_id) || null;
  const { rows } = await pool.query(
    `${LOG_SELECT}
     WHERE ($1::date IS NULL OR l.log_date >= $1) AND ($2::date IS NULL OR l.log_date <= $2) AND ($3::int IS NULL OR l.worker_id = $3)
     ORDER BY l.log_date DESC, l.id DESC LIMIT 1000`, [from, to, worker]);
  res.json({ data: rows, error: null });
}));

// The checks that need no database, shared by the single log and the bulk log.
function checkLogInput(b) {
  const damaged = Number(b.damaged_qty || 0);
  const good = Number(b.good_qty);
  if (good + damaged <= 0) throw new ApiError(400, 'Enter the bottles produced or damaged');
  if (damaged > 0 && !(b.damage_reason || '').trim()) throw new ApiError(400, 'Give the reason for the damaged bottles');
  if (b.preform_product_id === b.bottle_product_id) throw new ApiError(400, 'The empty bottle must be a different item from the preform');
  const today = new Date().toISOString().slice(0, 10);
  if (b.log_date > today) throw new ApiError(400, 'The log date cannot be in the future');
  return { good, damaged };
}

// One worker's day: the log, the preforms out, the good empty bottles in, and the cost of the bottle. Runs inside the caller's transaction.
async function recordLog(client, user, b) {
  const { good, damaged } = checkLogInput(b);
  const worker = (await client.query('SELECT * FROM production_workers WHERE id = $1 AND is_active', [b.worker_id])).rows[0];
  if (!worker) throw new ApiError(400, 'Choose an active worker');
  const preform = (await client.query(`SELECT * FROM products WHERE id = $1 AND is_active AND product_type = 'raw_material'`, [b.preform_product_id])).rows[0];
  const bottle = (await client.query(`SELECT * FROM products WHERE id = $1 AND is_active AND product_type = 'raw_material'`, [b.bottle_product_id])).rows[0];
  if (!preform || !bottle) throw new ApiError(400, 'The preform and the empty bottle must be active raw-material items');
  const whs = (await client.query(`SELECT id FROM warehouses WHERE id = ANY($1) AND is_active AND type = 'raw_material'`,
    [[b.raw_warehouse_id, b.bottle_warehouse_id]])).rows.map((w) => w.id);
  if (!whs.includes(b.raw_warehouse_id) || !whs.includes(b.bottle_warehouse_id))
    throw new ApiError(400, 'Preforms and empty bottles must use active raw-material warehouses');
  if (b.machine_id && !(await client.query('SELECT 1 FROM machines WHERE id = $1', [b.machine_id])).rows[0])
    throw new ApiError(400, 'Machine not found');
  const taken = (await client.query(`SELECT 1 FROM blow_shift_logs WHERE worker_id = $1 AND log_date = $2 AND status <> 'voided'`,
    [worker.id, b.log_date])).rows[0];
  if (taken) throw new ApiError(409, `${worker.full_name} already has a log for ${b.log_date}. Void it first to record it again.`);

  const rule = (await client.query(`SELECT free_allowance FROM production_loss_rules WHERE station = 'blow'`)).rows[0];
  const charge = blowCharge({ damaged, allowance: rule ? rule.free_allowance : 20, unitCost: preform.unit_cost });
  const created = (await client.query(
    `INSERT INTO blow_shift_logs (log_date, shift, worker_id, machine_id, preform_product_id, bottle_product_id, raw_warehouse_id,
       bottle_warehouse_id, good_qty, damaged_qty, damage_reason, allowance_qty, chargeable_qty, unit_cost, charge_amount, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [b.log_date, b.shift || null, worker.id, b.machine_id || null, preform.id, bottle.id, b.raw_warehouse_id, b.bottle_warehouse_id,
      good, damaged, damaged > 0 ? b.damage_reason.trim() : null, charge.allowance, charge.chargeable, Number(preform.unit_cost) || 0,
      charge.amount, user.id])).rows[0];

  await postStockMovement(client, {
    productId: preform.id, warehouseId: b.raw_warehouse_id, movementType: 'OUT', quantity: good + damaged,
    referenceType: 'blow_log', referenceId: created.id, performedBy: user.id,
    notes: `Blow ${b.log_date} ${worker.full_name}: ${good} good + ${damaged} damaged`
  });
  if (good > 0) await postStockMovement(client, {
    productId: bottle.id, warehouseId: b.bottle_warehouse_id, movementType: 'IN', quantity: good,
    referenceType: 'blow_log', referenceId: created.id, performedBy: user.id, notes: `Blown ${b.log_date} by ${worker.full_name}`
  });
  // the empty bottle costs what the preform it was blown from costs (moving average with the bottles already in stock)
  if (good > 0) await updateAverageCost(client, bottle.id, good, preform.unit_cost);
  await logAudit(client, { userId: user.id, action: 'CREATE', entityType: 'blow_shift_log', entityId: created.id, newValue: created });
  return created;
}

router.post('/logs', requireRole(...MANAGE), validate(schemas.blowLogCreate), asyncHandler(async (req, res) => {
  checkLogInput(req.body);
  const row = await withTransaction((client) => recordLog(client, req.user, req.body));
  res.status(201).json({ data: row, error: null });
}));

// A whole day of the blow moulding station at once: the common details (date, preform, empty bottle, stores) once, then one row per worker.
// All or nothing: if one worker's row is refused, nothing is saved and the error names the worker.
router.post('/logs/bulk', requireRole(...MANAGE), validate(schemas.blowLogBulk), asyncHandler(async (req, res) => {
  const { rows, ...common } = req.body;
  if (new Set(rows.map((r) => r.worker_id)).size !== rows.length) throw new ApiError(400, 'A worker can appear only once');
  const created = await withTransaction(async (client) => {
    const out = [];
    for (const r of rows) {
      try { out.push(await recordLog(client, req.user, { ...common, ...r })); }
      catch (err) {
        const w = (await client.query('SELECT full_name FROM production_workers WHERE id = $1', [r.worker_id])).rows[0];
        if (err instanceof ApiError && w && !String(err.message).includes(w.full_name)) err.message = `${w.full_name}: ${err.message}`;
        throw err;
      }
    }
    return out;
  });
  res.status(201).json({ data: created, error: null });
}));

router.post('/logs/:id/decision', requireRole(...MANAGE), validate(schemas.blowLogDecision), asyncHandler(async (req, res) => {
  const row = await withTransaction(async (client) => {
    const log = (await client.query('SELECT * FROM blow_shift_logs WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!log) throw new ApiError(404, 'Log not found');
    if (log.status !== 'recorded') throw new ApiError(409, 'This charge has already been decided');
    if (Number(log.chargeable_qty) <= 0) throw new ApiError(409, 'Nothing is chargeable on this log: the damage is within the free allowance');
    const status = req.body.decision === 'approve' ? 'charge_approved' : 'charge_waived';
    const updated = (await client.query(
      `UPDATE blow_shift_logs SET status = $1, decision_note = $2, decided_by = $3, decided_at = now() WHERE id = $4 RETURNING *`,
      [status, req.body.note, req.user.id, log.id])).rows[0];
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'blow_shift_log', entityId: log.id,
      oldValue: { status: log.status }, newValue: { status, note: req.body.note, charge_amount: log.charge_amount, worker_id: log.worker_id } });
    return updated;
  });
  res.json({ data: row, error: null });
}));

router.post('/logs/:id/void', requireRole(...MANAGE), validate(schemas.blowLogVoid), asyncHandler(async (req, res) => {
  const row = await withTransaction(async (client) => {
    const log = (await client.query('SELECT * FROM blow_shift_logs WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!log) throw new ApiError(404, 'Log not found');
    if (log.status === 'voided') throw new ApiError(409, 'This log is already voided');
    if (log.status === 'charge_approved') throw new ApiError(409, 'The charge on this log was approved for salary; it cannot be voided');
    const good = Number(log.good_qty), used = Number(log.good_qty) + Number(log.damaged_qty);
    // Bottles first: if they were already taken by the filling line, the ledger refuses and nothing changes.
    if (good > 0) await postStockMovement(client, {
      productId: log.bottle_product_id, warehouseId: log.bottle_warehouse_id, movementType: 'OUT', quantity: good,
      referenceType: 'blow_log', referenceId: log.id, performedBy: req.user.id, notes: `Void blow log ${log.id}: ${req.body.reason}`
    });
    await postStockMovement(client, {
      productId: log.preform_product_id, warehouseId: log.raw_warehouse_id, movementType: 'IN', quantity: used,
      referenceType: 'blow_log', referenceId: log.id, performedBy: req.user.id, notes: `Void blow log ${log.id}: ${req.body.reason}`
    });
    const updated = (await client.query(
      `UPDATE blow_shift_logs SET status = 'voided', decision_note = $1, decided_by = $2, decided_at = now() WHERE id = $3 RETURNING *`,
      [req.body.reason, req.user.id, log.id])).rows[0];
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'blow_shift_log', entityId: log.id,
      oldValue: log, newValue: { status: 'voided', reason: req.body.reason } });
    return updated;
  });
  res.json({ data: row, error: null });
}));

// ---- monthly salary deductions per worker ----
router.get('/deductions', requireRole(...PERM.PRODUCTION_VIEW), asyncHandler(async (req, res) => {
  const month = MONTH_RE.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
  const { rows } = await pool.query(
    `SELECT w.id AS worker_id, w.code AS worker_code, w.full_name AS worker_name,
            COUNT(*)::int AS days, SUM(l.good_qty) AS good_qty, SUM(l.damaged_qty) AS damaged_qty,
            SUM(l.chargeable_qty) AS chargeable_qty,
            ROUND(100 * SUM(l.damaged_qty) / NULLIF(SUM(l.good_qty + l.damaged_qty), 0), 2) AS loss_pct,
            COUNT(*) FILTER (WHERE l.chargeable_qty > 0)::int AS days_over_allowance,
            COALESCE(SUM(l.charge_amount) FILTER (WHERE l.status = 'charge_approved'), 0) AS approved_amount,
            COALESCE(SUM(l.charge_amount) FILTER (WHERE l.status = 'recorded' AND l.chargeable_qty > 0), 0) AS pending_amount,
            COALESCE(SUM(l.charge_amount) FILTER (WHERE l.status = 'charge_waived'), 0) AS waived_amount
     FROM blow_shift_logs l JOIN production_workers w ON w.id = l.worker_id
     WHERE l.status <> 'voided' AND to_char(l.log_date, 'YYYY-MM') = $1
     GROUP BY w.id, w.code, w.full_name ORDER BY approved_amount DESC, loss_pct DESC NULLS LAST, w.full_name`, [month]);
  res.json({ data: { month, workers: rows }, error: null });
}));

// ---- empty bottles: every size the station has made, in one place ----
// An item is an "empty bottle" once it has been the output of a (non-voided) blow log, so a new size appears
// the first time it is blown. Stock is the raw-material stores; cost is hidden from roles that cannot see costs.
router.get('/bottles', requireRole(...PERM.PRODUCTION_VIEW), asyncHandler(async (req, res) => {
  const showCost = PERM.PRODUCT_COST_VIEW.includes(req.user.role);
  const { rows } = await pool.query(
    `WITH made AS (
       SELECT l.bottle_product_id AS product_id, SUM(l.good_qty) AS good_qty, SUM(l.damaged_qty) AS damaged_qty,
              MAX(l.log_date) AS last_log_date, COUNT(*)::int AS logs,
              ARRAY_AGG(DISTINCT pp.name ORDER BY pp.name) AS preforms
       FROM blow_shift_logs l JOIN products pp ON pp.id = l.preform_product_id
       WHERE l.status <> 'voided' GROUP BY l.bottle_product_id)
     SELECT p.id, p.sku, p.name, p.unit, p.is_active, p.unit_cost,
            m.good_qty, m.damaged_qty, m.last_log_date, m.logs, m.preforms,
            COALESCE((SELECT SUM(sl.quantity) FROM stock_levels sl WHERE sl.product_id = p.id), 0) AS stock_qty,
            COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT('warehouse', w.name, 'quantity', sl.quantity) ORDER BY w.name)
                      FROM stock_levels sl JOIN warehouses w ON w.id = sl.warehouse_id
                      WHERE sl.product_id = p.id AND sl.quantity <> 0), '[]'::json) AS stores,
            COALESCE((SELECT ARRAY_AGG(b.name ORDER BY b.name) FROM bom_items bi JOIN bill_of_materials b ON b.id = bi.bom_id
                      WHERE bi.raw_material_product_id = p.id AND b.is_active), '{}') AS used_in
     FROM made m JOIN products p ON p.id = m.product_id
     ORDER BY p.name`);
  res.json({ data: rows.map((r) => (showCost ? r : { ...r, unit_cost: undefined })), error: null });
}));

module.exports = router;
module.exports.blowCharge = blowCharge;
