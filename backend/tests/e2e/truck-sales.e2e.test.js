// Truck Sales E2E: the crew of a truck (the Driver and the Sales Rep riding with it) register customers, sell cartons of bottled water
// from the truck as Cash or Credit, and collect the credit later. They can only sell what is on their own truck, at the list price,
// and collect only from customers they sold to from that truck.
const { start } = require('./harness');

(async () => {
  const { api, q, pool, U, rep, finish, gl, stock } = await start('tsl', [
    ['store', 'Storekeeper'], ['drv', 'Driver'], ['drv2', 'Driver'], ['rep', 'Sales Rep'], ['rep2', 'Sales Rep'], ['cash', 'Cashier'],
    ['sales', 'Sales Manager'], ['rsup', 'Route Supervisor'], ['fin', 'Finance Officer'], ['coll', 'Collector']
  ]);
  const stamp = Date.now(); const sfx = String(stamp).slice(-7);
  // these accounts are reused between runs: free them from the trucks of an earlier run
  await q('update trucks set assigned_driver_id = null where assigned_driver_id = any($1::int[])', [[U.drv.id, U.drv2.id]]);
  await q('update trucks set assigned_salesman_id = null where assigned_salesman_id = any($1::int[])', [[U.rep.id, U.rep2.id]]);
  const catId = async (n) => (await q('select id from categories where name=$1', [n]))[0].id;
  const BWC = await catId('Bottled Water'), ICEC = await catId('Ice Products');
  const FGW = (await q(`insert into warehouses (code, name, type) values ('TST-TSL-FG','TST truck sales store','finished_goods') on conflict (code) do update set is_active=true returning id`))[0].id;
  const mkP = async (sku, cat, name, price) => (await q(`insert into products (sku, name, category_id, product_type, unit, unit_price) values ($1,$2,$3,'finished_good','carton',$4) returning id`, [`${sku}-${sfx}`, `${name} ${sfx}`, cat, price]))[0].id;
  const BOT = await mkP('TSLB', BWC, 'TST TSL Bottle', 20), ICE = await mkP('TSLI', ICEC, 'TST TSL Ice', 9);
  const mkT = async (n) => (await q(`insert into trucks (plate_number, truck_code, status) values ($1,$2,'active') returning id`, [`TST-TSL-${n}-${sfx}`.slice(0, 20), `TST-TSL-${n}${sfx}`.slice(0, 20)]))[0].id;
  const T1 = await mkT('A'), T2 = await mkT('B'), T3 = await mkT('C');
  const mkC = async (n, extra = '', credit = 0) => (await q(`insert into customers (code, name, hno, type, credit_limit, status${extra ? ', business_line' : ''}) values ($1,$2,$3,'retail',$4,'active'${extra ? ',$5' : ''}) returning id`,
    extra ? [`TST-TSL-C${n}${sfx}`.slice(0, 20), `TST TSL Customer ${n} ${sfx}`, `${830000 + (stamp % 90000) + n}`, credit, extra] : [`TST-TSL-C${n}${sfx}`.slice(0, 20), `TST TSL Customer ${n} ${sfx}`, `${830000 + (stamp % 90000) + n}`, credit]))[0].id;
  const CU = await mkC(1), CU2 = await mkC(2), CICE = await mkC(3, 'ice'), CBULK = await mkC(4, 'bulk_water');
  const nameOf = async (id) => (await q('select name from customers where id=$1', [id]))[0].name;
  // a user finds only HIS customers (registered by him, given to him, or sold to): these three belong to the salesman
  await q('update customers set sales_rep_id = $1 where id = any($2::int[])', [U.rep.id, [CU, CICE, CBULK]]);
  await q(`update customers set phone = '+252 90-123 4567' where id = $1`, [CU]);
  await q('update users set assigned_warehouse_id=$1 where id=$2', [FGW, U.store.id]);
  let r = await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: FGW, movement_type: 'IN', quantity: 100, reference_type: 'adjustment' });
  rep('Setup: 100 cartons in the store', r.s === 201 && (await stock(BOT, FGW)) === 100);

  // ---------- who is on which truck
  r = await api('sales', 'PUT', `/trucks/${T1}`, { assigned_driver_id: U.drv.id, assigned_salesman_id: U.rep.id }); rep('The Sales Manager assigns the driver and the Sales Rep to truck 1', r.s === 200 && r.d.assigned_salesman_id === U.rep.id, `[${r.s}] ${r.e}`);
  r = await api('rsup', 'PUT', `/trucks/${T2}`, { assigned_driver_id: U.drv2.id }); rep('The Route Supervisor assigns the other driver to truck 2', r.s === 200, `[${r.s}] ${r.e}`);
  r = await api('sales', 'PUT', `/trucks/${T3}`, { assigned_salesman_id: U.rep.id }); rep('A Sales Rep cannot ride on two trucks (409)', r.s === 409, `[${r.s}] ${r.e}`);
  r = await api('sales', 'PUT', `/trucks/${T3}`, { assigned_salesman_id: U.drv2.id }); rep('Only a Sales Rep can be the salesman of a truck (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await api('cash', 'PUT', `/trucks/${T3}`, { assigned_salesman_id: U.rep2.id }); rep('A Cashier cannot assign a crew (403)', r.s === 403);
  // the lists to choose the crew from: active drivers and salesmen, for everyone who may assign a truck (the users list is Admin only)
  for (const who of ['sales', 'rsup', 'admin']) {
    r = await api(who, 'GET', '/trucks/crew');
    rep(`${who}: gets the active drivers and Sales Reps to choose from`, r.s === 200 && r.d.some((u) => u.id === U.drv.id && u.role_name === 'Driver') && r.d.some((u) => u.id === U.rep.id && u.role_name === 'Sales Rep') && r.d.every((u) => ['Driver', 'Sales Rep'].includes(u.role_name) && Object.keys(u).sort().join() === 'full_name,id,role_name'), `[${r.s}] ${r.e}`);
  }
  await q('update users set is_active = false where id = $1', [U.rep2.id]);
  r = await api('sales', 'GET', '/trucks/crew'); rep('A deactivated Sales Rep is not offered', r.s === 200 && !r.d.some((u) => u.id === U.rep2.id));
  await q('update users set is_active = true where id = $1', [U.rep2.id]);
  for (const who of ['cash', 'drv']) { r = await api(who, 'GET', '/trucks/crew'); rep(`${who}: cannot read the crew list (403)`, r.s === 403, `[${r.s}]`); }
  r = await api('store', 'POST', '/truck-cartons', { truck_id: T1, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 40 }] }); rep('The Storekeeper loads 40 cartons on truck 1', r.s === 201, `[${r.s}] ${r.e}`);
  const C1 = (await q('select cargo_warehouse_id from trucks where id=$1', [T1]))[0].cargo_warehouse_id;
  r = await api('store', 'POST', '/truck-cartons', { truck_id: T2, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 10 }] }); rep('...and 10 on truck 2', r.s === 201);
  const C2 = (await q('select cargo_warehouse_id from trucks where id=$1', [T2]))[0].cargo_warehouse_id;

  // ---------- my truck
  for (const who of ['drv', 'rep']) { r = await api(who, 'GET', '/truck-sales/my-truck'); rep(`${who}: sees truck 1 with the 40 cartons and the list price`, r.s === 200 && r.d.truck.id === T1 && r.d.stock.length === 1 && r.d.stock[0].quantity === 40 && r.d.stock[0].unit_price === 20, `[${r.s}] ${JSON.stringify(r.d).slice(0, 120)}`); }
  r = await api('rep2', 'GET', '/truck-sales/my-truck'); rep('A Sales Rep without a truck sees no truck', r.s === 200 && r.d.truck === null);
  for (const who of ['cash', 'fin', 'coll', 'store']) { r = await api(who, 'GET', '/truck-sales/my-truck'); rep(`${who}: has no Truck Sales (403)`, r.s === 403, `[${r.s}]`); }

  // ---------- the customer
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CU)).slice(0, 20))}`); rep('The salesman finds a customer by name', r.s === 200 && r.d.some((c) => c.id === CU), `[${r.s}]`);
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CICE)).slice(0, 20))}`); rep('An Ice customer is not offered (bottled water only)', r.s === 200 && !r.d.some((c) => c.id === CICE));
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CBULK)).slice(0, 20))}`); rep('A Bulk Water customer is not offered', r.s === 200 && !r.d.some((c) => c.id === CBULK));
  for (const [label, qs] of [['digits only', '901234567'], ['with spaces', '90 123 4567'], ['with the country code', '+252901234567'], ['a part of it', '1234567'], ['written with dashes', '90-123-4567']]) {
    r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent(qs)}`); rep(`The salesman finds a customer by phone number (${label})`, r.s === 200 && r.d.some((c) => c.id === CU), `[${r.s}] ${JSON.stringify(r.d)}`);
  }
  // the stored number is "+252 90-123 4567": "34" is not written together in it (the digits are, once spaces are ignored), "234" likewise
  // digits that are in the number only once the spaces and dashes are ignored, and not in the name of the customer (its random number could hold them)
  const cname = (await nameOf(CU)).toLowerCase();
  const two = ['34', '29', '01'].find((x) => !cname.includes(x)), three = ['234', '529', '901'].find((x) => !cname.includes(x));
  r = await api('rep', 'GET', `/truck-sales/customers?q=${two}`); rep('Two digits are too few to match a phone ignoring its spaces', r.s === 200 && !r.d.some((c) => c.id === CU));
  r = await api('rep', 'GET', `/truck-sales/customers?q=${three}`); rep('Three digits are enough', r.s === 200 && r.d.some((c) => c.id === CU));
  r = await api('drv', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CU)).slice(0, 20))}`); rep('The driver does not find the salesman\'s customer by name (each user sees only his own)', r.s === 200 && !r.d.some((c) => c.id === CU), `[${r.s}]`);
  r = await api('drv', 'GET', '/truck-sales/customers?q=901234567'); rep('...nor by phone number', r.s === 200 && !r.d.some((c) => c.id === CU));
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CU2)).slice(0, 20))}`); rep('A customer nobody owns is not found (he registers one, or the Sales Manager gives him one)', r.s === 200 && !r.d.some((c) => c.id === CU2));
  r = await api('rep', 'GET', '/truck-sales/customers?q=a'); rep('One letter does not search', r.s === 200 && r.d.length === 0);
  r = await api('rep2', 'GET', '/truck-sales/customers?q=TST TSL'); rep('Without a truck there is no customer search (403)', r.s === 403);
  const phone = `07${String(stamp).slice(-8)}`;
  r = await api('rep', 'POST', '/truck-sales/customers', { name: `TST Walk-in ${sfx}`, phone }); const NEW = r.d || {};
  rep('The salesman registers a new customer on the spot: bottled water, cash only until a limit is set', r.s === 201 && NEW.hno === null && /^CUST-/.test(NEW.code) && NEW.credit_limit === 0.01, `[${r.s}] ${r.e}`);
  rep('...with business line bottled water and an audit entry', (await q('select business_line from customers where id=$1', [NEW.id]))[0].business_line === 'bottled_water' && Number((await q(`select count(*) n from audit_logs where entity_type='customer' and entity_id=$1`, [NEW.id]))[0].n) >= 1);
  rep('...and the customer is his (sales_rep_id)', (await q('select sales_rep_id from customers where id=$1', [NEW.id]))[0].sales_rep_id === U.rep.id);
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent(`TST Walk-in ${sfx}`)}`); rep('The salesman finds the customer he registered', r.s === 200 && r.d.some((c) => c.id === NEW.id));
  r = await api('rep', 'GET', `/truck-sales/customers?q=${phone}`); rep('...by the phone number too', r.s === 200 && r.d.some((c) => c.id === NEW.id));
  r = await api('drv', 'GET', `/truck-sales/customers?q=${encodeURIComponent(`TST Walk-in ${sfx}`)}`); rep('The driver of the same truck does not find it', r.s === 200 && !r.d.some((c) => c.id === NEW.id));
  r = await api('drv', 'POST', '/truck-sales/customers', { name: `TST Other ${sfx}`, phone }); rep('The same phone number cannot be registered twice (409), and another seller\'s customer is not named', r.s === 409 && /another seller/.test(r.e || '') && !(r.e || '').includes(`TST Walk-in`), `[${r.s}] ${r.e}`);
  r = await api('rep', 'POST', '/truck-sales/customers', { name: `TST Again ${sfx}`, phone }); rep('The same seller is told to search for his own customer (409)', r.s === 409 && /search for the customer/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('drv', 'POST', '/truck-sales/customers', { name: 'x' }); rep('A name that is too short is refused (400)', r.s === 400);
  r = await api('cash', 'POST', '/truck-sales/customers', { name: `TST Cashier ${sfx}` }); rep('A Cashier cannot register through Truck Sales (403)', r.s === 403);

  // ---------- selling from the truck
  const sale = (who, body) => api(who, 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C1, payment_type: 'cash', items: [{ product_id: BOT, quantity: 5, unit_price: 1 }], ...body });
  r = await sale('rep'); const S1 = r.d || {};
  rep('A cash sale of 5 cartons from the truck is recorded at the LIST price (5 x 20), not the price sent', r.s === 201 && Number(S1.total_amount) === 100 && S1.sale_type === 'cash', `[${r.s}] ${r.e} ${S1.total_amount}`);
  rep('The sale is tied to the truck and the cartons left the truck (35)', (await q('select truck_id from sales_orders where id=$1', [S1.id]))[0].truck_id === T1 && (await stock(BOT, C1)) === 35);
  r = await sale('drv', { customer_id: NEW.id }); rep('The driver sells to the newly registered customer for cash too', r.s === 201, `[${r.s}] ${r.e}`);
  r = await sale('rep', { customer_id: NEW.id, payment_type: 'credit' }); rep('A credit sale to the new customer is refused until a credit limit is set (400)', r.s === 400 && /credit limit/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await sale('rep', { payment_type: 'credit', items: [{ product_id: BOT, quantity: 3 }] }); const S2 = r.d || {};
  rep('A credit sale of 3 cartons to a customer without a limit: 60 owed', r.s === 201 && S2.sale_type === 'credit' && Number(S2.total_amount) === 60, `[${r.s}] ${r.e}`);
  r = await sale('rep', { warehouse_id: FGW }); rep('The crew cannot sell from the store (403)', r.s === 403, `[${r.s}] ${r.e}`);
  r = await sale('rep', { warehouse_id: C2 }); rep('...nor from another truck (403)', r.s === 403);
  r = await sale('drv2', { warehouse_id: C1 }); rep('The other truck\'s driver cannot sell from truck 1 (403)', r.s === 403);
  r = await sale('rep', { department: 'ice', items: [{ product_id: ICE, quantity: 1 }] }); rep('Only bottled water is sold from a truck (400)', r.s === 400);
  r = await sale('rep', { discount: 50 }); rep('A discount over the limit (50% of the sale) is refused (400)', r.s === 400 && /more than 10%/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await sale('rep', { tax: 2 }); rep('No tax from the truck (400)', r.s === 400);
  r = await sale('rep', { items: [{ product_id: BOT, quantity: 500 }] }); rep('More than the truck carries is refused with the item, the truck and the numbers (400)', r.s === 400 && /Insufficient stock of .* in Truck .*requested 500, available 27/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await sale('rep', { customer_id: CICE }); rep('A customer of the Ice business is refused (400)', r.s === 400 && /registered as a Ice customer/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await sale('rep', { customer_id: CBULK }); rep('A Bulk Water customer is refused (400)', r.s === 400);
  r = await sale('cash', { warehouse_id: C1, items: [{ product_id: BOT, quantity: 5, unit_price: 20 }] }); rep('A Cashier can still sell from the truck on the Retail screen (as before)', r.s === 201);
  rep('Cartons on the truck: 40 - 5 - 5 - 3 - 5 = 22', (await stock(BOT, C1)) === 22);

  // a customer he has sold to is his too, and one the Sales Manager gives him
  r = await api('drv', 'GET', `/truck-sales/customers?q=${encodeURIComponent(`TST Walk-in ${sfx}`)}`); rep('The driver found the customer after selling to him (a customer sold to is his)', r.s === 200 && r.d.some((c) => c.id === NEW.id));
  await q('update customers set sales_rep_id = $1 where id = $2', [U.rep.id, CU2]);
  r = await api('rep', 'GET', `/truck-sales/customers?q=${encodeURIComponent((await nameOf(CU2)).slice(0, 20))}`); rep('A customer given to the salesman (sales rep set) is found', r.s === 200 && r.d.some((c) => c.id === CU2));

  // ---------- who owes, and collecting
  r = await api('drv', 'GET', '/truck-sales/debtors'); rep('The driver sees who owes for this truck (the credit customer, 60)', r.s === 200 && r.d.length === 1 && r.d[0].id === CU && r.d[0].owed === 60 && r.d[0].name === await nameOf(CU), `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('drv2', 'GET', '/truck-sales/debtors'); rep('Another truck sees none of them', r.s === 200 && r.d.length === 0);
  const collect = (who, body) => api(who, 'POST', '/billing/payments', { customer_id: CU, amount: 25, method: 'cash', department: 'bottled_water', ...body });
  r = await collect('rep'); rep('The salesman collects 25 in cash', r.s === 201, `[${r.s}] ${r.e}`);
  r = await api('rep', 'GET', '/truck-sales/debtors'); rep('Now 35 is owed', r.s === 200 && r.d[0].owed === 35);
  r = await collect('drv', { method: 'bank_transfer' }); rep('A truck collection is cash or mobile money only (400)', r.s === 400);
  r = await collect('drv', { department: 'ice' }); rep('A truck collection is for bottled water (400)', r.s === 400);
  r = await collect('drv', { department: undefined }); rep('...and the department is required (400)', r.s === 400);
  r = await collect('drv2'); rep('The other truck\'s driver cannot collect from this customer (403)', r.s === 403, `[${r.s}] ${r.e}`);
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU2, department: 'bottled_water', warehouse_id: FGW, payment_type: 'credit', items: [{ product_id: BOT, quantity: 2, unit_price: 20 }] }); rep('(a credit sale from the store by the Cashier)', r.s === 201, `[${r.s}] ${r.e}`);
  r = await collect('rep', { customer_id: CU2 }); rep('The salesman cannot collect from a customer sold to from the store (403)', r.s === 403, `[${r.s}] ${r.e}`);
  r = await collect('rep', { customer_id: NEW.id }); rep('...nor from one who owes nothing for this truck (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await collect('rep', { amount: 35, method: 'mobile_money' }); rep('The salesman collects the last 35 by mobile money', r.s === 201, `[${r.s}] ${r.e}`);
  r = await api('rep', 'GET', '/truck-sales/debtors'); rep('Nobody owes for this truck any more', r.s === 200 && r.d.length === 0);
  r = await collect('rep', { amount: 5 }); rep('Collecting again from a customer who owes nothing is refused (400)', r.s === 400);

  // ---------- today
  r = await api('rep', 'GET', '/truck-sales/today');
  rep('Today: cash sales 300, credit sales 60, collected 60 (25 cash + 35 mobile money), cash to hand over 325 (cash sales + cash collected), 4 invoices',
    r.s === 200 && r.d.credit_sales === 60 && r.d.collected === 60 && r.d.collected_cash === 25 && r.d.cash_sales === 300 && r.d.to_hand_over === 325 && r.d.invoices === 4,
    `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('drv', 'GET', '/truck-sales/today'); rep('The driver sees the same totals of the truck', r.s === 200 && r.d.cash_sales === 300);

  // ---------- the truck is received back and the books agree
  r = await api('store', 'POST', `/truck-cartons`, { truck_id: T1, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 1 }] }); rep('(the open load takes one more carton)', r.s === 201);
  const load = (await api('store', 'GET', '/truck-cartons')).d.find((l) => l.truck_id === T1);
  r = await api('store', 'POST', `/truck-cartons/${load.id}/return`, { items: [{ product_id: BOT, counted_quantity: 23 }] });
  rep('The Storekeeper receives back what is left (23) and the sold quantity matches the sales', r.s === 200 && r.d.items[0].sold === 18 && r.d.shortages.length === 0, `[${r.s}] ${r.e} ${JSON.stringify(r.d && r.d.items)}`);
  rep('General ledger still balanced', await gl());
  const bad = Number((await q(`select count(*) n from sales_orders where truck_id is not null and (select count(*) from payments where sales_order_id = sales_orders.id and amount < 0) > 0`))[0].n);
  rep('No negative payment on any truck sale', bad === 0);

  // ---------- a discount on the whole sale, up to 10% of the sale at the list price
  const meta = await api('rep', 'GET', '/truck-sales/my-truck'); rep('The screen is told the limit of the discount (10%)', meta.s === 200 && meta.d.max_discount_pct === 10, `[${meta.s}]`);
  await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: C1, movement_type: 'IN', quantity: 20, reference_type: 'adjustment' }); // the truck has cartons again
  const BOT2 = await mkP('TSLB2', BWC, 'TST TSL Bottle B', 15); // a second product on the truck (stock placed in the stock place of the truck)
  await api('admin', 'POST', '/inventory/movements', { product_id: BOT2, warehouse_id: C1, movement_type: 'IN', quantity: 10, reference_type: 'adjustment' });
  const stockBefore = await stock(BOT, C1);
  r = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 2 }], discount: 4.01 }); rep('4.01 of $40 (just over 10%) is refused (400)', r.s === 400 && /more than 10%/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 2 }], discount: -1 }); rep('A negative discount is refused (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 2 }], discount: 'abc' }); rep('A discount that is not a number is refused (400)', r.s === 400, `[${r.s}]`);
  r = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 2 }], tax: 1 }); rep('Tax is still refused from a truck (400)', r.s === 400, `[${r.s}]`);
  rep('...nothing was sold by the refusals', (await stock(BOT, C1)) === stockBefore);
  r = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 2 }], discount: 3 }); const DS = r.d || {};
  rep('A sale of 2 cartons ($40) with a discount of $3 is saved: total $37', r.s === 201 && Number(DS.total_amount) === 37, `[${r.s}] ${r.e}`);
  const ord = (await q('select discount, subtotal, total_amount, notes from sales_orders where id = $1', [DS.id]))[0];
  const lines = await q('select discount, subtotal from sales_order_items where sales_order_id = $1', [DS.id]);
  rep('The discount sits in the line, the order carries none, and the note says it', Number(ord.discount) === 0 && lines.length === 1 && Number(lines[0].discount) === 3 && Number(lines[0].subtotal) === 37 && /Truck discount \$3\.00/.test(ord.notes || ''), JSON.stringify([ord, lines]));
  rep('Two cartons left the truck', (await stock(BOT, C1)) === stockBefore - 2);
  const rp = await api('sales', 'GET', '/reports/sales'); const rl = (rp.d || []).filter((x) => x.customer_name && x.customer_name.includes('Customer 2'));
  rep('The Sales Report counts the sale after the discount ($37)', rp.s === 200 && rl.some((x) => Number(x.revenue) === 37), `[${rp.s}] ${JSON.stringify(rl)}`);
  // two products: the discount is spread over the lines and adds up exactly
  r = await sale('drv', { customer_id: CU2, items: [{ product_id: BOT, quantity: 1 }, { product_id: BOT2, quantity: 1 }], discount: 1.01 }); const DS2 = r.d || {};
  const lines2 = await q('select discount from sales_order_items where sales_order_id = $1 order by id', [DS2.id]);
  rep('A discount over two lines adds up to the amount given (to the cent)', r.s === 201 && Math.round(lines2.reduce((n, l) => n + Number(l.discount), 0) * 100) === 101, `[${r.s}] ${r.e} ${JSON.stringify(lines2)}`);
  const disc0 = await sale('rep', { customer_id: CU2, items: [{ product_id: BOT, quantity: 1 }], discount: 0 }); rep('A discount of 0 is an ordinary sale', disc0.s === 201 && Number(disc0.d.total_amount) === 20, `[${disc0.s}] ${disc0.e}`);

  // an opening balance (imported from the old list) of a customer of his is a debt he sees too
  await q(`insert into sales_orders (order_number, invoice_hno, customer_id, sale_type, status, payment_status, sales_rep_id, subtotal, total_amount, is_opening) values ($1,$2,$3,'credit','delivered','unpaid',$4,77,77,true)`, [`OB-TST-${sfx}`.slice(0, 30), `TST-OB-${sfx}`.slice(0, 30), CU2, U.rep.id]);
  r = await api('rep', 'GET', '/truck-sales/debtors'); rep('The opening balance of his customer (77) is in his debtors', r.s === 200 && r.d.some((d) => d.id === CU2 && d.owed >= 77), `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('drv2', 'GET', '/truck-sales/debtors'); rep('...and not in the debtors of another truck', r.s === 200 && !r.d.some((d) => d.id === CU2));

  // the salesman collects the opening balance of HIS customer (first, before the other invoices), the other truck's driver cannot
  const opn = (await q(`select id from sales_orders where customer_id = $1 and is_opening`, [CU2]))[0];
  r = await api('rep', 'POST', '/billing/payments', { customer_id: CU2, amount: 10, method: 'cash', department: 'bottled_water' });
  rep('The salesman collects 10 of the opening balance of his customer: applied to the opening invoice first, with a payment number', r.s === 201 && r.d.applied === 10 && r.d.payments[0].sales_order_id === opn.id && /^HNO-TXN-/.test(r.d.payments[0].transaction_hno || ''), `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  r = await api('drv2', 'POST', '/billing/payments', { customer_id: CU2, amount: 5, method: 'cash', department: 'bottled_water' }); rep('...the driver of another truck cannot (403)', r.s === 403, `[${r.s}] ${r.e}`);

  // ---------- the money the crew collects: the Sales Manager confirms, the Cashier checks where the money is, only then Finance gets the entry
  const owedOf = async () => ((await api('rep', 'GET', '/truck-sales/debtors')).d || []).find((d) => d.id === CU)?.owed;
  const entriesOf = async (payId) => q(`select je.id, a.code, jl.debit::float d from journal_entries je join journal_lines jl on jl.journal_entry_id = je.id join chart_of_accounts a on a.id = jl.account_id
                                       where je.reference_type = 'payment' and je.reference_id = $1 and jl.debit > 0`, [payId]);
  r = await sale('rep', { payment_type: 'credit', items: [{ product_id: BOT, quantity: 2 }] }); rep('(a credit sale from the truck, so the customer owes again)', r.s === 201, `[${r.s}] ${r.e}`);
  const owed0 = await owedOf();
  r = await collect('rep', { amount: 5, reference_number: `BK-${sfx}-1` }); const PA = (r.d && r.d.payments[0]) || {};
  rep('A collection by the salesman waits for the Sales Manager (pending_manager) and has NO accounting entry', r.s === 201 && PA.approval_status === 'pending_manager' && (await entriesOf(PA.id)).length === 0, `[${r.s}] ${r.e}`);
  rep('...but the customer already owes 5 less', (await owedOf()) === owed0 - 5);
  r = await api('sales', 'GET', '/billing/payment-approvals?stage=manager'); rep('The Sales Manager sees it, with the collector, the customer, the amount and the book number', r.s === 200 && r.d.some((x) => x.id === PA.id && x.amount === 5 && x.book_number === `BK-${sfx}-1` && x.collector_name), `[${r.s}]`);
  r = await api('cash', 'GET', '/billing/payment-approvals?stage=cashier'); rep('...the Cashier does not see it yet', r.s === 200 && !r.d.some((x) => x.id === PA.id));
  r = await api('rep', 'GET', '/billing/payment-approvals'); rep('The salesman cannot open the approvals (403)', r.s === 403);
  r = await api('cash', 'POST', '/billing/payment-approvals/confirm', { ids: [PA.id] }); rep('The Cashier cannot confirm for the Sales Manager (403)', r.s === 403);
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [PA.id], destination: 'cash' }); rep('The Cashier cannot approve before the Sales Manager confirmed (nothing approved)', r.s === 200 && r.d.approved === 0 && (await entriesOf(PA.id)).length === 0, `[${r.s}]`);
  r = await api('sales', 'POST', '/billing/payment-approvals/confirm', { ids: [PA.id] }); rep('The Sales Manager confirms it', r.s === 200 && r.d.confirmed === 1 && r.d.total === 5, `[${r.s}] ${r.e}`);
  rep('...it now waits for the Cashier, still no accounting entry', (await q('select approval_status from payments where id = $1', [PA.id]))[0].approval_status === 'pending_cashier' && (await entriesOf(PA.id)).length === 0);
  r = await api('sales', 'POST', '/billing/payment-approvals/approve', { ids: [PA.id], destination: 'cash' }); rep('The Sales Manager cannot approve for the Cashier (403)', r.s === 403);
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [PA.id] }); rep('The Cashier must say where the money is (400)', r.s === 400);
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [PA.id], destination: 'cash' }); rep('The Cashier checks the cash in hand and approves', r.s === 200 && r.d.approved === 1 && r.d.total === 5, `[${r.s}] ${r.e}`);
  let ent = await entriesOf(PA.id); rep('...NOW Finance gets the entry: debit the cash account (1000) for 5', ent.length === 1 && ent[0].code === '1000' && ent[0].d === 5, JSON.stringify(ent));
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [PA.id], destination: 'cash' }); rep('Approving again does nothing (no second entry)', r.s === 200 && r.d.approved === 0 && (await entriesOf(PA.id)).length === 1);

  // any bank / mobile money account of the books (each has its own account in the chart of accounts)
  let bank = (await q('select b.id, a.code from bank_accounts b join chart_of_accounts a on a.id = b.coa_account_id order by b.id limit 1'))[0];
  if (!bank) { const coa = (await q("select id from chart_of_accounts where code = '1010'"))[0].id; const nb = (await q("insert into bank_accounts (name, bank_name, account_number, coa_account_id) values (,'TST Bank',,) returning id", [`TST TSL Bank ${sfx}`, `TST${sfx}`, coa]))[0]; bank = { id: nb.id, code: '1010' }; }
  r = await api('cash', 'GET', '/billing/payment-destinations'); rep('The Cashier sees the places the money can be: cash and the bank / mobile money accounts', r.s === 200 && r.d.cash === true && r.d.bank_accounts.some((b) => b.id === bank.id), `[${r.s}]`);
  r = await collect('rep', { amount: 5, method: 'mobile_money' }); const PB = (r.d && r.d.payments[0]) || {};
  await api('sales', 'POST', '/billing/payment-approvals/confirm', { ids: [PB.id] });
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [PB.id], destination: 'bank', bank_account_id: bank.id });
  const PBrow = (await q('select method, bank_account_id, approval_status from payments where id = $1', [PB.id]))[0]; ent = await entriesOf(PB.id);
  rep('Mobile money that reached an account: approved to that account, still mobile money, debit the account of the bank', r.s === 200 && PBrow.approval_status === 'approved' && PBrow.method === 'mobile_money' && PBrow.bank_account_id === bank.id && ent.length === 1 && ent[0].code === bank.code, `[${r.s}] ${r.e} ${JSON.stringify([PBrow, ent])}`);

  const owed1 = await owedOf();
  r = await collect('rep', { amount: 5 }); const PC = (r.d && r.d.payments[0]) || {};
  r = await api('sales', 'POST', '/billing/payment-approvals/reject', { ids: [PC.id] }); rep('A rejection needs the reason (400)', r.s === 400);
  r = await api('rep', 'POST', '/billing/payment-approvals/reject', { ids: [PC.id], reason: 'no' }); rep('The salesman cannot reject (403)', r.s === 403);
  r = await api('sales', 'POST', '/billing/payment-approvals/reject', { ids: [PC.id], reason: 'The customer says he paid less' }); rep('The Sales Manager rejects it with the reason', r.s === 200 && r.d.rejected === 1, `[${r.s}] ${r.e}`);
  rep('...the payment is void, the customer owes the 5 again, and Finance was never touched', (await q('select voided_at from payments where id = $1', [PC.id]))[0].voided_at !== null && (await owedOf()) === owed1 && (await entriesOf(PC.id)).length === 0);
  r = await api('rep', 'GET', '/truck-sales/my-collections'); const mine = r.d || [];
  rep('The salesman sees what happened to each collection: approved, approved, rejected with the reason', r.s === 200 && mine.find((x) => x.id === PA.id)?.approval_status === 'approved' && mine.find((x) => x.id === PB.id)?.approval_status === 'approved' && mine.find((x) => x.id === PC.id)?.approval_status === 'rejected' && /paid less/.test(mine.find((x) => x.id === PC.id)?.reject_reason || ''), `[${r.s}]`);
  r = await api('drv2', 'GET', '/truck-sales/my-collections'); rep('...and only his own', r.s === 200 && !r.d.some((x) => [PA.id, PB.id, PC.id].includes(x.id)));
  r = await collect('rep', { amount: 5 }); const PD = (r.d && r.d.payments[0]) || {};
  await api('sales', 'POST', '/billing/payment-approvals/confirm', { ids: [PD.id] });
  r = await api('cash', 'POST', '/billing/payment-approvals/reject', { ids: [PD.id], reason: 'The money is not in the cash box' }); rep('The Cashier rejects what she cannot find (the money is not there)', r.s === 200 && r.d.rejected === 1 && (await entriesOf(PD.id)).length === 0, `[${r.s}] ${r.e}`);
  r = await api('sales', 'GET', '/billing/payment-approvals?stage=done'); rep('The history shows the approved and the rejected', r.s === 200 && r.d.some((x) => x.id === PA.id && x.approval_status === 'approved') && r.d.some((x) => x.id === PD.id && x.approval_status === 'rejected'), `[${r.s}]`);

  // ---------- a CASH SALE from the truck waits the same way: the cartons leave at once, the money (and its entry) after the two checks
  const revOf = async (payId) => q(`select a.code, jl.credit::float c from journal_entries je join journal_lines jl on jl.journal_entry_id = je.id join chart_of_accounts a on a.id = jl.account_id where je.reference_type = 'payment' and je.reference_id = $1 and jl.credit > 0`, [payId]);
  const orderEntries = async (orderId) => q(`select count(*)::int n from journal_entries where reference_type = 'sales_order' and reference_id = $1`, [orderId]);
  r = await sale('rep', { items: [{ product_id: BOT, quantity: 3 }] }); const CS = r.d || {};
  const csPay = (await q('select id, approval_status, amount::float a from payments where sales_order_id = $1', [CS.id]))[0] || {};
  rep('A cash sale by the salesman: invoice paid, cartons out, but the payment waits for the Sales Manager and Finance has NO entry', r.s === 201 && CS.payment_status === 'paid' && csPay.approval_status === 'pending_manager' && csPay.a === 60 && (await orderEntries(CS.id))[0].n === 0 && (await entriesOf(csPay.id)).length === 0, `[${r.s}] ${r.e} ${JSON.stringify(csPay)}`);
  r = await api('sales', 'GET', '/billing/payment-approvals?stage=manager'); rep('The Sales Manager sees it marked as a cash sale', r.s === 200 && r.d.some((x) => x.id === csPay.id && x.is_sale === true && x.amount === 60), `[${r.s}]`);
  r = await api('rep', 'GET', '/truck-sales/my-collections'); rep('...and the salesman sees it as waiting, as a sale', r.s === 200 && r.d.some((x) => x.id === csPay.id && x.is_sale === true && x.approval_status === 'pending_manager'));
  await api('sales', 'POST', '/billing/payment-approvals/confirm', { ids: [csPay.id] });
  r = await api('cash', 'POST', '/billing/payment-approvals/approve', { ids: [csPay.id], destination: 'bank', bank_account_id: bank.id });
  ent = await entriesOf(csPay.id); const rv = await revOf(csPay.id);
  rep('The Cashier approves it to a bank account: Finance books debit the account 60 against revenue (4000) 60', r.s === 200 && r.d.approved === 1 && ent.length === 1 && ent[0].code === bank.code && ent[0].d === 60 && rv.length === 1 && rv[0].code === '4000' && rv[0].c === 60, `[${r.s}] ${r.e} ${JSON.stringify([ent, rv])}`);
  r = await sale('rep', { items: [{ product_id: BOT, quantity: 1 }] }); const CS2 = r.d || {};
  const cs2Pay = (await q('select id from payments where sales_order_id = $1', [CS2.id]))[0];
  r = await api('sales', 'POST', '/billing/payment-approvals/reject', { ids: [cs2Pay.id], reason: 'He did not give the money' });
  const cs2 = (await q('select so.payment_status from sales_orders so where so.id = $1', [CS2.id]))[0]; const ent2 = await entriesOf(cs2Pay.id); const rv2 = await revOf(cs2Pay.id);
  rep('A rejected cash sale stays a sale: unpaid, the customer owes it, and Finance books it as a debt (receivable 1100 against revenue 4000)', r.s === 200 && cs2.payment_status === 'unpaid' && ent2.length === 1 && ent2[0].code === '1100' && ent2[0].d === 20 && rv2[0].code === '4000', `[${r.s}] ${r.e} ${JSON.stringify([cs2, ent2, rv2])}`);
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C1, payment_type: 'cash', items: [{ product_id: BOT, quantity: 1, unit_price: 20 }] });
  rep('A cash sale rung by the Cashier herself is not held (approved at once, entry at once)', r.s === 201 && (await q('select approval_status from payments where sales_order_id = $1', [r.d.id]))[0].approval_status === 'approved' && (await orderEntries(r.d.id))[0].n === 1, `[${r.s}] ${r.e}`);
  rep('The ledger is balanced', await gl());

  await q(`update sales_orders set status = 'cancelled' where order_number like 'OB-TST-%' and status <> 'cancelled'`); // the opening balances of this run do not stay in the lists of the next run

  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
