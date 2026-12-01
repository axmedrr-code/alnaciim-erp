// Creates the schema for the automated tests (default "e2e") inside the TEST database, with the project schema and seed, so the tests never touch the
// working data in "public". Needs TEST_DATABASE_URL (and TEST_DATABASE_EXPECT_HOST = its host, as the tests ask). Does nothing when the schema exists.
//   node src/scripts/create-test-schema.js [schema]      then run the tests with TEST_DATABASE_SCHEMA=<schema>
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

(async () => {
  const url = process.env.TEST_DATABASE_URL;
  const schema = process.argv[2] || process.env.TEST_DATABASE_SCHEMA || 'e2e';
  if (!url) { console.log('refusing: set TEST_DATABASE_URL'); process.exit(1); }
  const host = new URL(url).hostname.toLowerCase();
  const ok = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.neon.tech');
  if (!ok || /railway|rlwy/.test(host) || (process.env.TEST_DATABASE_EXPECT_HOST || '').toLowerCase() !== host) { console.log('refusing: not an isolated test database (host / TEST_DATABASE_EXPECT_HOST)'); process.exit(1); }
  if (!/^[a-z_][a-z0-9_]*$/.test(schema) || schema === 'public') { console.log('refusing: the schema must be a plain name, not public'); process.exit(1); }
  const c = new Client({ connectionString: url, ssl: process.env.TEST_DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false });
  await c.connect();
  if ((await c.query('SELECT 1 FROM information_schema.schemata WHERE schema_name = $1', [schema])).rowCount) { console.log(`schema ${schema} already exists: nothing done`); await c.end(); return; }
  const root = path.join(__dirname, '../../../database');
  try {
    await c.query(`CREATE SCHEMA ${schema}`);
    await c.query(`SET search_path TO ${schema}`);
    await c.query(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
    await c.query(fs.readFileSync(path.join(root, 'seed.sql'), 'utf8'));
    const n = (await c.query('SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1', [schema])).rows[0].n;
    console.log(`schema ${schema} created: ${n} tables. Run the tests with TEST_DATABASE_SCHEMA=${schema}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    await c.query('SET search_path TO public').catch(() => {});
    await c.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); // only the schema that was just created
    console.log('failed, the new schema was removed:', String(e.message).slice(0, 300));
    process.exit(1);
  }
  await c.end();
})().catch((e) => { console.log('ERR', String(e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
