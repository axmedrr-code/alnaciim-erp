// After the run, deactivate everything the suite created or reactivated in the shared test database, so no test login stays usable and
// no test warehouse, product, supplier, machine, truck, customer, BOM or department shows up in the pick lists of the people doing the UAT.
// (The next run reactivates them; nothing is deleted: the ledger and audit logs reference these rows.)
const path = require('path');
const { assertTestDatabase } = require('./lib/guard');

const CLEANUP = [
  `update users set is_active = false where email like 'e2e.%@alnaciim.test'`,
  `update warehouses set is_active = false where code in ('E2E-RM', 'E2E-FG', 'TRK-E2E-TRK')`,
  `update products set is_active = false where sku in ('E2E-BOTTLE', 'E2E-PREFORM')`,
  `update suppliers set is_active = false where code = 'E2E-SUP'`,
  `update machines set status = 'retired' where code = 'E2E-FILL'`,
  `update trucks set status = 'inactive' where plate_number = 'E2E-TRK'`,
  `update customers set status = 'inactive', is_active = false where code in ('E2E-CUST', 'E2E-ICECUST', 'E2E-DRUMCUST') or code like 'E2E-BL-%'`,
  `update bill_of_materials set is_active = false where name = 'E2E Bottle BOM'`,
  `update departments set is_active = false where code = 'E2E-DEPT'`
];

module.exports = async () => {
  const db = assertTestDatabase();
  const { Pool } = require(path.join(__dirname, '..', 'backend', 'node_modules', 'pg'));
  const pool = new Pool({ connectionString: db.url, ssl: db.ssl ? { rejectUnauthorized: false } : false, max: 1 });
  pool.on('error', () => {});
  try { for (const sql of CLEANUP) await pool.query(sql); } finally { await pool.end(); }
};
