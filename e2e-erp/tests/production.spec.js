const { test, expect } = require('@playwright/test');
const { loginOk, logout, fixtures, stockOf, query } = require('../lib/helpers');

// A production order walked through the real UI by two Production Managers: the first plans, starts and completes it
// (the raw material is taken from the store through the bill of materials), a DIFFERENT manager reviews the output and
// only then does it enter stock. A Technician has no access to the stock tabs. The batch number does not start with E2E- or
// TST-, because the list hides those by default.
test.describe.configure({ mode: 'serial' });
const batch = `PWB-${Date.now()}`;
const QTY = 40;
const group = (page, name) => page.locator('.grouped-nav__group', { hasText: name });
const row = (page) => page.getByRole('row', { name: new RegExp(batch) });

test('a Technician sees the production page but not the stock tabs and cannot plan an order', async ({ page }) => {
  await loginOk(page, 'tech');
  await page.goto('/production');
  await expect(group(page, 'Production Orders')).toBeVisible();
  await expect(group(page, 'Machines')).toBeVisible();
  await expect(group(page, 'Materials & Goods')).toHaveCount(0); // /reports/inventory is refused to this role
  await group(page, 'Production Orders').click();
  await expect(page.getByRole('button', { name: /New Production Order/ })).toHaveCount(0);
});

test('a Production Manager plans a bottling order and it is listed first as planned', async ({ page }) => {
  await loginOk(page, 'pm1');
  await page.goto('/production');
  await expect(group(page, 'Materials & Goods')).toBeVisible();
  await group(page, 'Production Orders').click();
  await page.getByRole('button', { name: /New Production Order/ }).click();
  const form = page.locator('form.form-modern');
  await form.locator('.form-field', { hasText: 'Batch Number' }).locator('input').fill(batch);
  await form.locator('.form-field', { hasText: 'Machine' }).locator('select').selectOption({ label: 'E2E Filling Line' });
  await form.locator('.form-field', { hasText: 'Output Product' }).locator('select').selectOption({ label: 'E2E Bottled Water 1.5L' });
  await form.locator('.form-field', { hasText: 'Finished Goods Warehouse' }).locator('select').selectOption({ label: 'E2E Finished Goods Store' });
  await form.locator('.form-field', { hasText: 'Planned Qty' }).locator('input').fill(String(QTY));
  await form.getByRole('button', { name: /Save Order/ }).click();
  await expect(page.locator('.success-box')).toContainText('Batch created');
  const first = page.locator('tbody tr').first(); // newest first: a planned order has no start time yet
  await expect(first).toContainText(batch);
  await expect(first).toContainText(/planned/i);
});

test('the manager starts it and then completes it: materials leave the raw-material store through the BOM', async ({ page }) => {
  const { RM, preform } = fixtures();
  const before = await stockOf(preform, RM);
  await loginOk(page, 'pm1');
  await page.goto('/production');
  await group(page, 'Production Orders').click();
  await row(page).getByRole('button', { name: /Start/ }).click();
  await expect(row(page).getByRole('button', { name: /Complete/ })).toBeVisible();
  await row(page).getByRole('button', { name: /Complete/ }).click();
  const panel = page.getByRole('dialog', { name: 'Complete batch' });
  await expect(panel.getByRole('table', { name: 'Materials to deduct' })).toContainText('E2E PET Preform');
  await panel.getByLabel(/Actual quantity produced/).fill(String(QTY));
  await panel.getByLabel('Materials taken from').selectOption({ label: 'E2E Raw Materials Store' });
  await panel.locator('input[type="radio"][value="passed"]').check();
  await panel.getByRole('button', { name: 'Complete batch' }).click();
  await expect(page.locator('.success-box')).toBeVisible();
  await expect.poll(() => stockOf(preform, RM)).toBe(before - QTY);
  await page.getByRole('button', { name: 'All batches' }).click();
  await expect(row(page)).toContainText(/Awaiting approval/);
});

test('the finished goods are NOT in stock until another manager approves; the completer cannot approve', async ({ page }) => {
  const { FG, bottle } = fixtures();
  const stock = await stockOf(bottle, FG);
  await loginOk(page, 'pm1');
  await page.goto('/production');
  await group(page, 'Production Orders').click();
  await page.getByRole('button', { name: 'All batches' }).click();
  await expect(row(page).getByText('Waiting for another manager')).toBeVisible();
  await expect(row(page).getByRole('button', { name: /Review output/ })).toHaveCount(0);
  expect(await stockOf(bottle, FG)).toBe(stock);
});

test('a different Production Manager reviews the output, gives a reason and approves it into stock', async ({ page }) => {
  const { FG, bottle } = fixtures();
  const before = await stockOf(bottle, FG);
  await loginOk(page, 'pm2');
  await page.goto('/production');
  await group(page, 'Production Orders').click();
  await row(page).getByRole('button', { name: /Review output/ }).click();
  const panel = page.getByRole('dialog', { name: 'Review output' });
  await expect(panel.getByRole('table', { name: 'Materials used' })).toContainText('E2E PET Preform');
  await panel.getByRole('button', { name: /Approve into stock/ }).click(); // no reason yet: nothing may be approved
  await page.waitForTimeout(800);
  expect(await stockOf(bottle, FG)).toBe(before);
  await panel.getByLabel(/Reason/).fill('Counted 40 boxes on the pallet, QC sheet signed.');
  await panel.getByRole('button', { name: /Approve into stock/ }).click();
  await expect.poll(() => stockOf(bottle, FG)).toBe(before + QTY);
  await page.getByRole('button', { name: 'All batches' }).click();
  await expect(row(page)).toContainText(/In stock/);
  const [b] = await query('select output_approval_status, qc_status from production_batches where batch_number=$1', [batch]);
  expect(b.output_approval_status).toBe('approved');
  expect(b.qc_status).toBe('passed');
  await logout(page);
});

test('making a bill of materials shows what is in stock and names the material that is short', async ({ page }) => {
  await loginOk(page, 'pm1');
  await page.goto('/production');
  await group(page, 'Bill of Materials').click();
  await page.getByRole('button', { name: /New Bill of Materials/ }).click();
  const form = page.locator('form.form-modern');
  const material = form.locator('select').nth(1);
  const option = material.locator('option', { hasText: 'E2E PET Preform' }); // "E2E PET Preform — in stock: N pcs"
  await expect(option).toHaveCount(1);
  await expect(option).toHaveText(/E2E PET Preform — in stock: [\d,.]+/);
  await material.selectOption(await option.getAttribute('value'));
  await form.getByPlaceholder('Qty per unit').fill('1');
  await expect(form.getByLabel('Stock of this material')).toContainText(/enough for [\d,]+ unit/);
  await form.getByPlaceholder('Qty per unit').fill('999999999'); // far more than any store holds for one unit
  await expect(form.getByLabel('Stock check')).toContainText('Not enough stock to make even one unit');
  await expect(form.getByLabel('Stock check')).toContainText('E2E PET Preform');
  await expect(form.getByRole('button', { name: /Save BOM/ })).toBeEnabled(); // a short stock does not stop the recipe from being saved
});

test('a production order is found by its bill of materials, its product and its machine', async ({ page }) => {
  await loginOk(page, 'pm1');
  await page.goto('/production');
  await group(page, 'Production Orders').click();
  await page.getByRole('button', { name: 'All batches' }).click();
  const search = page.getByPlaceholder(/Search batch/);
  await expect(row(page)).toBeVisible();
  await expect(row(page)).toContainText('E2E Bottle BOM'); // the Bill of Materials column
  await search.fill('E2E Bottle BOM'); // by the BOM name
  await expect(row(page)).toBeVisible();
  await search.fill('E2E Filling Line'); // by the machine
  await expect(row(page)).toBeVisible();
  await search.fill('E2E Bottled Water 1.5L'); // by the product
  await expect(row(page)).toBeVisible();
  await search.fill('no such order anywhere');
  await expect(page.getByText('No records match your search.')).toBeVisible();
});
