const { test, expect } = require('@playwright/test');
const { loginOk, logout, query } = require('../lib/helpers');

// The business line of a customer decides where the Cashier can find it. A Sales Manager creates a customer for the Ice business and
// then moves it through the lines; after every change the Cashier searches under both retail departments (and the Bulk Water order screen).
test.describe.configure({ mode: 'serial' });

const stamp = String(Date.now());
const code = `E2E-BL-${stamp.slice(-8)}`; // the customer code is limited to 20 characters; the teardown deactivates E2E-BL-%
const name = `E2E Hotel Baraf ${stamp.slice(-8)}`;
const lineInDb = async () => (await query('select business_line from customers where code = $1', [code]))[0]?.business_line;

async function openCustomers(page) {
  await loginOk(page, 'sales');
  await page.goto('/sales');
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByLabel('Search customers').fill(name);
}
async function setLine(page, label) {
  await openCustomers(page);
  const select = page.getByLabel(`Business line of ${name}`);
  await expect(select).toBeVisible(); // the search narrowed the list to this customer
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/customers\/\d+$/.test(r.url()), { timeout: 40_000 });
  await select.selectOption({ label });
  expect((await saved).status()).toBe(200); // the change reached the server before the Cashier looks
  await logout(page); // the next step signs in as the Cashier
}
async function cashierOpensSalesScreen(page) {
  await loginOk(page, 'cashier');
  await page.goto('/sales');
}
// What the Cashier is offered when searching this customer under a department: the real answer of the server, and the screen shows it
async function cashierSees(page, department) {
  await page.locator('.toolbar', { hasText: 'Department' }).locator('select').first().selectOption({ label: department });
  const answer = page.waitForResponse((r) => r.url().includes('/retail/customers/search'));
  await page.getByPlaceholder('Search by HNO, name, or phone…').fill(name);
  const offered = ((await (await answer).json()).data || []).some((c) => c.name === name);
  const dropdown = page.locator('.quick-search__dropdown');
  if (offered) await expect(dropdown.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  else await expect(dropdown.getByText('No customers found')).toBeVisible();
  return offered;
}

test('a Sales Manager creates a customer for the Ice business', async ({ page }) => {
  await loginOk(page, 'sales');
  await page.goto('/sales');
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByRole('button', { name: '+ New Customer' }).click();
  const form = page.locator('form.stacked-form');
  await form.locator('label', { hasText: /^Code/ }).locator('input').fill(code);
  await form.locator('label', { hasText: /^Name/ }).locator('input').fill(name);
  await form.locator('label', { hasText: 'Business line' }).locator('select').selectOption({ label: 'Ice' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect.poll(lineInDb, { timeout: 30_000 }).toBe('ice');
  await logout(page);
});

test('Ice: the Cashier finds it on the Ice screen and not on the Bottled Water screen', async ({ page }) => {
  await cashierOpensSalesScreen(page);
  expect(await cashierSees(page, 'Ice')).toBe(true);
  expect(await cashierSees(page, 'Bottled Water')).toBe(false);
});

test('moved to Bottled Water: found there, no longer on the Ice screen', async ({ page }) => {
  await setLine(page, 'Bottled Water');
  await expect.poll(lineInDb, { timeout: 30_000 }).toBe('bottled_water');
  await cashierOpensSalesScreen(page);
  expect(await cashierSees(page, 'Bottled Water')).toBe(true);
  expect(await cashierSees(page, 'Ice')).toBe(false);
});

test('Ice + Bottled Water: found on both retail screens', async ({ page }) => {
  await setLine(page, 'Ice + Bottled Water');
  await expect.poll(lineInDb, { timeout: 30_000 }).toBe('both');
  await cashierOpensSalesScreen(page);
  expect(await cashierSees(page, 'Ice')).toBe(true);
  expect(await cashierSees(page, 'Bottled Water')).toBe(true);
});

test('Bulk Water (tank / drum): hidden from both retail screens, offered on the Bulk Water order screen', async ({ page }) => {
  await setLine(page, 'Bulk Water (tank / drum)');
  await expect.poll(lineInDb, { timeout: 30_000 }).toBe('bulk_water');
  await cashierOpensSalesScreen(page);
  expect(await cashierSees(page, 'Ice')).toBe(false);
  expect(await cashierSees(page, 'Bottled Water')).toBe(false);
  await logout(page);
  await loginOk(page, 'sales');
  await page.goto('/sales');
  await page.getByRole('button', { name: 'Bulk Water Orders' }).click();
  await page.getByRole('button', { name: /New Order/ }).click();
  await page.getByLabel('Order customer').fill(name);
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
});

test('an inactive customer is no longer offered on the Bulk Water order screen', async ({ page }) => {
  await openCustomers(page);
  await page.getByLabel(`Business line of ${name}`).waitFor();
  const [c] = await query('select id from customers where code = $1', [code]);
  // the status select of the row (active / inactive / suspended / closed)
  const row = page.getByRole('row', { name: new RegExp(name) });
  await row.locator('select').nth(1).selectOption('inactive'); // 0 = business line, 1 = status
  await expect.poll(async () => (await query('select status from customers where id = $1', [c.id]))[0].status).toBe('inactive');
  await page.goto('/sales');
  await page.getByRole('button', { name: 'Bulk Water Orders' }).click();
  await page.getByRole('button', { name: /New Order/ }).click();
  await page.getByLabel('Order customer').fill(name);
  await expect(page.getByText(/No customers found|Searching/)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(name) })).toHaveCount(0);
});
