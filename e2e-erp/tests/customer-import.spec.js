const { test, expect } = require('@playwright/test');
const { loginOk, query, email } = require('../lib/helpers');

// The Sales Manager imports a list of customers for one salesperson (a CSV here; Excel files are read the same way), and the customers become his.
test.describe.configure({ mode: 'serial' });

const stamp = String(Date.now()).slice(-7);
const HNO1 = `88${stamp}1`, HNO2 = `88${stamp}2`;

test('the Sales Manager imports a list for a Sales Rep; an HNO of another salesperson is reported, not taken', async ({ page }) => {
  const [rep] = await query(`select id, full_name from users where email = $1`, [email('rep')]);
  try {
    await loginOk(page, 'sales');
    await page.goto('/sales');
    await page.getByRole('button', { name: /Customers/ }).first().click();
    await page.getByRole('button', { name: 'Import from Excel' }).click();
    const form = page.getByRole('form', { name: 'Import customers' });
    await form.getByLabel('Salesperson').selectOption({ label: rep.full_name });
    const csv = `HNO,Name,Customer Phone,Guarantor Name,Tel,Status\n${HNO1},E2E Import Hargeysa ${stamp},061${stamp},,,Active\n${HNO2},E2E Import Burco ${stamp},061${stamp},,,Active\n`;
    await form.getByLabel('Excel file').setInputFiles({ name: 'dhubane.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await form.getByRole('button', { name: 'Import' }).click();
    const result = page.getByRole('status', { name: 'Import result' });
    await expect(result).toContainText(`2 row(s) for ${rep.full_name}: 2 new, 0 updated, 0 not imported`);
    const rows = await query(`select hno, sales_rep_id from customers where hno = any($1)`, [[HNO1, HNO2]]);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.sales_rep_id === rep.id)).toBe(true);

    // the same list again for another salesperson: the HNOs are taken, reported, and the owner does not change
    const [other] = await query(`select u.id, u.full_name from users u join roles r on r.id = u.role_id where r.name = 'Sales Rep' and u.is_active and u.id <> $1 order by u.id limit 1`, [rep.id]);
    if (other) {
      await form.getByLabel('Salesperson').selectOption({ label: other.full_name });
      await form.getByRole('button', { name: 'Import' }).click();
      await expect(result).toContainText('2 already belong to another salesperson');
      await expect(page.getByRole('table', { name: 'Rows not imported' })).toContainText(`belongs to another salesperson (${rep.full_name})`);
      const again = await query(`select sales_rep_id from customers where hno = any($1)`, [[HNO1, HNO2]]);
      expect(again.every((r) => r.sales_rep_id === rep.id)).toBe(true);
    }
  } finally {
    await query(`update customers set status = 'inactive', is_active = false where hno = any($1)`, [[HNO1, HNO2]]); // test customers go out of the lists
  }
});
