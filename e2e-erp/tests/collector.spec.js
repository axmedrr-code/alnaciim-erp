const { test, expect } = require('@playwright/test');
const { loginOk, email, password, fixtures, query } = require('../lib/helpers');

// A Collector receives a customer's payment in the real UI. The customer's debt is created first through the real API by the
// Cashier (a credit invoice), so this spec does not depend on the other specs.
test.describe.configure({ mode: 'serial' });

let receipts = []; // the receipt numbers shown after the payment (one payment can be spread over several invoices)
const paid = async (cust) => Number((await query(
  `select coalesce(sum(p.amount),0) n from payments p join sales_orders so on so.id = p.sales_order_id
   where so.customer_id = $1 and p.voided_at is null`, [cust]))[0].n);

test.beforeAll(async ({ request }) => {
  const { cust, FG, bottle } = fixtures();
  const login = await request.post('/api/v1/auth/login', { data: { email: email('cashier'), password: password('cashier') } });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).data.token;
  const sale = await request.post('/api/v1/retail/sales', {
    headers: { Authorization: `Bearer ${token}` },
    data: { customer_id: cust, department: 'bottled_water', warehouse_id: FG, payment_type: 'credit', items: [{ product_id: bottle, quantity: 1, unit_price: 25 }] }
  });
  expect(sale.status(), await sale.text()).toBeLessThan(300);
});

async function openReceivePayment(page) {
  await loginOk(page, 'coll');
  await page.goto('/collections');
  await page.locator('.grouped-nav__subtab', { hasText: 'Receive Payment' }).click();
  await page.getByPlaceholder('Search by HNO, phone, or name…').fill('990001');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('row', { name: /E2E Test Customer/ }).getByRole('button', { name: 'Select' }).click();
  await expect(page.getByText('Outstanding Balance')).toBeVisible();
}

test('the Collector finds the customer by HNO and sees a balance owed', async ({ page }) => {
  await openReceivePayment(page);
  const balance = page.locator('.kpi-card', { hasText: 'Outstanding Balance' }).locator('.kpi-card__value');
  await expect(balance).not.toHaveText('$0.00');
});

test('an amount of zero is refused and nothing is recorded', async ({ page }) => {
  const { cust } = fixtures();
  const before = await paid(cust);
  await openReceivePayment(page);
  await page.locator('.form-field', { hasText: /^Amount/ }).locator('input').fill('0');
  await page.getByRole('button', { name: 'Save Payment' }).click();
  await expect(page.locator('.error-box')).toContainText(/greater than zero/);
  expect(await paid(cust)).toBe(before);
});

test('the Collector records a cash payment: a receipt is issued and the payment is saved against the customer', async ({ page }) => {
  const { cust } = fixtures();
  const before = await paid(cust);
  await openReceivePayment(page);
  const balanceBefore = Number((await page.locator('.kpi-card', { hasText: 'Outstanding Balance' }).locator('.kpi-card__value').innerText()).replace(/[$,]/g, ''));
  await page.locator('.form-field', { hasText: /^Amount/ }).locator('input').fill('7');
  await page.getByRole('button', { name: 'Save Payment' }).click();
  await expect(page.locator('.success-box')).toContainText(/Payment saved — receipt/);
  receipts = (await page.locator('.success-box').innerText()).match(/HNO-TXN-\d+/g) || [];
  expect(receipts.length).toBeGreaterThan(0);
  await expect.poll(() => paid(cust)).toBe(before + 7);
  // the balance shown is refreshed from the server
  const balanceAfter = page.locator('.kpi-card', { hasText: 'Outstanding Balance' }).locator('.kpi-card__value');
  await expect(balanceAfter).toHaveText(`$${(balanceBefore - 7).toFixed(2)}`);
});

test('the payment appears in Payment History with its receipt number', async ({ page }) => {
  await loginOk(page, 'coll');
  await page.goto('/collections');
  await page.locator('.grouped-nav__subtab', { hasText: 'Payment History' }).click();
  expect(receipts.length).toBeGreaterThan(0);
  let total = 0;
  for (const receipt of receipts) {
    const row = page.getByRole('row', { name: new RegExp(receipt) });
    await expect(row).toContainText('E2E Test Customer');
    await expect(row).toContainText('E2E Collector');
    total += Number((await row.locator('td').nth(5).innerText()).replace(/[$,]/g, '')); // DATE, RECEIPT NO, CUSTOMER, DEPARTMENT, COLLECTOR, AMOUNT
  }
  expect(total).toBe(7); // the receipts add up to the amount that was paid
});

test('a Collector cannot reach the Finance console', async ({ page }) => {
  await loginOk(page, 'coll');
  await page.goto('/finance');
  await expect(page.getByText('You do not have access to this page')).toBeVisible();
});
