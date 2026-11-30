const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole, invalidateUser } = require('../middleware/auth');
const { PERM } = require('../middleware/permissions');
const { validate } = require('../middleware/validate');
const schemas = require('../validation/schemas');
const { logAudit } = require('../services/auditService');
const { passwordPolicyError } = require('../utils/passwordPolicy');

const router = Router();
// A non-numeric id in the URL is a 404, never a database error.
router.param('id', (req, res, next, v) => (/^\d+$/.test(String(v)) && Number(v) <= 2147483647 ? next() : next(new ApiError(404, 'User not found'))));

router.get('/', requireRole('Admin'), asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.department, u.phone, u.is_active, u.assigned_warehouse_id, u.role_id,
            r.name AS role_name, w.name AS assigned_warehouse_name
     FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN warehouses w ON w.id = u.assigned_warehouse_id
     ORDER BY u.full_name`
  );
  res.json({ data: rows, error: null });
}));

// A person is assigned to a store that exists and is in use (never to an inactive one, or to the stock place of a truck).
async function assertAssignableWarehouse(client, warehouseId) {
  if (warehouseId === undefined || warehouseId === null) return;
  const w = (await client.query('SELECT id, code, is_active, location FROM warehouses WHERE id = $1', [warehouseId])).rows[0];
  if (!w) throw new ApiError(400, 'This warehouse does not exist');
  if (!w.is_active) throw new ApiError(400, 'This warehouse is not in use: choose an active one');
  if (/^TRK-/.test(w.code || '') || w.location === 'On the truck') throw new ApiError(400, 'The stock place of a truck cannot be a person\'s store');
}

router.post('/', requireRole('Admin'), validate(schemas.userCreate), asyncHandler(async (req, res) => {
  const { employee_code, full_name, email, password, role_id, department, department_id, phone, assigned_warehouse_id } = req.body;
  const passwordHash = await bcrypt.hash(password, 10);

  const result = await withTransaction(async (client) => {
    await assertAssignableWarehouse(client, assigned_warehouse_id || null);
    const { rows } = await client.query(
      `INSERT INTO users (employee_code, full_name, email, password_hash, role_id, department, department_id, phone, assigned_warehouse_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, is_active`,
      [employee_code, full_name, email, passwordHash, role_id, department || null, department_id || null, phone || null, assigned_warehouse_id || null]
    );
    await logAudit(client, { userId: req.user.id, action: 'CREATE', entityType: 'user', entityId: rows[0].id, newValue: rows[0] });
    return rows[0];
  });

  res.status(201).json({ data: result, error: null });
}));

router.put('/:id', requireRole('Admin'), validate(schemas.userUpdate), asyncHandler(async (req, res) => {
  const fields = ['full_name', 'email', 'role_id', 'department', 'department_id', 'phone', 'assigned_warehouse_id', 'is_active', 'commission_rate'];
  const updates = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { params.push(req.body[f]); updates.push(`${f} = $${params.length}`); }
  }
  params.push(req.params.id);

  const result = await withTransaction(async (client) => {
    const { rows: before } = await client.query(
      'SELECT id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, is_active, commission_rate FROM users WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (!before[0]) throw new ApiError(404, 'User not found');
    if (req.body.assigned_warehouse_id !== undefined && Number(req.body.assigned_warehouse_id || 0) !== Number(before[0].assigned_warehouse_id || 0)) {
      await assertAssignableWarehouse(client, req.body.assigned_warehouse_id);
    }
    // Lock-out protection: an Admin cannot disable or demote their own account, and the last active Admin can never be
    // disabled or demoted, otherwise nobody could administer the system any more.
    const losesAdmin = (req.body.is_active === false && before[0].is_active) || (req.body.role_id !== undefined && Number(req.body.role_id) !== Number(before[0].role_id));
    if (losesAdmin) {
      const adminRole = (await client.query(`SELECT id FROM roles WHERE name = 'Admin'`)).rows[0];
      if (adminRole && Number(before[0].role_id) === Number(adminRole.id) && before[0].is_active) {
        if (Number(before[0].id) === Number(req.user.id)) throw new ApiError(409, 'You cannot disable or change the role of your own Admin account');
        const others = Number((await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE role_id = $1 AND is_active AND id <> $2`, [adminRole.id, before[0].id])).rows[0].n);
        if (others === 0) throw new ApiError(409, 'This is the last active Admin: it cannot be disabled or changed to another role');
      }
    }
    const { rows } = await client.query(
      `UPDATE users SET ${updates.join(', ')}, updated_at = now() WHERE id = $${params.length}
       RETURNING id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, is_active, commission_rate`,
      params
    );
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'user', entityId: rows[0].id, oldValue: before[0], newValue: rows[0] });
    invalidateUser(rows[0].id);
    return rows[0];
  });

  res.json({ data: result, error: null });
}));

// Admin sets a new password for a user who forgot theirs.
// - Admin only (role read from the database by authenticate/requireRole).
// - Not for the Admin's own account (that goes through Change password, which needs the current password) and not for
//   another Admin's account (no Admin can take over another; a forgotten Admin password is reset with
//   src/scripts/set-user-password.js on the server).
// - Same policy as that script (utils/passwordPolicy.js). The password is only ever bcrypt-hashed: it is never stored,
//   returned, logged or written to the audit log. The reset ends every session the user had open.
router.put('/:id/password', requireRole('Admin'), validate(schemas.userPasswordReset), asyncHandler(async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === Number(req.user.id)) throw new ApiError(409, 'Use Change password (user menu) for your own account');
  const result = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT u.id, u.email, u.full_name, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 FOR UPDATE OF u`,
      [targetId]
    );
    const target = rows[0];
    if (!target) throw new ApiError(404, 'User not found');
    if (target.role_name === 'Admin') throw new ApiError(403, "An Admin account's password cannot be reset here");
    const policyError = passwordPolicyError(req.body.password, target.email);
    if (policyError) throw new ApiError(400, `password: ${policyError}`);
    const hash = await bcrypt.hash(req.body.password, 10);
    await client.query('UPDATE users SET password_hash = $1, password_changed_at = now(), updated_at = now() WHERE id = $2', [hash, target.id]);
    // who (user_id) reset whose password (entity_id + e-mail) and when (created_at); never the password or its hash.
    await logAudit(client, {
      userId: req.user.id, action: 'UPDATE', entityType: 'user_password', entityId: target.id,
      newValue: { event: 'password_reset_by_admin', target_user_id: target.id, target_email: target.email, reset_by_user_id: Number(req.user.id) }
    });
    return target;
  });
  invalidateUser(result.id);
  res.json({ data: { id: result.id, password_reset: true }, error: null });
}));

router.get('/roles', asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM roles ORDER BY id');
  res.json({ data: rows, error: null });
}));

// Driver performance: revenue (via deliveries -> sales_orders), trips, collections (via
// payments on those orders), fuel usage (via vehicle_expenses on whichever trucks this
// driver was dispatched on), commission = collections x commission_rate, and net
// profitability = collections - commission - fuel. All derived from existing tables —
// no separate "driver" entity, drivers are just users with role = Driver.
router.get('/:id/driver-performance', requireRole(...PERM.FIELD_PERF), asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  const params = [req.params.id, from || '1900-01-01', to || '2999-12-31'];

  const { rows: userRows } = await pool.query(
    'SELECT id, full_name, employee_code, commission_rate FROM users WHERE id = $1', [req.params.id]
  );
  if (!userRows[0]) throw new ApiError(404, 'Driver not found');

  const { rows: tripRows } = await pool.query(
    `SELECT COUNT(*) AS trips, COALESCE(SUM(so.total_amount), 0) AS revenue
     FROM deliveries d JOIN sales_orders so ON so.id = d.sales_order_id
     WHERE d.driver_id = $1 AND d.status = 'delivered' AND so.status NOT IN ('cancelled','reversed')
       AND d.dispatch_time::date BETWEEN $2 AND $3`,
    params
  );
  const { rows: collectionRows } = await pool.query(
    `SELECT COALESCE(SUM(p.amount), 0) AS collections
     FROM payments p JOIN sales_orders so ON so.id = p.sales_order_id JOIN deliveries d ON d.sales_order_id = so.id
     WHERE d.driver_id = $1 AND p.voided_at IS NULL AND p.payment_date BETWEEN $2 AND $3`,
    params
  );
  const { rows: fuelRows } = await pool.query(
    `SELECT COALESCE(SUM(ve.amount), 0) AS fuel_cost
     FROM vehicle_expenses ve
     WHERE ve.category = 'fuel' AND ve.voided_at IS NULL AND ve.expense_date BETWEEN $2 AND $3
       AND ve.truck_id IN (SELECT DISTINCT truck_id FROM deliveries WHERE driver_id = $1)`,
    params
  );

  const revenue = Number(tripRows[0].revenue);
  const collections = Number(collectionRows[0].collections);
  const fuelCost = Number(fuelRows[0].fuel_cost);
  const commissionRate = Number(userRows[0].commission_rate) || 0;
  const commission = collections * (commissionRate / 100);

  res.json({
    data: {
      driver: userRows[0], trips: Number(tripRows[0].trips), revenue, collections, fuel_cost: fuelCost,
      commission_rate: commissionRate, commission, profitability: collections - commission - fuelCost
    },
    error: null
  });
}));

module.exports = router;
