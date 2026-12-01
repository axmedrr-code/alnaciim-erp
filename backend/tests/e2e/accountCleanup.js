// The automatic suites create accounts (<prefix>.<key>@alnaciim.test) and master data (warehouses, products, suppliers, customers, machines,
// trucks with E2E / TST / UATWF / WSEP / PWB names, codes or plates) in the shared test database, where the UAT people also work.
// None of it may stay ACTIVE after a run. This helper deactivates it (never deletes: the ledger and audit logs reference it):
//   - run(query)  : called when a suite ends normally;
//   - a synchronous fallback on process exit covers a suite that stops on an error or calls process.exit itself
//     (an async query cannot run inside 'exit', so a small child process does it; the database URL goes through its environment only).
// Only <prefix>.%@alnaciim.test accounts and rows with those test prefixes are matched: the real uat.* and @alnaciim.com accounts and the
// real / UAT master data (WH-*, SUP-0*, UAT-*, the real products, machines and customers) can never be touched.
const { spawnSync } = require('child_process');

const RX = "'^(E2E|TST|UATWF|WSEP|PWB)'";
const TRUCK_RX = "'^(E2E|TST|UATWF|WSEP|PWB|TNA|TR[0-9]|TW-T|QCA?-[0-9]|TMT|SL-[0-9])'";

// [sql, takes the account pattern as $1]
const STATEMENTS = [
  [`UPDATE users SET is_active = false WHERE is_active AND email LIKE $1 AND email LIKE '%@alnaciim.test'`, true],
  [`UPDATE warehouses SET is_active = false WHERE is_active AND (name ~* ${RX} OR code ~* ${RX} OR code ~* '^TRK-(E2E|TST|UATWF|WSEP|PWB)')`, false], // incl. the stock place of a test truck
  [`UPDATE products SET is_active = false WHERE is_active AND (name ~* ${RX} OR sku ~* ${RX})`, false],
  [`UPDATE suppliers SET is_active = false WHERE is_active AND (name ~* ${RX} OR code ~* ${RX})`, false],
  [`UPDATE customers SET status = 'inactive', is_active = false WHERE status = 'active' AND (name ~* ${RX} OR code ~* ${RX})`, false],
  [`UPDATE machines SET status = 'retired' WHERE status <> 'retired' AND (name ~* ${RX} OR code ~* ${RX})`, false],
  [`UPDATE trucks SET status = 'inactive' WHERE status <> 'inactive' AND (plate_number ~* ${TRUCK_RX} OR truck_code ~* ${TRUCK_RX})`, false]
];
const SQL = STATEMENTS[0][0]; // kept for the accounts-only callers

function registerAccountCleanup({ db, ssl, prefix }) {
  const safe = /^[a-z0-9]+$/i.test(String(prefix)) && String(prefix).toLowerCase() !== 'uat';
  const pattern = `${prefix}.%`;
  let done = false;
  process.once('exit', () => {
    if (done || !safe) return;
    try {
      spawnSync(process.execPath, ['-e',
        `const {Pool}=require(${JSON.stringify(require.resolve('pg'))});const p=new Pool({connectionString:process.env.CLEAN_DB,ssl:process.env.CLEAN_SSL==='true'?{rejectUnauthorized:false}:false,max:1});p.on('error',()=>{});(async()=>{for(const [sql,usesPattern] of JSON.parse(process.env.CLEAN_STATEMENTS)){try{await p.query(sql,usesPattern?[process.env.CLEAN_PATTERN]:[]);}catch(e){}}await p.end();})();`],
      { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CLEAN_DB: db, CLEAN_SSL: ssl ? 'true' : '', CLEAN_STATEMENTS: JSON.stringify(STATEMENTS), CLEAN_PATTERN: pattern }, stdio: 'ignore', timeout: 30000 });
    } catch (_) { /* nothing else can be done at exit */ }
  });
  return {
    async run(query) {
      if (done || !safe) return;
      done = true;
      try { for (const [sql, usesPattern] of STATEMENTS) await query(sql, usesPattern ? [pattern] : []); } catch (_) { done = false; }
    }
  };
}

module.exports = { registerAccountCleanup, SQL, STATEMENTS };
