// Guards the real migrations folder: two files with the same number make the fresh-database bootstrap
// (migrate.js --bootstrap-empty) stop with "Duplicate migration version", so this fails first, in CI.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { discoverMigrations } = require('../../src/services/schemaMigrationPlan');

const DIR = path.join(__dirname, '../../../database/migrations');

test('every migration in the repository has its own version number', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql'));
  const byVersion = {};
  for (const f of files) {
    const m = /^(\d+)_/.exec(f);
    assert.ok(m, `${f} does not start with a number`);
    (byVersion[Number(m[1])] ||= []).push(f);
  }
  const dupes = Object.entries(byVersion).filter(([, list]) => list.length > 1).map(([v, list]) => `${v}: ${list.join(', ')}`);
  assert.deepStrictEqual(dupes, [], `duplicate migration numbers: ${dupes.join('; ')}`);
  assert.doesNotThrow(() => discoverMigrations(files));
});

test('bootstrap stripping keeps BEGIN/END inside function bodies and DO blocks', () => {
  const { stripStandaloneTransactionCommands } = require('../../src/services/schemaMigrationPlan');
  const sql = ['BEGIN;', 'CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$', 'DECLARE x INT;', 'BEGIN', '  RETURN NEW;', 'END;', '$$;',
    'DO $body$', 'BEGIN', '  PERFORM 1;', 'END $body$;', 'COMMIT;'].join('\n');
  const out = stripStandaloneTransactionCommands(sql, { all: true }).split('\n');
  assert.ok(!out.includes('BEGIN;') && !out.includes('COMMIT;'), 'outer transaction commands removed');
  assert.strictEqual(out.filter((l) => l === 'BEGIN').length, 2, 'both plpgsql BEGIN lines kept');
});
