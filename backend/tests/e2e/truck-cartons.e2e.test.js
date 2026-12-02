// Truck cartons E2E: bottled water cartons on a truck. A Storekeeper loads a truck from the store, the cartons are sold from the truck
// through the ordinary Retail sale, and when the truck is back the Storekeeper sees what is left, counts it and receives it into the store.
// A missing carton is reported to Logistics as a shortage and stays counted on the truck (never silently written off).
const { start } = require('./harness');

(async () => {
  const { api, q, pool, U, rep, finish, gl, stock } = await start('tcr', [
    ['store', 'Storekeeper'], ['store2', 'Storekeeper'], ['de', 'Data Entry Operator'], ['cash', 'Cashier'], ['sales', 'Sales Manager'],
    ['rsup', 'Route Supervisor'], ['drv', 'Driver'], ['fin', 'Finance Officer']
  ]);
  const stamp = Date.now(); const sfx = String(stamp).slice(-7);
  const catId = async (n) => (await q('select id from categories where name=$1', [n]))[0].id;
  const BWC = await catId('Bottled Water'), ICEC = await catId('Ice Products');
  const mkWh = async (code, name) => (await q(`insert into warehouses (code, name, type) values ($1,$2,'finished_goods') on conflict (code) do update set is_active=true returning id`, [code, name]))[0].id;
  const FGW = await mkWh('TST-TCR-FG', 'TST truck store'), FGW2 = await mkWh('TST-TCR-FG2', 'TST other store');
  const mkP = async (sku, cat, name) => (await q(`insert into products (sku, name, category_id, product_type, unit, unit_price) values ($1,$2,$3,'finished_good','carton',20) returning id`, [`${sku}-${sfx}`, `${name} ${sfx}`, cat]))[0].id;
  const BOT = await mkP('TCRB', BWC, 'TST TCR Bottle'), ICE = await mkP('TCRI', ICEC, 'TST TCR Ice');
  const mkT = async (n) => (await q(`insert into trucks (plate_number, truck_code, status) values ($1,$2,'active') returning id`, [`TST-TCR-${n}-${sfx}`.slice(0, 20), `TST-TCR-${n}${sfx}`.slice(0, 20)]))[0].id;
  const T1 = await mkT('A'), T2 = await mkT('B');
  const CU = (await q(`insert into customers (code, name, hno, type, credit_limit, status) values ($1,$2,$3,'retail',0,'active') returning id`, [`TST-TCR-C${sfx}`.slice(0, 20), `TST TCR Customer ${sfx}`, `${810000 + (stamp % 90000)}`]))[0].id;
  await q('update users set assigned_warehouse_id=$1 where id=$2', [FGW, U.store.id]);
  await q('update users set assigned_warehouse_id=$1 where id=$2', [FGW2, U.store2.id]);
  const r0 = await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: FGW, movement_type: 'IN', quantity: 100, reference_type: 'adjustment' });
  rep('Setup: 100 cartons of bottled water in the store', r0.s === 201 && (await stock(BOT, FGW)) === 100, `[${r0.s}] ${r0.e}`);
  const cargoOf = async (truck) => (await q('select cargo_warehouse_id from trucks where id=$1', [truck]))[0].cargo_warehouse_id;
  const load = (who, body) => api(who, 'POST', '/truck-cartons', { truck_id: T1, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 40 }], ...body });
  const listOf = async (who, qs = '') => (await api(who, 'GET', `/truck-cartons${qs}`)).d || [];

  // ---------- who may load
  for (const who of ['cash', 'drv', 'fin', 'rsup', 'de', 'sales']) { const r = await load(who); rep(`${who}: cannot load a truck (403)`, r.s === 403, `[${r.s}]`); }
  let r = await load('store2'); rep('A Storekeeper of another store cannot load from this store (403)', r.s === 403, `[${r.s}] ${r.e}`);
  rep('...and nothing moved', (await stock(BOT, FGW)) === 100);
  r = await load('store', { items: [{ product_id: ICE, quantity: 5 }] }); rep('Only bottled water cartons can be loaded (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await load('store', { items: [{ product_id: BOT, quantity: 0 }] }); rep('A quantity of zero is refused (400)', r.s === 400);
  r = await load('store', { items: [{ product_id: BOT, quantity: -3 }] }); rep('A negative quantity is refused (400)', r.s === 400);
  r = await load('store', { items: [] }); rep('No products is refused (400)', r.s === 400);
  r = await load('store', { items: [{ product_id: BOT, quantity: 500 }] }); rep('Loading more than the store has is refused (400)', r.s === 400 && /Insufficient stock/.test(r.e || ''), `[${r.s}] ${r.e}`);
  rep('...and nothing moved', (await stock(BOT, FGW)) === 100);
  r = await load('store', { truck_id: 99999999 }); rep('An unknown truck is refused (404)', r.s === 404);
  r = await api('store', 'GET', `/truck-cartons/loadable?source_warehouse_id=${FGW}`); rep('The Storekeeper sees the bottled water of the own store to choose from', r.s === 200 && r.d.some((p) => p.id === BOT && p.stock === 100) && !r.d.some((p) => p.id === ICE));
  r = await api('store2', 'GET', `/truck-cartons/loadable?source_warehouse_id=${FGW}`); rep('...not another store\'s (403)', r.s === 403);

  // ---------- load 40, then 10 more
  r = await load('store'); const L1 = r.d || {};
  rep('The Storekeeper loads 40 cartons on truck 1', r.s === 201 && L1.status === 'loaded' && L1.items.length === 1 && L1.items[0].loaded === 40 && L1.items[0].on_truck === 40 && L1.items[0].sold === 0, `[${r.s}] ${r.e}`);
  const C1 = await cargoOf(T1);
  rep('The store gave 40 and the truck has its own stock place with 40', (await stock(BOT, FGW)) === 60 && C1 && (await stock(BOT, C1)) === 40);
  r = await load('store', { items: [{ product_id: BOT, quantity: 10 }] }); rep('Loading again adds to the same open load (50)', r.s === 201 && r.d.id === L1.id && r.d.items[0].loaded === 50 && (await stock(BOT, FGW)) === 50 && (await stock(BOT, C1)) === 50);
  r = await api('admin', 'POST', '/truck-cartons', { truck_id: T1, source_warehouse_id: FGW2, items: [{ product_id: BOT, quantity: 1 }] }); rep('Another store with no stock cannot load: refused, and the open load stays 50', r.s >= 400 && (await stock(BOT, C1)) === 50 && (await stock(BOT, FGW2)) === 0, `[${r.s}] ${r.e}`);

  // ---------- ice on the same truck: its own load, its own list, its own return (bottled water stays untouched)
  await api('admin', 'POST', '/inventory/movements', { product_id: ICE, warehouse_id: FGW, movement_type: 'IN', quantity: 100, reference_type: 'adjustment' });
  const iceLoad = (who, body) => api(who, 'POST', '/truck-cartons', { kind: 'ice', truck_id: T1, source_warehouse_id: FGW, items: [{ product_id: ICE, quantity: 30 }], ...body });
  r = await iceLoad('store', { kind: 'steam' }); rep('An unknown kind is refused (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await iceLoad('store', { items: [{ product_id: BOT, quantity: 5 }] }); rep('Only ice can be loaded as ice (400)', r.s === 400 && /Ice Products/.test(r.e || ''), `[${r.s}] ${r.e}`);
  for (const who of ['cash', 'drv', 'fin']) { r = await iceLoad(who); rep(`${who}: cannot load ice on a truck (403)`, r.s === 403, `[${r.s}]`); }
  r = await api('store', 'GET', `/truck-cartons/loadable?kind=ice&source_warehouse_id=${FGW}`); rep('The Storekeeper sees the ice of the store to choose from (not the bottled water)', r.s === 200 && r.d.some((p) => p.id === ICE) && !r.d.some((p) => p.id === BOT), `[${r.s}]`);
  r = await iceLoad('store'); const IL = r.d || {};
  rep('The Storekeeper loads 30 of ice on truck 1, which already carries bottled water', r.s === 201 && IL.kind === 'ice' && IL.status === 'loaded' && IL.items[0].loaded === 30 && IL.id !== L1.id, `[${r.s}] ${r.e}`);
  rep('The store gave 30 ice to the stock place of the truck', (await stock(ICE, FGW)) === 70 && (await stock(ICE, C1)) === 30);
  r = await iceLoad('store', { items: [{ product_id: ICE, quantity: 10 }] }); rep('Loading ice again adds to the open ice load (40)', r.s === 201 && r.d.id === IL.id && r.d.items[0].loaded === 40 && (await stock(ICE, C1)) === 40);
  let iceList = await listOf('store', '?kind=ice'); let bottleList = await listOf('store');
  rep('The ice list shows only the ice load, and the bottled water list only the bottled water load', iceList.some((x) => x.id === IL.id) && !iceList.some((x) => x.id === L1.id) && bottleList.some((x) => x.id === L1.id) && !bottleList.some((x) => x.id === IL.id));
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'ice', warehouse_id: C1, payment_type: 'cash', items: [{ product_id: ICE, quantity: 6, unit_price: 20 }] });
  rep('6 ice are sold from the truck on the Retail screen (as before)', r.s === 201, `[${r.s}] ${r.e}`);
  iceList = await listOf('store', '?kind=ice');
  rep('The ice load shows loaded 40, sold 6, on the truck 34', iceList.find((x) => x.id === IL.id).items[0].sold === 6 && iceList.find((x) => x.id === IL.id).items[0].on_truck === 34);
  rep('Bottled water on the truck is untouched (50)', (await stock(BOT, C1)) === 50 && (await listOf('store')).find((x) => x.id === L1.id).items[0].on_truck === 50);
  r = await api('store', 'POST', `/truck-cartons/${IL.id}/return`, { items: [{ product_id: ICE, counted_quantity: 30 }] });
  rep('The truck is received back for ice: 30 counted of 34, 4 missing, reported to Logistics as ice', r.s === 200 && (await stock(ICE, FGW)) === 90 && (await stock(ICE, C1)) === 4, `[${r.s}] ${r.e} store=${await stock(ICE, FGW)}`);
  rep('...the shortage says ice, not cartons', Number((await q(`select count(*) n from exceptions where type='shortage' and truck_id=$1 and description like 'Ice missing when truck%'`, [T1]))[0].n) === 1);
  r = await api('store', 'GET', '/truck-cartons/unresolved?kind=ice'); rep('The 4 ice not found stay counted on the truck (ice list)', r.s === 200 && r.d.some((u) => u.truck_id === T1 && u.product_id === ICE && u.quantity === 4), `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('store', 'GET', '/truck-cartons/unresolved'); rep('...and are not shown as missing cartons', r.s === 200 && !r.d.some((u) => u.product_id === ICE));
  rep('The bottled water load is still open after the ice came back', (await listOf('store')).some((x) => x.id === L1.id && x.status === 'loaded'));

  // a truck whose capacity is in liters is a tanker: cartons are not loaded on it
  const TTANK = await mkT('T');
  await q(`update trucks set capacity = 5000, capacity_unit = 'liters' where id = $1`, [TTANK]);
  r = await load('store', { truck_id: TTANK }); rep('A tanker (capacity in liters) cannot be loaded with cartons (409), nothing moves', r.s === 409 && /tanker/.test(r.e || '') && (await stock(BOT, FGW)) === 50, `[${r.s}] ${r.e}`);

  // ---------- capacity in cartons: the cartons on a truck against how many cartons the truck can carry
  let lo = (await listOf('store')).find((x) => x.id === L1.id);
  rep('The truck shows how many cartons are on it, and no capacity until one is set', lo.cartons_on_truck === 50 && lo.capacity_cartons === null && lo.over_capacity === false);
  await q(`update trucks set capacity = 100, capacity_unit = 'cartons' where id = $1`, [T1]);
  lo = (await listOf('store')).find((x) => x.id === L1.id);
  rep('With a capacity of 100 cartons, 50 is within it', lo.capacity_cartons === 100 && lo.cartons_on_truck === 50 && lo.over_capacity === false);
  await q(`update trucks set capacity = 40 where id = $1`, [T1]);
  lo = (await listOf('store')).find((x) => x.id === L1.id);
  rep('With a capacity of 40 cartons, 50 is over it (a warning, not a block)', lo.capacity_cartons === 40 && lo.over_capacity === true);
  await q(`update trucks set capacity = 1000, capacity_unit = 'liters' where id = $1`, [T1]);
  lo = (await listOf('store')).find((x) => x.id === L1.id);
  rep('A capacity given in liters (a tanker) is not compared with cartons', lo.capacity_cartons === null && lo.over_capacity === false);
  await q(`update trucks set capacity = null, capacity_unit = null where id = $1`, [T1]);

  // ---------- who sees what
  for (const who of ['store', 'de', 'rsup', 'sales', 'admin']) { const l = await listOf(who); rep(`${who}: sees the truck with 50 cartons on it`, l.some((x) => x.id === L1.id && x.items[0].on_truck === 50)); }
  rep('A Storekeeper of another store does not see it', !(await listOf('store2')).some((x) => x.id === L1.id));
  for (const who of ['cash', 'drv', 'fin']) { r = await api(who, 'GET', '/truck-cartons'); rep(`${who}: cannot read the truck loads (403)`, r.s === 403, `[${r.s}]`); }

  // ---------- a sale from the truck: the ordinary Retail sale, taking the cartons from the truck
  r = await api('cash', 'GET', '/retail/warehouses?department=bottled_water'); rep('The truck appears as a place to sell from on the Retail screen', r.s === 200 && r.d.some((w) => w.id === C1));
  r = await api('cash', 'GET', `/retail/products?department=bottled_water&warehouse_id=${C1}`); rep('...with the cartons on it', r.s === 200 && r.d.some((p) => p.id === BOT && Number(p.stock) === 50));
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C1, payment_type: 'cash', items: [{ product_id: BOT, quantity: 12, unit_price: 20 }] });
  rep('12 cartons are sold from the truck', r.s === 201, `[${r.s}] ${r.e}`);
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C1, payment_type: 'cash', items: [{ product_id: BOT, quantity: 500, unit_price: 20 }] });
  rep('More than the truck carries cannot be sold from it (400, with the item and the place named)', r.s === 400 && /Insufficient stock of .* in Truck .*requested 500, available 38/.test(r.e || ''), `[${r.s}] ${r.e}`);
  const l1 = (await listOf('store')).find((x) => x.id === L1.id);
  rep('The Storekeeper now sees: loaded 50, sold 12, on the truck 38', l1.items[0].loaded === 50 && l1.items[0].sold === 12 && l1.items[0].on_truck === 38, JSON.stringify(l1.items[0]));

  // ---------- receiving the truck back
  const back = (who, id, counted, extra = {}) => api(who, 'POST', `/truck-cartons/${id}/return`, { items: [{ product_id: BOT, counted_quantity: counted }], ...extra });
  for (const who of ['cash', 'de', 'rsup', 'drv']) { r = await back(who, L1.id, 38); rep(`${who}: cannot receive a truck back (403)`, r.s === 403, `[${r.s}]`); }
  r = await back('store2', L1.id, 38); rep('A Storekeeper of another store cannot receive it (403)', r.s === 403);
  r = await back('store', L1.id, 45); rep('Counting more than should be on the truck is refused (400, with the expected number)', r.s === 400 && /only 38 should be on the truck/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('store', 'POST', `/truck-cartons/${L1.id}/return`, { items: [] }); rep('A return without the counted cartons is refused (400)', r.s === 400);
  r = await back('store', L1.id, -1); rep('A negative count is refused (400)', r.s === 400);
  rep('...and nothing moved', (await stock(BOT, FGW)) === 50 && (await stock(BOT, C1)) === 38);
  r = await back('store', L1.id, 38, { notes: 'All cartons counted' });
  rep('The Storekeeper counts 38 and receives them: the load is returned, nothing is missing', r.s === 200 && r.d.status === 'returned' && r.d.items[0].sold === 12 && r.d.items[0].returned === 38 && r.d.items[0].short === 0 && r.d.shortages.length === 0, `[${r.s}] ${r.e}`);
  rep('The 38 cartons are back in the store (88) and the truck is empty', (await stock(BOT, FGW)) === 88 && (await stock(BOT, C1)) === 0);
  r = await back('store', L1.id, 38); rep('A truck cannot be received twice (409)', r.s === 409);
  rep('The returned load leaves the open list and shows under returned', !(await listOf('store')).some((x) => x.id === L1.id) && (await listOf('store', '?status=returned')).some((x) => x.id === L1.id));
  rep('No shortage of cartons was reported', Number((await q(`select count(*) n from exceptions where truck_id=$1 and type='shortage' and description like 'Cartons missing%'`, [T1]))[0].n) === 0);

  // ---------- a shortage: cartons are missing when the truck is back
  r = await api('store', 'POST', '/truck-cartons', { truck_id: T2, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 20 }] }); const L2 = r.d || {};
  rep('Truck 2 is loaded with 20 cartons', r.s === 201 && (await stock(BOT, FGW)) === 68, `[${r.s}] ${r.e}`);
  const C2 = await cargoOf(T2);
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C2, payment_type: 'cash', items: [{ product_id: BOT, quantity: 5, unit_price: 20 }] }); rep('5 cartons are sold from truck 2', r.s === 201, `[${r.s}] ${r.e}`);
  r = await back('store', L2.id, 11); rep('The Storekeeper counts 11 where 15 should be: 4 cartons are missing', r.s === 200 && r.d.items[0].short === 4 && r.d.items[0].returned === 11 && r.d.shortages.length === 1 && r.d.shortages[0].short === 4, `[${r.s}] ${r.e}`);
  rep('The 11 counted cartons are in the store (79); the 4 missing ones stay counted on the truck', (await stock(BOT, FGW)) === 79 && (await stock(BOT, C2)) === 4);
  r = await api('rsup', 'GET', '/logistics/exceptions?status=open&type=shortage'); rep('Logistics sees the shortage with the truck, the product and the number', r.s === 200 && r.d.some((e) => e.truck_id === T2 && Number(e.quantity) === 4 && /4 cartons/.test(e.description || '') && e.raised_by_name), `[${r.s}]`);
  r = await api('store', 'GET', '/truck-cartons/unresolved'); rep('The Storekeeper and Logistics can see the 4 cartons still counted on truck 2', r.s === 200 && r.d.some((x) => x.truck_id === T2 && x.quantity === 4));
  rep('...and truck 1 has nothing unresolved', !(r.d || []).some((x) => x.truck_id === T1));

  // ---------- the books
  rep('Cartons are all accounted for: 100 in total - 17 sold = store 79 + truck 2 holds 4', (await stock(BOT, FGW)) + (await stock(BOT, C1)) + (await stock(BOT, C2)) === 83);
  const audit = Number((await q(`select count(*) n from audit_logs where entity_type='truck_carton_load' and entity_id = any($1::int[])`, [[L1.id, L2.id]]))[0].n);
  rep('Loading and receiving are in the audit log', audit >= 4, `audit rows ${audit}`);
  rep('General ledger still balanced', await gl());
  r = await load('store'); rep('A returned truck can be loaded again (a new load)', r.s === 201 && r.d.id !== L1.id && r.d.items[0].loaded === 40, `[${r.s}] ${r.e}`);

  // ---------- ONE truck loaded from TWO stores in the same trip
  const T3 = await mkT('C'); const C3stock = async () => (await q('select quantity::float q from stock_levels where product_id=$1 and warehouse_id=(select cargo_warehouse_id from trucks where id=$2)', [BOT, T3]))[0];
  await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: FGW2, movement_type: 'IN', quantity: 30, reference_type: 'adjustment' });
  const fg1 = await stock(BOT, FGW); const fg2 = await stock(BOT, FGW2);
  r = await api('store', 'POST', '/truck-cartons', { truck_id: T3, source_warehouse_id: FGW, items: [{ product_id: BOT, quantity: 20 }] }); const L3 = r.d || {};
  rep('Truck 3 is loaded with 20 cartons from the first store', r.s === 201 && L3.items[0].loaded === 20, `[${r.s}] ${r.e}`);
  r = await api('store2', 'POST', '/truck-cartons', { truck_id: T3, source_warehouse_id: FGW2, items: [{ product_id: BOT, quantity: 30 }] });
  rep('The same open load takes 30 more from a SECOND store: one load, 50 cartons, two stores', r.s === 201 && r.d.id === L3.id && r.d.items[0].loaded === 50 && r.d.sources.length === 2 && r.d.sources[0].quantity === 20 && r.d.sources[1].quantity === 30, `[${r.s}] ${r.e} ${JSON.stringify(r.d && r.d.sources)}`);
  rep('...each store gave what it loaded (20 and 30) and the truck has 50', (await stock(BOT, FGW)) === fg1 - 20 && (await stock(BOT, FGW2)) === fg2 - 30 && (await C3stock()).q === 50);
  rep('Both Storekeepers see the load in their list', (await listOf('store')).some((x) => x.id === L3.id) && (await listOf('store2')).some((x) => x.id === L3.id));
  const C3 = await cargoOf(T3);
  r = await api('cash', 'POST', '/retail/sales', { customer_id: CU, department: 'bottled_water', warehouse_id: C3, payment_type: 'cash', items: [{ product_id: BOT, quantity: 10, unit_price: 20 }] }); rep('10 cartons are sold from truck 3', r.s === 201, `[${r.s}] ${r.e}`);
  r = await back('store2', L3.id, 35); rep('A Storekeeper of one of the stores counts 35 where 40 should be (5 missing)', r.s === 200 && r.d.items[0].returned === 35 && r.d.items[0].short === 5, `[${r.s}] ${r.e}`);
  rep('The 35 go back to the stores they came from, the LAST store first: the second store gets its 30 back, the first store 5', (await stock(BOT, FGW2)) === fg2 && (await stock(BOT, FGW)) === fg1 - 20 + 5 && (await C3stock()).q === 5);
  rep('An old single-store load is unchanged: its list still names its store', (await listOf('store', '?status=all')).find((x) => x.id === L1.id)?.sources?.length === 1);

  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
