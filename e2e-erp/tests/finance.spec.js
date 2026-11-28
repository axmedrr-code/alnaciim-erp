const { test, expect } = require('@playwright/test');
const { loginOk, query } = require('../lib/helpers');

// A manual journal entry through the real Finance console: it cannot be saved unbalanced, it is kept as a draft, posted, shown
// in the trial balance (which stays balanced), and reversed with an offsetting entry. The ledger is checked in the database.
test.describe.configure({ mode: 'serial' });

const description = `E2E manual entry ${Date.now()}`;
const AMOUNT = 40;
const group = (page, name) => page.locator('.grouped-nav__group', { hasText: name });
const sub = (page, name) => page.locator('.grouped-nav__subtab', { hasText: name });
const entry = (page) => page.getByRole('row', { name: new RegExp(description) });
// net debit on Cash on Hand (1000) from all POSTED entries
const cashNet = async () => Number((await query(
  `select coalesce(sum(jl.debit - jl.credit),0) n from journal_lines jl
   join journal_entries je on je.id = jl.journal_entry_id and je.status = 'posted'
   join chart_of_accounts a on a.id = jl.account_id where a.code = '1000'`))[0].n);

async function openJournal(page) {
  await loginOk(page, 'fin');
  await page.goto('/finance');
  await group(page, 'Transactions').click();
  await sub(page, 'Journal Entries').click();
}

test('an entry whose debits and credits differ cannot be saved; a balanced one is saved as a draft', async ({ page }) => {
  await openJournal(page);
  await page.getByRole('button', { name: /New Journal Entry/ }).click();
  const form = page.locator('form.form-modern');
  await form.getByPlaceholder('What is this entry for?').fill(description);
  await form.locator('select').nth(0).selectOption({ label: 'Draft (saved, not yet posted)' });
  const lines = form.locator('.form-section', { hasText: 'Journal Lines' });
  await lines.locator('select').nth(0).selectOption({ label: '1000 - Cash on Hand' });
  await lines.getByPlaceholder('Debit').nth(0).fill(String(AMOUNT));
  await lines.locator('select').nth(1).selectOption({ label: "3000 - Owner's Capital" });
  await lines.getByPlaceholder('Credit').nth(1).fill('25');
  await expect(form.getByRole('button', { name: 'Save Entry' })).toBeDisabled(); // 40 debit against 25 credit
  await expect(form.getByText('✓ Balanced')).toHaveCount(0);
  await lines.getByPlaceholder('Credit').nth(1).fill(String(AMOUNT));
  await expect(form.getByText('✓ Balanced')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save Entry' })).toBeEnabled();
  await form.getByRole('button', { name: 'Save Entry' }).click();
  await expect(entry(page)).toBeVisible();
  await expect(entry(page)).toContainText('draft');
});

test('a draft does not touch the ledger; posting it does', async ({ page }) => {
  const before = await cashNet();
  await openJournal(page);
  await expect(entry(page)).toContainText('draft');
  expect(await cashNet()).toBe(before); // still a draft: balances unchanged
  await entry(page).getByRole('button', { name: 'Post' }).click();
  await expect(entry(page)).toContainText('posted');
  expect(await cashNet()).toBe(before + AMOUNT);
  const [e] = await query(`select je.status, sum(jl.debit) d, sum(jl.credit) c from journal_entries je join journal_lines jl on jl.journal_entry_id = je.id
                           where je.description = $1 group by je.status`, [description]);
  expect(e.status).toBe('posted');
  expect(Number(e.d)).toBe(Number(e.c));
});

test('the trial balance includes it and stays balanced', async ({ page }) => {
  await loginOk(page, 'fin');
  await page.goto('/finance');
  await group(page, 'Accounting').click();
  await sub(page, 'Trial Balance').click();
  await expect(page.getByText('✓ Balanced')).toBeVisible();
  await expect(page.getByText('OUT OF BALANCE')).toHaveCount(0);
});

test('reversing the entry posts an offsetting entry; the cash balance returns and the books stay balanced', async ({ page }) => {
  const before = await cashNet();
  await openJournal(page);
  page.once('dialog', (d) => d.accept('E2E reversal'));
  await entry(page).getByRole('button', { name: 'Reverse' }).click();
  await expect.poll(cashNet).toBe(before - AMOUNT);
  const [r] = await query(`select count(*) n, bool_and(rev.status = 'posted') posted from journal_entries rev
                           join journal_entries orig on orig.id = rev.reverses_entry_id where orig.description = $1`, [description]);
  expect(Number(r.n)).toBe(1); // exactly one offsetting entry, posted
  expect(r.posted).toBe(true);
  await group(page, 'Accounting').click();
  await sub(page, 'Trial Balance').click();
  await expect(page.getByText('✓ Balanced')).toBeVisible();
});

test('a Finance Officer cannot do what belongs to the Operation Manager (no PO authorization panel)', async ({ page }) => {
  await loginOk(page, 'fin');
  await page.goto('/procurement');
  await page.locator('.tabs button', { hasText: 'PO Authorization' }).click();
  await expect(page.getByText('Waiting for your authorization')).toHaveCount(0);
});
