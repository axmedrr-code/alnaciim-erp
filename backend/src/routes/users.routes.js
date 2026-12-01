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
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.department, u.phone, u.is_active, u.assigned_warehouse_id, u.role_id, u.supervisor_id,
            (SELECT COALESCE(array_agg(DISTINCT x.w), '{}') FROM (SELECT u.assigned_warehouse_id AS w WHERE u.assigned_warehouse_id IS NOT NULL UNION SELECT uw.warehouse_id FROM user_warehouses uw WHERE uw.user_id = u.id) x) AS warehouse_ids, sup.full_name AS supervisor_name,
            r.name AS role_name, w.name AS assigned_warehouse_name
     FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN warehouses w ON w.id = u.assigned_warehouse_id
     LEFT JOIN users sup ON sup.id = u.supervisor_id
     ORDER BY u.full_name`
  );
  res.json({ data: rows, error: null });
}));

// A person is assigned to a store that exists and is in use (never to an inactive one, or to the stock place of a truck).
// The lead of a team: an active Storekeeper who has no lead himself; and only a Storekeeper can be in a team. One level, never himself.
async function assertTeamLead(client, userId, roleName, supervisorId) {
  if (supervisorId === undefined || supervisorId === null) return;
  if (roleName !== 'Storekeeper') throw new ApiError(400, 'Only a Storekeeper can be in a team');
  if (userId && Number(supervisorId) === Number(userId)) throw new ApiError(400, 'A person cannot be his own team lead');
  const lead = (await client.query(`SELECT u.id, u.is_active, u.supervisor_id, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [supervisorId])).rows[0];
  if (!lead) throw new ApiError(400, 'This team lead does not exist');
  if (!lead.is_active) throw new ApiError(400, 'This team lead is not active');
  if (lead.role_name !== 'Storekeeper') throw new ApiError(400, 'The team lead must be a Storekeeper');
  if (lead.supervisor_id) throw new ApiError(400, 'This Storekeeper is in a team himself: a team has one level');
  if (userId) {
    const members = Number((await client.query('SELECT COUNT(*)::int AS n FROM users WHERE supervisor_id = $1', [userId])).rows[0].n);
    if (members > 0) throw new ApiError(400, 'This Storekeeper leads a team: take his people out of it first');
  }
}

async function assertAssignableWarehouse(client, warehouseId) {
  if (warehouseId === undefined || warehouseId === null) return;
  const w = (await client.query('SELECT id, code, is_active, location FROM warehouses WHERE id = $1', [warehouseId])).rows[0];
  if (!w) throw new ApiError(400, 'This warehouse does not exist');
  if (!w.is_active) throw new ApiError(400, 'This warehouse is not in use: choose an active one');
  if (/^TRK-/.test(w.code || '') || w.location === 'On the truck') throw new ApiError(400, 'The stock place of a truck cannot be a person\'s store');
}

router.post('/', requireRole('Admin'), validate(schemas.userCreate), asyncHandler(async (req, res) => {
  const { employee_code, full_name, email, password, role_id, department, department_id, phone, assigned_warehouse_id, supervisor_id } = req.body;
  const passwordHash = await bcrypt.hash(password, 10);

  const result = await withTransaction(async (client) => {
    await assertAssignableWarehouse(client, assigned_warehouse_id || null);
    if (supervisor_id) {
      const rn = (await client.query('SELECT name FROM roles WHERE id = $1', [role_id])).rows[0];
      await assertTeamLead(client, null, rn && rn.name, supervisor_id);
    }
    const { rows } = await client.query(
      `INSERT INTO users (employee_code, full_name, email, password_hash, role_id, department, department_id, phone, assigned_warehouse_id, supervisor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, supervisor_id, is_active`,
      [employee_code, full_name, email, passwordHash, role_id, department || null, department_id || null, phone || null, assigned_warehouse_id || null, supervisor_id || null]
    );
    await logAudit(client, { userId: req.user.id, action: 'CREATE', entityType: 'user', entityId: rows[0].id, newValue: rows[0] });
    return rows[0];
  });

  res.status(201).json({ data: result, error: null });
}));

router.put('/:id', requireRole('Admin'), validate(schemas.userUpdate), asyncHandler(async (req, res) => {
  const fields = ['full_name', 'email', 'role_id', 'department', 'department_id', 'phone', 'assigned_warehouse_id', 'supervisor_id', 'is_active', 'commission_rate'];
  const updates = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { params.push(req.body[f]); updates.push(`${f} = $${params.length}`); }
  }
  params.push(req.params.id);

  const result = await withTransaction(async (client) => {
    const { rows: before } = await client.query(
      'SELECT id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, supervisor_id, is_active, commission_rate FROM users WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (!before[0]) throw new ApiError(404, 'User not found');
    // the stores the person is responsible for: the main one stays when it is still ticked, the others are rows of user_warehouses
    let storeList = null;
    if (req.body.warehouse_ids !== undefined) {
      storeList = [...new Set(req.body.warehouse_ids.map(Number))];
      const current = new Set([before[0].assigned_warehouse_id, ...(await client.query('SELECT warehouse_id FROM user_warehouses WHERE user_id = $1', [before[0].id])).rows.map((r) => r.warehouse_id)].filter(Boolean).map(Number));
      for (const w of storeList) if (!current.has(w)) await assertAssignableWarehouse(client, w); // a store already worked with is not checked again
      const main = storeList.includes(Number(before[0].assigned_warehouse_id)) ? Number(before[0].assigned_warehouse_id) : (storeList[0] ?? null);
      req.body.assigned_warehouse_id = main;
      if (!updates.some((u) => u.startsWith('assigned_warehouse_id'))) { params.splice(params.length - 1, 0, main); updates.push(`assigned_warehouse_id = $${params.length - 1}`); }
      storeList = storeList.filter((w) => w !== main);
    }
    if (req.body.assigned_warehouse_id !== undefined && storeList === null && Number(req.body.assigned_warehouse_id || 0) !== Number(before[0].assigned_warehouse_id || 0)) {
      await assertAssignableWarehouse(client, req.body.assigned_warehouse_id);
    }
    if (req.body.supervisor_id !== undefined && req.body.supervisor_id !== null) {
      const roleId = req.body.role_id !== undefined ? req.body.role_id : before[0].role_id;
      const rn = (await client.query('SELECT name FROM roles WHERE id = $1', [roleId])).rows[0];
      await assertTeamLead(client, before[0].id, rn && rn.name, req.body.supervisor_id);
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
       RETURNING id, employee_code, full_name, email, role_id, department, department_id, phone, assigned_warehouse_id, supervisor_id, is_active, commission_rate`,
      params
    );
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'user', entityId: rows[0].id, oldValue: before[0], newValue: rows[0] });
    if (storeList !== null) {
      await client.query('DELETE FROM user_warehouses WHERE user_id = $1', [rows[0].id]);
      for (const w of storeList) await client.query('INSERT INTO user_warehouses (user_id, warehouse_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [rows[0].id, w]);
      rows[0].warehouse_ids = [rows[0].assigned_warehouse_id, ...storeList].filter(Boolean);
    }
    invalidateUser(rows[0].id);
    // the stores of a team lead depend on his people: his cached scope is dropped when one of them changes
    for (const lead of new Set([before[0].supervisor_id, rows[0].supervisor_id])) if (lead) invalidateUser(lead);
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
