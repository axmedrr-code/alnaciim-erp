const { test, expect } = require('@playwright/test');
const { loginOk, query, email } = require('../lib/helpers');

// The Admin ticks the stores a Storekeeper is responsible for (Settings > Users), and the Storekeeper then works with all of them.
test.describe.configure({ mode: 'serial' });

test('the Admin ticks a second store for a Storekeeper, and unticks it again', async ({ page }) => {
  const who = email('store'); // a Storekeeper of the Raw Material store (E2E)
  const [u] = await query(`select id, full_name, assigned_warehouse_id from users where email = $1`, [who]);
  const [fg] = await query(`select id, name from warehouses where code = 'E2E-FG'`);
  try {
    await loginOk(page, 'admin');
    await page.goto('/settings');
    const group = page.getByRole('group', { name: `Stores of ${u.full_name}` });
    await expect(group).toBeVisible();
    const tick = group.getByLabel(`${fg.name} for ${u.full_name}`);
    await expect(tick).not.toBeChecked();
    const saved = page.waitForResponse((r) => r.url().includes(`/users/${u.id}`) && r.request().method() === 'PUT');
    await tick.click();
    expect((await saved).status()).toBe(200);
    await expect(tick).toBeChecked(); // after the save the list is read again
    await expect(page.getByRole('status')).toContainText(`${u.full_name} now works with:`);
    const rows = await query(`select warehouse_id from user_warehouses where user_id = $1`, [u.id]);
    expect(rows.map((r) => r.warehouse_id)).toEqual([fg.id]); // the main store stays, the ticked one is added
    const [after] = await query(`select assigned_warehouse_id from users where id = $1`, [u.id]);
    expect(after.assigned_warehouse_id).toBe(u.assigned_warehouse_id);
    // unticked again
    const saved2 = page.waitForResponse((r) => r.url().includes(`/users/${u.id}`) && r.request().method() === 'PUT');
    await page.getByRole('group', { name: `Stores of ${u.full_name}` }).getByLabel(`${fg.name} for ${u.full_name}`).click();
    expect((await saved2).status()).toBe(200);
    expect(await query(`select warehouse_id from user_warehouses where user_id = $1`, [u.id])).toHaveLength(0);
  } finally {
    await query(`delete from user_warehouses where user_id = $1`, [u.id]); // the test account goes back to its single store
  }
});
