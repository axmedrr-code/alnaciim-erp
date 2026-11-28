const { test, expect } = require('@playwright/test');
const { loginOk, fixtures, stockOf, query } = require('../lib/helpers');

// A purchase order walked through three people in the real UI, then received against the raw-material store:
// the Procurement Officer raises it, the Operation Manager authorizes and signs it (the officer cannot), the officer sends it
// to the supplier, and the Raw-Materials storekeeper records the goods receipt. Only ACCEPTED units enter stock; damaged and
// rejected units need a note and do not.
test.describe.configure({ mode: 'serial' });

const ORDERED = 100;
let po; // the PO number, read from the list after it is raised
const row = (page) => page.getByRole('row', { name: new RegExp(po) });
const tab = (page, name) => page.locator('.tabs button', { hasText: name });
const poStatus = async () => (await query('select status from purchase_orders where po_number = $1', [po]))[0].status;

test('the Procurement Officer raises a purchase order for the raw material', async ({ page }) => {
  const { supplier, preform } = fixtures();
  await loginOk(page, 'proc');
  await page.goto('/procurement');
  await page.getByRole('button', { name: '+ New Purchase Order' }).click();
  const form = page.locator('form.card');
  await form.locator('select').nth(0).selectOption({ label: 'E2E Supplier' });
  await form.locator('select').nth(1).selectOption({ label: 'E2E PET Preform' });
  await form.getByPlaceholder('Qty ordered').fill(String(ORDERED));
  await form.getByPlaceholder('Unit cost').fill('0.5');
  await form.getByRole('button', { name: 'Create PO' }).click();
  const [created] = await query('select po_number, status, total_amount from purchase_orders where supplier_id = $1 order by id desc limit 1', [supplier]);
  po = created.po_number;
  expect(created.status).toBe('pending_authorization');
  expect(Number(created.total_amount)).toBe(ORDERED * 0.5);
  await expect(row(page)).toContainText('pending_authorization');
  expect(preform).toBeTruthy();
});

test('goods cannot be received before the order is authorized and sent', async ({ page }) => {
  await loginOk(page, 'store');
  await page.goto('/procurement');
  await expect(row(page).getByRole('button', { name: 'Receive' })).toHaveCount(0);
});

test('the officer who raised it cannot authorize it', async ({ page }) => {
  await loginOk(page, 'proc');
  await page.goto('/procurement');
  await tab(page, 'PO Authorization').click();
  await expect(page.getByRole('button', { name: /Authorize/ })).toHaveCount(0);
  await expect(page.getByText('Waiting for your authorization')).toHaveCount(0); // that panel is for the Operation Manager
});

test('the Operation Manager reviews and authorizes it: the order is signed', async ({ page }) => {
  await loginOk(page, 'opm');
  await page.goto('/procurement');
  await tab(page, 'PO Authorization').click();
  await page.getByRole('row', { name: new RegExp(po) }).getByRole('button', { name: 'Review' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(po) })).toBeVisible();
  await page.getByRole('button', { name: /Authorize & sign/ }).click();
  await expect.poll(poStatus).toBe('authorized');
  await expect(page.locator('table', { hasText: 'Signature' }).locator('code').first()).toContainText('…'); // the signature hash is shown
});

test('the Procurement Officer sends the authorized order to the supplier', async ({ page }) => {
  await loginOk(page, 'proc');
  await page.goto('/procurement');
  await tab(page, 'PO Authorization').click();
  await page.getByRole('row', { name: new RegExp(po) }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: /Send to supplier/ }).click();
  await expect.poll(poStatus).toBe('sent');
});

test('the storekeeper receives part of the order: only the accepted units enter stock', async ({ page }) => {
  const { RM, preform } = fixtures();
  const before = await stockOf(preform, RM);
  await loginOk(page, 'store');
  await page.goto('/procurement');
  await row(page).getByRole('button', { name: 'Receive' }).click();
  const grn = page.locator('.card', { hasText: `Goods receipt against ${po}` });
  await grn.locator('select').selectOption({ label: 'E2E Raw Materials Store' });
  await grn.getByPlaceholder('Supplier delivery note #').fill('DN-E2E-1');
  const inputs = grn.locator('tbody tr').first().locator('input[type="number"]');
  await inputs.nth(0).fill('60'); // accepted
  await inputs.nth(1).fill('10'); // damaged
  await inputs.nth(2).fill('5'); // rejected
  await grn.locator('tbody tr').first().locator('input').last().fill('10 crushed, 5 wrong size');
  const [response] = await Promise.all([
    page.waitForResponse((r) => /purchase-orders\/\d+\/receive$/.test(r.url()), { timeout: 40_000 }),
    grn.getByRole('button', { name: 'Confirm goods receipt' }).click()
  ]);
  expect(response.status(), await response.text()).toBe(201);
  await expect.poll(() => stockOf(preform, RM)).toBe(before + 60); // 60 accepted only
  await expect.poll(poStatus).toBe('partially_received');
  // the goods receipt note recorded all three conditions, with the notes for the damaged and rejected units
  const lines = await query(`select gri.condition, gri.quantity_received q, gri.notes from goods_receipt_items gri
                             join goods_receipts gr on gr.id = gri.goods_receipt_id join purchase_orders po on po.id = gr.purchase_order_id
                             where po.po_number = $1 order by gri.condition`, [po]);
  expect(lines.map((l) => `${l.condition}:${Number(l.q)}`)).toEqual(['damaged:10', 'good:60', 'rejected:5']);
  expect(lines.find((l) => l.condition === 'damaged').notes).toContain('crushed');
});

test('the storekeeper cannot receive into a warehouse that is not their own', async ({ page }) => {
  const { FG, preform } = fixtures();
  const before = await stockOf(preform, FG);
  await loginOk(page, 'store');
  await page.goto('/procurement');
  await row(page).getByRole('button', { name: 'Receive' }).click();
  const grn = page.locator('.card', { hasText: `Goods receipt against ${po}` });
  await grn.locator('select').selectOption({ label: 'E2E Finished Goods Store' });
  await grn.locator('tbody tr').first().locator('input[type="number"]').nth(0).fill('10');
  await grn.getByRole('button', { name: 'Confirm goods receipt' }).click();
  await expect(grn.locator('.error-box')).toBeVisible();
  expect(await stockOf(preform, FG)).toBe(before);
  expect(await poStatus()).toBe('partially_received');
});

test('the rest is received and the order closes as received', async ({ page }) => {
  const { RM, preform } = fixtures();
  const before = await stockOf(preform, RM);
  await loginOk(page, 'store');
  await page.goto('/procurement');
  await row(page).getByRole('button', { name: 'Receive' }).click();
  const grn = page.locator('.card', { hasText: `Goods receipt against ${po}` });
  await grn.locator('select').selectOption({ label: 'E2E Raw Materials Store' });
  await grn.locator('tbody tr').first().locator('input[type="number"]').nth(0).fill('40'); // 60 + 40 = 100 ordered
  await grn.getByRole('button', { name: 'Confirm goods receipt' }).click();
  await expect.poll(poStatus).toBe('received');
  expect(await stockOf(preform, RM)).toBe(before + 40);
});
