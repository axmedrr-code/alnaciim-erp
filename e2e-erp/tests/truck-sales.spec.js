const { test, expect } = require('@playwright/test');
const { loginOk, logout, email, password, fixtures, stockOf, query } = require('../lib/helpers');

// The crew of a truck in the real app: the Sales Rep (and the Driver) register a customer, sell cartons from the truck for cash and on credit,
// and collect what a customer owes. They work only on the Truck Sales screen, with the list price, from their own truck.
test.describe.configure({ mode: 'serial' });

const PRICE = 25; // the list price of the E2E bottle (set by the global setup)
const walkIn = `E2E Walk-in ${String(Date.now()).slice(-8)}`;
const cargoWarehouse = async () => (await query(`select cargo_warehouse_id id from trucks where plate_number = 'E2E-TRK'`))[0]?.id;
const money = (n) => `$${Number(n).toFixed(2)}`;

test.beforeAll(async ({ request }) => {
  // the Storekeeper loads the truck (through the real API; the loading screen has its own spec)
  const { FG, bottle } = fixtures();
  const login = await request.post('/api/v1/auth/login', { data: { email: email('store2'), password: password('store2') } });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).data.token;
  const trucks = await (await request.get('/api/v1/trucks', { headers: { Authorization: `Bearer ${token}` } })).json();
  const truck = trucks.data.find((t) => t.plate_number === 'E2E-TRK');
  const load = await request.post('/api/v1/truck-cartons', { headers: { Authorization: `Bearer ${token}` }, data: { truck_id: truck.id, source_warehouse_id: FG, items: [{ product_id: bottle, quantity: 30 }] } });
  expect(load.status(), await load.text()).toBe(201);
});

test('the Sales Rep signs in and lands on Truck Sales with the truck, the crew and the cartons on it', async ({ page }) => {
  await loginOk(page, 'rep');
  await expect(page).toHaveURL(/\/truck-sales$/);
  await expect(page.getByRole('heading', { name: 'Truck Sales' })).toBeVisible();
  await expect(page.getByText(/Truck E2E-TRK/)).toBeVisible();
  await expect(page.getByText(/salesman E2E Sales Rep/)).toBeVisible();
  const stock = page.getByLabel('Cartons on the truck');
  await expect(stock).toContainText('E2E Bottled Water 1.5L');
  await expect(stock).toContainText(money(PRICE));
  await expect(page.locator('aside')).toHaveCount(0); // the minimal shell, no console menu
});

test('the Sales Rep registers a customer on the spot and sells cartons for cash at the list price', async ({ page }) => {
  const { bottle } = fixtures();
  const cargo = await cargoWarehouse();
  const before = await stockOf(bottle, cargo);
  await loginOk(page, 'rep');
  await page.getByRole('button', { name: '+ New customer' }).click();
  await page.getByLabel('New customer name').fill(walkIn);
  await page.getByRole('button', { name: 'Register customer' }).click();
  await expect(page.getByText(walkIn)).toBeVisible(); // registered and selected
  await page.getByLabel('Product', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Cartons', { exact: true }).fill('4');
  await expect(page.getByLabel('Total')).toHaveText(money(4 * PRICE));
  await page.getByRole('button', { name: 'Save cash sale' }).click();
  await expect(page.getByRole('status')).toContainText('Cash sale saved');
  await expect(page.getByRole('status')).toContainText(money(4 * PRICE));
  await expect.poll(() => stockOf(bottle, cargo), { timeout: 30_000 }).toBe(before - 4);
  const [c] = await query(`select business_line, credit_limit from customers where name = $1`, [walkIn]);
  expect(c.business_line).toBe('bottled_water');
  expect(Number(c.credit_limit)).toBe(0.01); // cash only until the Sales Manager sets a limit
});

test('a credit sale to the newly registered customer is refused until a credit limit is set', async ({ page }) => {
  await loginOk(page, 'rep');
  await page.getByLabel('Find a customer').fill(walkIn);
  await page.getByRole('button', { name: new RegExp(walkIn) }).click();
  await page.getByLabel('Product', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Cartons', { exact: true }).fill('2');
  await page.getByLabel('Credit', { exact: true }).check();
  await page.getByRole('button', { name: 'Save credit sale' }).click();
  await expect(page.getByRole('alert')).toContainText(/credit limit/);
});

test('the Driver of the truck sells on credit to a customer who has a credit account', async ({ page }) => {
  const { bottle } = fixtures();
  const cargo = await cargoWarehouse();
  const before = await stockOf(bottle, cargo);
  // each user finds only his own customers: the Sales Manager has given this customer to the driver
  const { cust } = fixtures();
  await query(`update customers set sales_rep_id = (select id from users where email = $1) where id = $2`, [email('drv'), cust]);
  await loginOk(page, 'drv');
  await page.getByRole('link', { name: 'Truck Sales' }).click();
  await page.getByLabel('Find a customer').fill('E2E Test Customer');
  await page.getByRole('button', { name: /E2E Test Customer/ }).click();
  await page.getByLabel('Product', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Cartons', { exact: true }).fill('3');
  await page.getByLabel('Credit', { exact: true }).check();
  await page.getByRole('button', { name: 'Save credit sale' }).click();
  await expect(page.getByRole('status')).toContainText('Credit sale saved');
  await expect.poll(() => stockOf(bottle, cargo), { timeout: 30_000 }).toBe(before - 3);
});

test('the Sales Rep collects part of what that customer owes', async ({ page }) => {
  const { cust } = fixtures();
  const paid = async () => Number((await query(`select coalesce(sum(p.amount),0) n from payments p join sales_orders so on so.id = p.sales_order_id where so.customer_id = $1 and p.voided_at is null`, [cust]))[0].n);
  const before = await paid();
  await loginOk(page, 'rep');
  await page.getByRole('tab', { name: 'Collect' }).click();
  await page.getByRole('button', { name: 'Collect from E2E Test Customer' }).click();
  await page.getByLabel('Amount from E2E Test Customer').fill('30');
  await page.getByRole('button', { name: 'Receive' }).click();
  await expect(page.getByRole('status')).toContainText('Collected $30.00');
  await expect(page.getByRole('status')).toContainText(/receipt HNO-TXN-/);
  await expect.poll(paid, { timeout: 30_000 }).toBe(before + 30);
});

test('Today shows the cash to hand over: cash sales of the truck plus the cash collected', async ({ page }) => {
  const [t] = await query(`select id from trucks where plate_number = 'E2E-TRK'`);
  const [s] = await query(`select coalesce(sum(total_amount) filter (where sale_type = 'cash'), 0) n from sales_orders where truck_id = $1 and order_date = current_date and status not in ('pending','cancelled','reversed')`, [t.id]);
  const [c] = await query(`select coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) n from payments p join sales_orders so on so.id = p.sales_order_id where so.truck_id = $1 and p.payment_date = current_date and p.voided_at is null and so.sale_type = 'credit'`, [t.id]);
  await loginOk(page, 'rep');
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.getByLabel('Cash to hand over')).toHaveText(money(Number(s.n) + Number(c.n)));
});

test('the crew cannot reach the console by typing the address', async ({ page }) => {
  await loginOk(page, 'rep');
  for (const path of ['/sales', '/finance', '/inventory']) {
    await page.goto(path);
    await expect(page.getByText('You do not have access to this page')).toBeVisible();
  }
});

test('other roles cannot reach Truck Sales', async ({ page }) => {
  await loginOk(page, 'cashier');
  await page.goto('/truck-sales');
  await expect(page.getByText('You do not have access to this page')).toBeVisible();
});

test('each user finds only his own customers, by name or by phone number', async ({ page }) => {
  await query(`update customers set phone = '+252 61 555 0199' where name = $1`, [walkIn]);
  await loginOk(page, 'rep');
  const find = page.getByLabel('Find a customer');
  await find.fill('E2E Test Customer'); // belongs to the driver
  await expect(page.getByText(/No customer of yours found/)).toBeVisible();
  await expect(page.getByRole('button', { name: /E2E Test Customer/ })).toHaveCount(0);
  await find.fill('61 555 0199'); // his own, found by the phone number written another way
  await expect(page.getByRole('button', { name: new RegExp(walkIn) })).toBeVisible();
  await find.fill(walkIn.slice(0, 12)); // and by name
  await expect(page.getByRole('button', { name: new RegExp(walkIn) })).toBeVisible();
});

test('the Sales Rep gives a discount on the sale, within the limit; over the limit is refused', async ({ page }) => {
  await loginOk(page, 'rep');
  await page.getByLabel('Find a customer').fill(walkIn);
  await page.getByRole('button', { name: new RegExp(walkIn) }).click();
  await page.getByLabel('Product', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Cartons', { exact: true }).fill('2'); // 2 x $25 = $50: up to $5.00 (10%)
  await expect(page.getByLabel('Discount')).toHaveAttribute('placeholder', 'Up to $5.00 (10%)');
  await page.getByLabel('Discount').fill('6');
  await expect(page.getByRole('alert')).toContainText('at most $5.00');
  await page.getByLabel('Discount').fill('4');
  await expect(page.getByLabel('Total')).toHaveText('$46.00');
  await page.getByRole('button', { name: 'Save cash sale' }).click();
  await expect(page.getByRole('status')).toContainText('Cash sale saved');
  await expect(page.getByRole('status')).toContainText('$46.00');
  const [o] = await query(`select so.total_amount, so.discount, (select sum(soi.discount) from sales_order_items soi where soi.sales_order_id = so.id) line_discount
                           from sales_orders so join customers c on c.id = so.customer_id where c.name = $1 order by so.id desc limit 1`, [walkIn]);
  expect(Number(o.total_amount)).toBe(46);
  expect(Number(o.discount)).toBe(0); // the discount is in the line
  expect(Number(o.line_discount)).toBe(4);
});
