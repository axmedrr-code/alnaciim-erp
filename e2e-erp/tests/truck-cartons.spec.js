const { test, expect } = require('@playwright/test');
const { loginOk, logout, fixtures, stockOf, query } = require('../lib/helpers');

// Bottled water on a truck, through the real screens: the Storekeeper loads the truck, the Cashier sells cartons from it, the Storekeeper sees
// what is left on the truck when it is back, counts it and receives it into the store; two missing cartons are reported to Logistics.
test.describe.configure({ mode: 'serial' });

const LOADED = 20, SOLD = 5, COUNTED = 13; // 15 should be left, 13 are counted: 2 are missing
const cargoWarehouse = async () => (await query(`select cargo_warehouse_id id from trucks where plate_number = 'E2E-TRK'`))[0]?.id;
const tab = (page) => page.getByRole('tab', { name: /Truck cartons/ });
const card = (page) => page.locator('.card', { hasText: 'Truck E2E-TRK' }).filter({ has: page.getByLabel('Cartons left on truck E2E-TRK') });

test('the Storekeeper loads cartons of bottled water on a truck', async ({ page }) => {
  const { FG, bottle } = fixtures();
  const before = await stockOf(bottle, FG);
  await loginOk(page, 'store2'); // the Finished Goods storekeeper
  await page.goto('/tanker-loading');
  await tab(page).click();
  await page.getByRole('button', { name: '+ Load cartons on a truck' }).click();
  const form = page.locator('form.stacked-form');
  const truckSelect = form.locator('select').first();
  // the option reads "E2E-TRK" or "E2E-TRK — <driver>" once the truck has a driver
  await truckSelect.selectOption(await truckSelect.locator('option', { hasText: 'E2E-TRK' }).first().getAttribute('value'));
  const product = form.getByLabel('Product');
  const option = product.locator('option', { hasText: 'E2E Bottled Water 1.5L' }); // bottled water with stock in this store
  await expect(option).toHaveCount(1);
  await product.selectOption(await option.getAttribute('value'));
  await form.getByLabel('Cartons').fill(String(LOADED));
  const done = page.waitForResponse((r) => r.url().endsWith('/truck-cartons') && r.request().method() === 'POST', { timeout: 40_000 });
  await form.getByRole('button', { name: 'Load the truck' }).click();
  expect((await done).status()).toBe(201);
  await expect(page.locator('.success-box')).toContainText('The truck is loaded');
  await expect(card(page).getByLabel('Cartons left on truck E2E-TRK')).toHaveText(String(LOADED));
  expect(await stockOf(bottle, FG)).toBe(before - LOADED); // taken out of the store
});

test('the Cashier sells cartons from the truck on the Retail sales screen', async ({ page }) => {
  const cargo = await cargoWarehouse();
  const before = await stockOf(fixtures().bottle, cargo);
  await loginOk(page, 'cashier');
  await page.goto('/sales');
  await page.getByPlaceholder('Search by HNO, name, or phone…').fill('990001');
  await page.getByRole('button', { name: /E2E Test Customer/ }).click();
  const form = page.locator('form.form-modern');
  await form.locator('select').nth(0).selectOption({ label: 'Truck E2E-TRK (cartons)' }); // the truck is a place to sell from
  const product = form.locator('select').nth(1);
  await expect(product.locator('option', { hasText: 'E2E Bottled Water 1.5L' })).toContainText(`in stock: ${LOADED}`);
  await product.selectOption(await product.locator('option', { hasText: 'E2E Bottled Water 1.5L' }).getAttribute('value'));
  await form.getByPlaceholder('Qty').fill(String(SOLD));
  await form.getByPlaceholder('Unit price').fill('2');
  await form.getByRole('button', { name: 'Complete Cash Sale' }).click();
  await expect(page.locator('.success-box')).toContainText(/Cash Invoice .* saved/);
  await expect.poll(() => stockOf(fixtures().bottle, cargo), { timeout: 30_000 }).toBe(before - SOLD);
});

test('the Storekeeper sees what is left on the truck: loaded, sold and on it now', async ({ page }) => {
  await loginOk(page, 'store2');
  await page.goto('/tanker-loading');
  await tab(page).click();
  await expect(card(page).getByLabel('Cartons left on truck E2E-TRK')).toHaveText(String(LOADED - SOLD));
  const table = page.getByRole('table', { name: 'Cartons of truck E2E-TRK' });
  await expect(table).toContainText('E2E Bottled Water 1.5L');
  await expect(table.locator('tbody tr').first().locator('td').nth(1)).toHaveText(String(LOADED)); // loaded
  await expect(table.locator('tbody tr').first().locator('td').nth(2)).toHaveText(String(SOLD)); // sold
  await expect(table.locator('tbody tr').first().locator('td').nth(3)).toHaveText(String(LOADED - SOLD)); // on the truck now
});

test('a Data Entry Operator sees the truck but cannot load or receive it', async ({ page }) => {
  await loginOk(page, 'de');
  await page.goto('/tanker-loading');
  await tab(page).click();
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('button', { name: /Load cartons/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Receive back…' })).toHaveCount(0);
});

test('the truck is back: the Storekeeper counts fewer cartons than expected and receives them; the missing ones are reported', async ({ page }) => {
  const { FG, bottle } = fixtures();
  const storeBefore = await stockOf(bottle, FG);
  const cargo = await cargoWarehouse();
  await loginOk(page, 'store2');
  await page.goto('/tanker-loading');
  await tab(page).click();
  await card(page).getByRole('button', { name: 'Receive back…' }).click();
  const form = page.getByRole('form', { name: 'Receive truck E2E-TRK' });
  await form.locator('input[type="number"]').fill(String(COUNTED));
  await expect(form.getByText(`${LOADED - SOLD - COUNTED} carton(s) are missing`)).toBeVisible();
  const done = page.waitForResponse((r) => /\/truck-cartons\/\d+\/return$/.test(r.url()), { timeout: 40_000 });
  await form.getByRole('button', { name: /Confirm and receive/ }).click();
  expect((await done).status()).toBe(200);
  await expect(page.locator('.success-box')).toContainText(`${LOADED - SOLD - COUNTED} carton(s) were not found`);
  expect(await stockOf(bottle, FG)).toBe(storeBefore + COUNTED); // only the counted cartons are back in the store
  expect(await stockOf(bottle, cargo)).toBe(LOADED - SOLD - COUNTED); // the missing ones stay counted on the truck
  // the truck left the open list, the received-back table shows the missing cartons, and the unresolved table shows them too
  await expect(page.getByLabel('Cartons left on truck E2E-TRK')).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Trucks received back' })).toContainText('E2E-TRK');
  await expect(page.getByRole('table', { name: 'Cartons still counted on a truck' })).toContainText(String(LOADED - SOLD - COUNTED));
  await logout(page);
});

test('Logistics sees the shortage on the truck', async ({ page }) => {
  await loginOk(page, 'rsup');
  await page.goto('/logistics');
  await page.locator('label', { hasText: 'Type' }).locator('select').selectOption('shortage');
  await expect(page.getByRole('row', { name: /Cartons missing when truck E2E-TRK came back/ }).first()).toBeVisible();
  const [e] = await query(`select type, quantity, status from exceptions where description like 'Cartons missing when truck E2E-TRK%' order by id desc limit 1`);
  expect(e.type).toBe('shortage');
  expect(Number(e.quantity)).toBe(LOADED - SOLD - COUNTED);
  expect(e.status).toBe('open');
});

test('ice: the Storekeeper loads it on the truck from the Ice tab, and receives back what is left, on its own', async ({ page, request }) => {
  const { FG } = fixtures();
  const sku = `E2E-ICE-${String(Date.now()).slice(-8)}`;
  const { email, password } = require('../lib/helpers');
  try {
    // an ice product with 50 in the store (stock put in through the real API, as the Admin)
    const cat = (await query(`select id from categories where name = 'Ice Products'`))[0].id;
    const ice = (await query(`insert into products (sku, name, category_id, product_type, unit, unit_price) values ($1, $2, $3, 'finished_good', 'pcs', 2) returning id`, [sku, `E2E Ice Block ${sku}`, cat]))[0].id;
    const login = await request.post('/api/v1/auth/login', { data: { email: email('admin'), password: password('admin') } });
    expect(login.ok()).toBeTruthy();
    const token = (await login.json()).data.token;
    const stockIn = await request.post('/api/v1/inventory/movements', { headers: { Authorization: `Bearer ${token}` }, data: { product_id: ice, warehouse_id: FG, movement_type: 'IN', quantity: 50, reference_type: 'adjustment' } });
    expect(stockIn.status(), await stockIn.text()).toBe(201);
    const cargo = await cargoWarehouse();

    await loginOk(page, 'store2'); // the Finished Goods storekeeper
    await page.goto('/tanker-loading');
    await page.getByRole('tab', { name: 'Ice', exact: true }).click();
    await page.getByRole('button', { name: '+ Load ice on a truck' }).click();
    const form = page.locator('form.stacked-form');
    const truck = form.locator('select').first();
    await truck.selectOption(await truck.locator('option', { hasText: 'E2E-TRK' }).first().getAttribute('value'));
    const product = form.getByLabel('Product');
    const option = product.locator('option', { hasText: sku });
    await expect(option).toHaveCount(1); // only ice is offered here
    await expect(product.locator('option', { hasText: 'E2E Bottled Water 1.5L' })).toHaveCount(0);
    await product.selectOption(await option.getAttribute('value'));
    await form.getByLabel('Quantity').fill('6');
    const done = page.waitForResponse((r) => r.url().includes('/truck-cartons') && r.request().method() === 'POST', { timeout: 40_000 });
    await form.getByRole('button', { name: 'Load the truck' }).click();
    expect((await done).status()).toBe(201);
    await expect(page.locator('.success-box')).toContainText('The truck is loaded');
    await expect(page.getByLabel('Ice left on truck E2E-TRK')).toHaveText('6');
    expect(await stockOf(ice, FG)).toBe(44);
    expect(await stockOf(ice, cargo)).toBe(6);

    // the bottled water tab does not show the ice
    await page.getByRole('tab', { name: /Truck cartons/ }).click();
    await expect(page.getByLabel('Ice left on truck E2E-TRK')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Ice', exact: true }).click();

    // received back: 5 counted of 6, one missing
    await page.getByRole('button', { name: 'Receive back…' }).click();
    await page.getByLabel(`Counted E2E Ice Block ${sku}`).fill('5');
    await expect(page.getByText(/1 unit\(s\) of ice are missing/)).toBeVisible();
    await page.getByRole('button', { name: /Confirm and receive/ }).click();
    await expect(page.locator('.success-box')).toContainText('1 unit(s) of ice were not found');
    expect(await stockOf(ice, FG)).toBe(49);
    const [e] = await query(`select type, quantity from exceptions where description like 'Ice missing when truck E2E-TRK%' order by id desc limit 1`);
    expect(e.type).toBe('shortage');
    expect(Number(e.quantity)).toBe(1);
  } finally {
    await query(`update products set is_active = false where sku = $1`, [sku]);
  }
});
