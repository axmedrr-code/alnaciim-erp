// The automatic suites create accounts (<prefix>.<key>@alnaciim.test) in the shared test database, where the UAT people also work.
// They must not stay ACTIVE after the run. This helper deactivates them (never deletes: the ledger and audit logs reference them):
//   - run(query)  : called when a suite ends normally;
//   - a synchronous fallback on process exit covers a suite that stops on an error or calls process.exit itself
//     (an async query cannot run inside 'exit', so a small child process does it; the database URL goes through its environment only).
// Only e-mails <prefix>.%@alnaciim.test are matched: the real uat.* and @alnaciim.com accounts can never be touched.
const { spawnSync } = require('child_process');

const SQL = `UPDATE users SET is_active = false WHERE is_active AND email LIKE $1 AND email LIKE '%@alnaciim.test'`;

function registerAccountCleanup({ db, ssl, prefix }) {
  const safe = /^[a-z0-9]+$/i.test(String(prefix)) && String(prefix).toLowerCase() !== 'uat';
  const pattern = `${prefix}.%`;
  let done = false;
  process.once('exit', () => {
    if (done || !safe) return;
    try {
      spawnSync(process.execPath, ['-e',
        `const {Pool}=require(${JSON.stringify(require.resolve('pg'))});const p=new Pool({connectionString:process.env.CLEAN_DB,ssl:process.env.CLEAN_SSL==='true'?{rejectUnauthorized:false}:false,max:1});p.on('error',()=>{});p.query(process.env.CLEAN_SQL,[process.env.CLEAN_PATTERN]).catch(()=>{}).finally(()=>p.end());`],
      { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CLEAN_DB: db, CLEAN_SSL: ssl ? 'true' : '', CLEAN_SQL: SQL, CLEAN_PATTERN: pattern }, stdio: 'ignore', timeout: 20000 });
    } catch (_) { /* nothing else can be done at exit */ }
  });
  return {
    async run(query) {
      if (done || !safe) return;
      done = true;
      try { await query(SQL, [pattern]); } catch (_) { done = false; }
    }
  };
}

module.exports = { registerAccountCleanup, SQL };
