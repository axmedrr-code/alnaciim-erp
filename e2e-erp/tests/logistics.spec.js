const { test, expect } = require('@playwright/test');
const { loginOk, query } = require('../lib/helpers');

// A logistics incident through two people in the real UI: a Data Entry Operator reports damaged goods, a Route Supervisor
// investigates and resolves it (both with a note), and the Data Entry Operator can report but not resolve.
test.describe.configure({ mode: 'serial' });
const description = `E2E damaged pallet ${Date.now()}`;
const incident = (page) => page.getByRole('row', { name: new RegExp(description) });
const statusFilter = (page) => page.locator('label', { hasText: 'Status' }).locator('select');

test('a Data Entry Operator reports damaged goods; the quantity and details are required', async ({ page }) => {
  await loginOk(page, 'de');
  await page.goto('/logistics');
  await expect(page.getByRole('heading', { name: 'Logistics Incidents' })).toBeVisible();
  const form = page.locator('form.form-modern');
  await form.getByRole('button', { name: 'Record Incident' }).click(); // empty: the browser refuses (required fields)
  await expect(incident(page)).toHaveCount(0);
  await form.locator('.form-field', { hasText: 'Quantity' }).locator('input').fill('12');
  await form.locator('textarea').fill(description);
  await form.getByRole('button', { name: 'Record Incident' }).click(); // damaged goods must name a route: the server refuses it
  await expect(page.getByRole('alert')).toContainText('Damaged goods must be linked to a route');
  await expect(incident(page)).toHaveCount(0);
  const routeSelect = form.locator('select').nth(1); // incident type, route, route stop
  await routeSelect.selectOption(await routeSelect.locator('option', { hasText: 'E2E-RT-1' }).getAttribute('value'));
  await form.getByRole('button', { name: 'Record Incident' }).click();
  await expect(incident(page)).toBeVisible();
  await expect(incident(page)).toContainText('Damaged Goods');
  await expect(incident(page)).toContainText('open');
});

test('the reporter can see the incident but has no Investigate or Resolve buttons', async ({ page }) => {
  await loginOk(page, 'de');
  await page.goto('/logistics');
  await expect(incident(page)).toBeVisible();
  await expect(incident(page).getByRole('button', { name: /Investigate|Resolve/ })).toHaveCount(0);
});

test('a Route Supervisor investigates, then resolves it; both notes are required and recorded', async ({ page }) => {
  await loginOk(page, 'rsup');
  await page.goto('/logistics');
  await expect(incident(page)).toBeVisible();
  page.once('dialog', (d) => d.accept('x')); // a note that is too short is refused
  await incident(page).getByRole('button', { name: 'Investigate' }).click();
  await expect(page.getByRole('alert')).toContainText(/at least 3 characters/);
  page.once('dialog', (d) => d.accept('Checked the pallet at the depot, 12 boxes crushed.'));
  await incident(page).getByRole('button', { name: 'Investigate' }).click();
  await statusFilter(page).selectOption('investigating');
  await expect(incident(page)).toContainText('investigating');
  page.once('dialog', (d) => d.accept('Damage accepted, writing off 12 boxes.'));
  await incident(page).getByRole('button', { name: 'Resolve' }).click();
  await statusFilter(page).selectOption('resolved');
  await expect(incident(page)).toContainText('resolved');
  const [row] = await query('select status, resolved_by, resolution_notes, investigation_notes from exceptions where description = $1', [description]);
  expect(row.status).toBe('resolved');
  expect(row.resolved_by).not.toBeNull();
  expect(row.resolution_notes).toContain('writing off');
  expect(row.investigation_notes).toContain('crushed');
});

test('a role outside the logistics group is refused the page', async ({ page }) => {
  await loginOk(page, 'cashier');
  await page.goto('/logistics');
  await expect(page.getByText('You do not have access to this page')).toBeVisible();
});
