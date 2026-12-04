// Blow moulding in a real browser: a Production Manager adds a blow worker, records the worker's day (the form shows
// what is above the normal 20 pcs and what it costs), stock moves (preforms out, empty bottles in), another manager
// approves the charge with a note, and it shows on the month's salary deductions.
const { test, expect } = require('@playwright/test');
const { state, signIn, stockOf, db } = require('../support/helpers');

async function openBlow(page, who, sub) {
  await signIn(page, who);
  await page.locator('aside.sidebar nav').getByRole('link', { name: 'Production' }).click();
  await page.locator('.grouped-nav__group', { hasText: 'Blow Moulding' }).click();
  if (sub) await page.getByRole('button', { name: sub, exact: true }).click();
}

test.describe.configure({ mode: 'serial' });

test('record a blow worker\'s day, approve the charge, see it on salary deductions', async ({ page }) => {
  const s = state();
  const code = `UIBLW-${s.stamp}`; // not a TST-/PWUI- code, which the screens hide as test data
  const name = `PWUI Blower ${s.stamp}`;
  // Own preform and empty-bottle items, so this spec never uses the preforms the production spec needs.
  const mk = async (sku, label, cost) => (await db(`insert into products (sku, name, category_id, product_type, unit, unit_cost) select $1, $2, category_id, 'raw_material', 'pcs', $4 from products where id=$3 returning id, name`, [`${sku}-${s.stamp}`, `${label} ${s.stamp}`, s.products.preform.id, cost]))[0];
  const preform = await mk('PWUI-BPRE', 'PWUI Blow Preform', 0.05);
  const bottle = await mk('PWUI-EB', 'PWUI Empty Bottle', 0);
  const ebw = (await db(`insert into warehouses (code, name, type) values ('TST-PWUI-EB','PWUI Empty Bottle Store','raw_material') on conflict (code) do update set is_active=true returning id, name`))[0];
  // opening stock written the same way the ledger does (movement + balance together)
  await db(`insert into stock_movements (product_id, warehouse_id, movement_type, quantity, reference_type, performed_by, notes, signed_quantity) values ($1,$2,'IN',100,'adjustment',$3,'PWUI blow opening stock',100)`, [preform.id, s.warehouses.rm.id, s.users.admin.id]);
  await db(`insert into stock_levels (product_id, warehouse_id, quantity, updated_at) values ($1,$2,100,now())`, [preform.id, s.warehouses.rm.id]);
  await db(`update production_loss_rules set free_allowance = 20 where station = 'blow'`);
  const preBefore = await stockOf(preform.id, s.warehouses.rm.id);

  await openBlow(page, 'prod1', 'Workers');
  const add = page.getByRole('form', { name: 'Add worker' });
  await add.getByLabel('Worker code').fill(code);
  await add.getByLabel('Full name').fill(name);
  await add.getByRole('button', { name: 'Add worker' }).click();
  await expect(page.getByRole('row', { name: new RegExp(code) })).toBeVisible();

  await page.getByRole('button', { name: 'Daily Log', exact: true }).click();
  const form = page.getByRole('form', { name: 'Blow moulding daily log' });
  await form.getByLabel('Worker').selectOption({ label: `${name} (${code})` });
  await form.getByLabel('Preform used').selectOption({ label: preform.name });
  await form.getByLabel('Empty bottle produced').selectOption({ label: bottle.name });
  await form.getByLabel('Preforms taken from').selectOption({ label: s.warehouses.rm.name });
  await form.getByLabel('Empty bottles kept in').selectOption({ label: ebw.name });
  await form.getByLabel('Good empty bottles (pcs)').fill('20');
  await form.getByLabel('Damaged / lost (pcs)').fill('25');
  await expect(form.getByRole('status')).toContainText('5 pcs × $0.05 = $0.25');
  await form.getByLabel('Reason for the damage').fill('mould too hot');
  await form.getByRole('button', { name: 'Save log' }).click();
  await expect(page.locator('.success-box')).toContainText('5 pcs above normal ($0.25)');
  expect(await stockOf(preform.id, s.warehouses.rm.id)).toBe(preBefore - 45);
  expect(await stockOf(bottle.id, ebw.id)).toBe(20);

  // another manager decides (sign out first)
  await page.evaluate(() => localStorage.clear());
  await openBlow(page, 'prod2');
  await page.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Decide…' }).click();
  const panel = page.getByRole('dialog', { name: 'Decide charge' });
  await panel.getByRole('button', { name: /Approve charge/ }).click();
  await expect(panel.getByRole('alert')).toContainText('at least 3 characters');
  await panel.getByLabel('Note (required)').fill('rejects bin counted: 25');
  await panel.getByRole('button', { name: /Approve charge/ }).click();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Charge approved');

  await page.getByRole('button', { name: 'Salary Deductions', exact: true }).click();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('$0.25');
});
