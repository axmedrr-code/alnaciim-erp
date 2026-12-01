const { pool } = require('../config/db');
const { ApiError } = require('./asyncHandler');

// The crew of a truck: the driver (trucks.assigned_driver_id) and the salesman (trucks.assigned_salesman_id) riding with it.
const CREW_ROLES = ['Driver', 'Sales Rep'];
// The most the crew of a truck may take off a sale (a percentage of the sale at the list price); the Sales Manager sets it with CREW_MAX_DISCOUNT_PCT.
const crewMaxDiscountPct = () => { const v = Number(process.env.CREW_MAX_DISCOUNT_PCT); return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 10; };
const isCrew = (user) => CREW_ROLES.includes(user && user.role);

// The active truck this person rides on, with the stock place of its cartons. Null when none is assigned.
async function findCrewTruck(userId, client = pool) {
  const { rows } = await client.query(
    `SELECT t.*, d.full_name AS driver_name, s.full_name AS salesman_name
     FROM trucks t LEFT JOIN users d ON d.id = t.assigned_driver_id LEFT JOIN users s ON s.id = t.assigned_salesman_id
     WHERE t.archived_at IS NULL AND t.status = 'active' AND (t.assigned_driver_id = $1 OR t.assigned_salesman_id = $1)
     ORDER BY t.id LIMIT 1`, [userId]);
  return rows[0] || null;
}

async function requireCrewTruck(user, client = pool) {
  const truck = await findCrewTruck(user.id, client);
  if (!truck) throw new ApiError(403, 'No truck is assigned to you. Ask the Route Supervisor to assign you to a truck.');
  return truck;
}

module.exports = { crewMaxDiscountPct, CREW_ROLES, isCrew, findCrewTruck, requireCrewTruck };
