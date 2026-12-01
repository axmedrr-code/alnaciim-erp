// Storekeeper team lead E2E: a Storekeeper can lead a team of other Storekeepers; he works with his own store and the stores of his people
// (stock, movements, truck loads), never with a store outside his team; his people keep their own store only; one level, rules on who can lead.
const { start } = require('./harness');

(async () => {
  const { api, q, U, rep, finish, stock } = await start('tld', [
    ['lead', 'Storekeeper'], ['m1', 'Storekeeper'], ['m2', 'Storekeeper'], ['other', 'Storekeeper'], ['cash', 'Cashier'], ['sales', 'Sales Manager']
  ]);
  const stamp = Date.now(); const sfx = String(stamp).slice(-7);
  const mkWh = async (code, name) => (await q(`insert into warehouses (code, name, type) values ($1,$2,'finished_goods') on conflict (code) do update set is_active=true returning id`, [code, name]))[0].id;
  const S1 = await mkWh('TST-TLD-1', 'TST team lead store'), S2 = await mkWh('TST-TLD-2', 'TST team store 2'), S3 = await mkWh('TST-TLD-3', 'TST team store 3'), S4 = await mkWh('TST-TLD-4', 'TST other store');
  const cat = (await q(`select id from categories where name = 'Bottled Water'`))[0].id;
  const BOT = (await q(`insert into products (sku, name, category_id, product_type, unit, unit_price) values ($1,$2,$3,'finished_good','carton',20) returning id`, [`TLDB-${sfx}`, `TST TLD Bottle ${sfx}`, cat]))[0].id;
  const T1 = (await q(`insert into trucks (plate_number, truck_code, status) values ($1,$2,'active') returning id`, [`TST-TLD-${sfx}`.slice(0, 20), `TLD${sfx}`]))[0].id;
  // every user starts alone, with a store of his own; no team of an earlier run is left
  // (through the API, so the server drops what it remembers of each user)
  for (const u of [U.lead, U.m1, U.m2, U.other]) await api('admin', 'PUT', `/users/${u.id}`, { supervisor_id: null, is_active: true });
  for (const [u, w] of [[U.lead, S1], [U.m1, S2], [U.m2, S3], [U.other, S4]]) await api('admin', 'PUT', `/users/${u.id}`, { assigned_warehouse_id: w });
  for (const w of [S1, S2, S3, S4]) await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: w, movement_type: 'IN', quantity: 100, reference_type: 'adjustment' });
  rep('Setup: 100 cartons in each of the four stores', (await stock(BOT, S1)) === 100 && (await stock(BOT, S4)) === 100);
  const stockSeen = async (who) => ((await api(who, 'GET', `/inventory/stock-levels?product_id=${BOT}`)).d || []).map((s) => s.warehouse_id).sort((a, b) => a - b);

  // ---------- before the team: every Storekeeper sees his own store only
  rep('Without a team the lead sees only his own store', JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1]));
  let r = await api('lead', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S2, movement_type: 'IN', quantity: 1, reference_type: 'adjustment' });
  rep('...and cannot record a movement in the store of another Storekeeper (403)', r.s === 403, `[${r.s}]`);

  // ---------- who can be a team lead, and who can be in a team
  r = await api('sales', 'PUT', `/users/${U.m1.id}`, { supervisor_id: U.lead.id }); rep('Only the Admin sets a team lead (403)', r.s === 403, `[${r.s}]`);
  r = await api('admin', 'PUT', `/users/${U.lead.id}`, { supervisor_id: U.lead.id }); rep('A person cannot lead himself (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.cash.id}`, { supervisor_id: U.lead.id }); rep('Only a Storekeeper can be in a team (400)', r.s === 400 && /Storekeeper/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.m1.id}`, { supervisor_id: U.cash.id }); rep('The team lead must be a Storekeeper (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.m1.id}`, { supervisor_id: 99999999 }); rep('An unknown team lead is refused (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.m1.id}`, { supervisor_id: U.lead.id }); rep('The Admin puts the first person in the team of the lead', r.s === 200 && r.d.supervisor_id === U.lead.id, `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.m2.id}`, { supervisor_id: U.lead.id }); rep('...and the second', r.s === 200 && r.d.supervisor_id === U.lead.id, `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.other.id}`, { supervisor_id: U.m1.id }); rep('A person of a team cannot lead (one level) (400)', r.s === 400 && /one level/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.lead.id}`, { supervisor_id: U.other.id }); rep('A team lead cannot be put in another team (400)', r.s === 400 && /leads a team/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('admin', 'GET', '/users'); const m1row = (r.d || []).find((u) => u.id === U.m1.id);
  rep('The users list says who the lead of each person is', r.s === 200 && m1row && m1row.supervisor_id === U.lead.id && typeof m1row.supervisor_name === 'string' && m1row.supervisor_name.length > 0, `[${r.s}] ${JSON.stringify(m1row && [m1row.supervisor_id, m1row.supervisor_name])}`);

  // ---------- the lead works with the stores of his team
  rep('The lead now sees the stock of his own store and of the stores of his two people, not of the other store', JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1, S2, S3].sort((a, b) => a - b)));
  rep('A person of the team still sees only his own store', JSON.stringify(await stockSeen('m1')) === JSON.stringify([S2]));
  r = await api('lead', 'GET', `/inventory/stock-levels?warehouse_id=${S3}&product_id=${BOT}`); rep('The lead can ask for the store of one of his people', r.s === 200 && r.d.length === 1 && r.d[0].warehouse_id === S3);
  r = await api('lead', 'GET', `/inventory/stock-levels?warehouse_id=${S4}&product_id=${BOT}`); rep('...but not for a store outside his team (403)', r.s === 403, `[${r.s}]`);
  r = await api('lead', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S2, movement_type: 'IN', quantity: 5, reference_type: 'adjustment' }); rep('The lead records a movement in the store of one of his people', r.s === 201 && (await stock(BOT, S2)) === 105, `[${r.s}] ${r.e}`);
  r = await api('lead', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S4, movement_type: 'IN', quantity: 5, reference_type: 'adjustment' }); rep('...not in a store outside his team (403), nothing moved', r.s === 403 && (await stock(BOT, S4)) === 100, `[${r.s}]`);
  r = await api('m1', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S1, movement_type: 'IN', quantity: 5, reference_type: 'adjustment' }); rep('A person of the team cannot work in the store of his lead (403)', r.s === 403 && (await stock(BOT, S1)) === 100, `[${r.s}]`);
  r = await api('lead', 'POST', '/inventory/transfer', { product_id: BOT, from_warehouse_id: S2, to_warehouse_id: S3, quantity: 1 }); rep('Moving stock between two stores stays for a manager, also for the lead (403)', r.s === 403 && /inter-warehouse/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('lead', 'GET', '/inventory/low-stock'); rep('The low-stock list is scoped to the stores of the team (no error)', r.s === 200, `[${r.s}]`);

  // ---------- trucks: the lead loads from the store of one of his people; each sees his own part
  r = await api('lead', 'POST', '/truck-cartons', { truck_id: T1, source_warehouse_id: S3, items: [{ product_id: BOT, quantity: 12 }] }); const L = r.d || {};
  rep('The lead loads a truck from the store of one of his people', r.s === 201 && L.source_warehouse_id === S3 && (await stock(BOT, S3)) === 88, `[${r.s}] ${r.e}`);
  r = await api('lead', 'POST', '/truck-cartons', { truck_id: T1, source_warehouse_id: S4, items: [{ product_id: BOT, quantity: 1 }] }); rep('...not from a store outside the team (403)', r.s === 403, `[${r.s}]`);
  const loadsOf = async (who) => ((await api(who, 'GET', '/truck-cartons')).d || []).map((l) => l.id);
  rep('The lead sees the load; the person whose store it came from sees it too; the others do not', (await loadsOf('lead')).includes(L.id) && (await loadsOf('m2')).includes(L.id) && !(await loadsOf('m1')).includes(L.id) && !(await loadsOf('other')).includes(L.id));
  r = await api('lead', 'POST', `/truck-cartons/${L.id}/return`, { items: [{ product_id: BOT, counted_quantity: 12 }] }); rep('The lead receives the truck back into the store it came from', r.s === 200 && (await stock(BOT, S3)) === 100, `[${r.s}] ${r.e}`);

  // ---------- the identity of the lead tells his stores
  const me = await api('lead', 'GET', '/auth/me');
  rep('/auth/me of the lead lists his stores (his own and the team)', me.s === 200 && JSON.stringify([...me.d.warehouseIds].sort((x, y) => x - y)) === JSON.stringify([S1, S2, S3].sort((x, y) => x - y)), `[${me.s}] ${JSON.stringify(me.d && me.d.warehouseIds)}`);
  const me1 = await api('m1', 'GET', '/auth/me');
  rep('...and a person of the team lists only his own', me1.s === 200 && JSON.stringify(me1.d.warehouseIds) === JSON.stringify([S2]), `[${me1.s}] ${JSON.stringify(me1.d && me1.d.warehouseIds)}`);

  // ---------- the team changes: the effect is at once
  r = await api('admin', 'PUT', `/users/${U.m2.id}`, { supervisor_id: null }); rep('The Admin takes a person out of the team', r.s === 200 && r.d.supervisor_id === null, `[${r.s}] ${r.e}`);
  r = await api('lead', 'GET', `/inventory/stock-levels?warehouse_id=${S3}&product_id=${BOT}`); rep('...and the lead loses his store at once (403)', r.s === 403, `[${r.s}]`);
  r = await api('admin', 'PUT', `/users/${U.m2.id}`, { supervisor_id: U.lead.id }); await api('admin', 'PUT', `/users/${U.m2.id}`, { is_active: false });
  rep('A person who is deactivated takes his store out of the team', JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1, S2].sort((a, b) => a - b)));
  await api('admin', 'PUT', `/users/${U.m2.id}`, { is_active: true });
  r = await api('admin', 'PUT', `/users/${U.m1.id}`, { assigned_warehouse_id: S4 });
  rep('A person who is moved to another store takes the new store into the team', JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1, S3, S4].sort((a, b) => a - b)) || JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1, S4].sort((a, b) => a - b)), JSON.stringify(await stockSeen('lead')));
  // cleanup of the team (the accounts are reused)
  await api('admin', 'PUT', `/users/${U.m1.id}`, { supervisor_id: null }); await api('admin', 'PUT', `/users/${U.m2.id}`, { supervisor_id: null });
  rep('With the team dissolved the lead is alone again', JSON.stringify(await stockSeen('lead')) === JSON.stringify([S1]));

  // ---------- ticking several stores for one Storekeeper (no team needed)
  const stores = async (who) => ((await api(who, 'GET', '/auth/me')).d.warehouseIds || []).slice().sort((x, y) => x - y);
  r = await api('cash', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S4, S1] }); rep('Only the Admin ticks the stores of a person (403)', r.s === 403, `[${r.s}]`);
  r = await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S4, S1, S2] });
  rep('The Admin ticks three stores: the main store stays, the others are added', r.s === 200 && r.d.assigned_warehouse_id === S4 && [...r.d.warehouse_ids].sort((x, y) => x - y).join() === [S1, S2, S4].sort((x, y) => x - y).join(), `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  rep('...he works with all three at once (/auth/me and the stock he sees)', JSON.stringify(await stores('other')) === JSON.stringify([S1, S2, S4].sort((x, y) => x - y)) && JSON.stringify(await stockSeen('other')) === JSON.stringify([S1, S2, S4].sort((x, y) => x - y)));
  r = await api('other', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S1, movement_type: 'IN', quantity: 2, reference_type: 'adjustment' }); rep('...and records a movement in a ticked store', r.s === 201, `[${r.s}] ${r.e}`);
  r = await api('other', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: S3, movement_type: 'IN', quantity: 2, reference_type: 'adjustment' }); rep('...not in a store that is not ticked (403)', r.s === 403, `[${r.s}]`);
  r = await api('admin', 'GET', '/users'); const orow = (r.d || []).find((u) => u.id === U.other.id);
  rep('The users list gives all the stores of each person', r.s === 200 && orow && [...orow.warehouse_ids].sort((x, y) => x - y).join() === [S1, S2, S4].sort((x, y) => x - y).join(), `[${r.s}] ${JSON.stringify(orow && orow.warehouse_ids)}`);
  r = await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S1, S2] });
  rep('Unticking the main store: the first ticked one becomes the main store', r.s === 200 && r.d.assigned_warehouse_id === S1 && JSON.stringify(await stores('other')) === JSON.stringify([S1, S2].sort((x, y) => x - y)), `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  const WOFF2 = (await q(`insert into warehouses (code, name, type, is_active) values ('TST-TLD-OFF','TST closed store','general', false) on conflict (code) do update set is_active=false returning id`))[0].id;
  r = await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S1, WOFF2] }); rep('An inactive store cannot be ticked (400)', r.s === 400 && /not in use/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [] });
  rep('Unticking everything leaves the person with no store', r.s === 200 && r.d.assigned_warehouse_id === null && (await stores('other')).length === 0 && (await stockSeen('other')).length === 0, `[${r.s}] ${r.e}`);
  await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S4] });
  rep('Back to one store: the account is as before', JSON.stringify(await stores('other')) === JSON.stringify([S4]));
  // a store that is closed later is no longer a store of the person
  await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S4, S2] });
  await q('update warehouses set is_active = false where id = $1', [S2]);
  const closed = await api('admin', 'PUT', `/users/${U.other.id}`, { full_name: 'E2E tld other' }); // the update drops what the server remembers of him
  rep('A store that was closed is not offered any more', closed.s === 200 && JSON.stringify(await stores('other')) === JSON.stringify([S4]), JSON.stringify(await stores('other')));
  await q('update warehouses set is_active = true where id = $1', [S2]);
  await api('admin', 'PUT', `/users/${U.other.id}`, { warehouse_ids: [S4] });

  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
