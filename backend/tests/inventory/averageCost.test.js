// Unit tests for the moving-average cost (utils/stockLedger.js updateAverageCost), with a fake client.
const test = require('node:test');
const assert = require('node:assert');
const { updateAverageCost } = require('../../src/utils/stockLedger');

// the stock AFTER the incoming movement was posted: `total` units, of which `qty` just arrived
const fake = (cost, total) => {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return sql.startsWith('SELECT') ? { rows: [{ cost, total }] } : { rows: [] }; } };
};
const savedCost = (c) => c.calls.find((x) => x.sql.startsWith('UPDATE')).params[0];

test('nothing was in stock before: the cost is the cost of what came in', async () => {
  const c = fake(0, 1000);
  assert.strictEqual(await updateAverageCost(c, 1, 1000, 0.05), 0.05);
  assert.strictEqual(savedCost(c), 0.05);
});

test('stock already there: the new cost is the weighted average', async () => {
  const c = fake(0.05, 3000); // 1,000 before at 0.05 + 2,000 now at 0.08 => (50 + 160) / 3,000 = 0.07
  assert.strictEqual(await updateAverageCost(c, 1, 2000, 0.08), 0.07);
});

test('the average is rounded to 4 decimals', async () => {
  const c = fake(0.05, 3); // (2 x 0.05 + 1 x 0.06) / 3 = 0.05333...
  assert.strictEqual(await updateAverageCost(c, 1, 1, 0.06), 0.0533);
});

test('stock that was negative or empty before counts as nothing', async () => {
  const c = fake(9, 500); // total 500, 500 just arrived => before = 0
  assert.strictEqual(await updateAverageCost(c, 1, 500, 0.1), 0.1);
});

test('a zero quantity or a missing cost changes nothing', async () => {
  const c = fake(1, 10);
  assert.strictEqual(await updateAverageCost(c, 1, 0, 0.1), null);
  assert.strictEqual(await updateAverageCost(c, 1, 5, -1), null);
  assert.strictEqual(c.calls.length, 0);
});
