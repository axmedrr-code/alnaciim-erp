// Blow moulding E2E: workers, the daily log (preforms OUT, empty bottles IN), the free allowance (20 pcs per worker per
// day), the chargeable excess at the preform's unit cost, the manager's approve / waive decision, voiding, and the
// monthly salary deductions per worker. Also: who may do what, and that stock and the ledger stay consistent.
const { start } = require('./harness');

(async () => {
  const { api, q, rep, finish, stock } = await start('blow', [
    ['pm1', 'Production Manager'], ['pm2', 'Production Manager'], ['tech', 'Technician'], ['cash', 'Cashier']
  ]);
  const stamp = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const cat = (await q('select id from categories order by id limit 1'))[0].id;
  const mkWh = async (code, name, type) => (await q(`insert into warehouses (code, name, type) values ($1,$2,$3) on conflict (code) do update set is_active=true, type=$3 returning id`, [code, name, type]))[0].id;
  const RMW = await mkWh('TST-BLOW-RM', 'E2E Blow Raw Store', 'raw_material');
  const EBW = await mkWh('TST-BLOW-EB', 'E2E Empty Bottle Store', 'raw_material');
  const FGW = await mkWh('TST-BLOW-FG', 'E2E Blow FG Store', 'finished_goods');
  const mkProd = async (sku, type, cost) => (await q(`insert into products (sku, name, category_id, product_type, unit, unit_cost) values ($1,$2,$3,$4,'pcs',$5) returning id`, [`${sku}-${stamp}`, `E2E ${sku} ${stamp}`, cat, type, cost]))[0].id;
  const PRE = await mkProd('BPRE', 'raw_material', 0.05), BOT = await mkProd('BBOT', 'raw_material', 0), FGP = await mkProd('BFG', 'finished_good', 1);
  await api('admin', 'POST', '/inventory/movements', { product_id: PRE, warehouse_id: RMW, movement_type: 'IN', quantity: 30000, reference_type: 'purchase' });
  rep('Setup: 30,000 preforms in the raw store', (await stock(PRE, RMW)) === 30000);
  await q(`update production_loss_rules set free_allowance = 20 where station = 'blow'`);

  // ---------- workers
  let r = await api('cash', 'POST', '/production/blow/workers', { code: `TST-W1-${stamp}`, full_name: 'E2E Blower One' }); rep('Cashier cannot add a worker (403)', r.s === 403);
  r = await api('pm1', 'POST', '/production/blow/workers', { code: `TST-W1-${stamp}`, full_name: 'E2E Blower One' }); const W1 = r.d || {};
  rep('Production Manager adds a blow worker (station blow by default)', r.s === 201 && W1.station === 'blow', `[${r.s}] ${r.e}`);
  r = await api('pm1', 'POST', '/production/blow/workers', { code: `tst-w1-${stamp}`, full_name: 'Duplicate' }); rep('Duplicate worker code (any case) -> 409', r.s === 409);
  r = await api('pm1', 'POST', '/production/blow/workers', { code: `TST-W2-${stamp}`, full_name: 'E2E Blower Two' }); const W2 = r.d || {};
  r = await api('pm1', 'POST', '/production/blow/workers', { code: `TST-W3-${stamp}`, full_name: 'E2E Blower Three' }); const W3 = r.d || {};
  r = await api('tech', 'GET', '/production/blow/workers'); rep('Technician can read the worker list', r.s === 200 && r.d.some((w) => w.id === W1.id));
  r = await api('cash', 'GET', '/production/blow/workers'); rep('Cashier cannot read production workers (403)', r.s === 403);

  // ---------- allowance rule
  r = await api('tech', 'GET', '/production/blow/rules'); rep('Free allowance is 20 pcs per day', r.s === 200 && Number(r.d.free_allowance) === 20);
  r = await api('tech', 'PUT', '/production/blow/rules', { free_allowance: 100 }); rep('Technician cannot change the allowance (403)', r.s === 403);
  r = await api('pm1', 'PUT', '/production/blow/rules', { free_allowance: -1 }); rep('Negative allowance -> 400', r.s === 400);

  // ---------- daily log validation
  const log = (who, over) => api(who, 'POST', '/production/blow/logs', { log_date: today, shift: 'Morning', worker_id: W1.id, preform_product_id: PRE, bottle_product_id: BOT, raw_warehouse_id: RMW, bottle_warehouse_id: EBW, good_qty: 11000, damaged_qty: 400, damage_reason: 'mould too hot, bottles burst', ...over });
  r = await log('tech'); rep('Technician cannot record a blow log (403)', r.s === 403);
  r = await log('pm1', { damage_reason: '' }); rep('Damaged bottles need a reason -> 400', r.s === 400);
  r = await log('pm1', { log_date: tomorrow }); rep('A future date -> 400', r.s === 400);
  r = await log('pm1', { bottle_product_id: PRE }); rep('Empty bottle must differ from the preform -> 400', r.s === 400);
  r = await log('pm1', { bottle_warehouse_id: FGW }); rep('Empty bottles cannot go to a finished-goods store -> 400', r.s === 400);
  r = await log('pm1', { good_qty: 0, damaged_qty: 0 }); rep('Nothing produced and nothing damaged -> 400', r.s === 400);
  r = await log('pm1', { good_qty: -5 }); rep('Negative quantity -> 400', r.s === 400);
  rep('Refused logs changed no stock (30,000 preforms, 0 bottles)', (await stock(PRE, RMW)) === 30000 && (await stock(BOT, EBW)) === 0);

  // ---------- the example: 11,000 good, 400 damaged
  r = await log('pm1'); const L1 = r.d || {};
  rep('Log recorded: 11,000 good + 400 damaged', r.s === 201 && L1.status === 'recorded', `[${r.s}] ${r.e}`);
  rep('Allowance 20, chargeable 380 pcs, at $0.05 = $19.00', Number(L1.allowance_qty) === 20 && Number(L1.chargeable_qty) === 380 && Number(L1.charge_amount) === 19, JSON.stringify([L1.allowance_qty, L1.chargeable_qty, L1.charge_amount]));
  rep('Stock: 11,400 preforms out, 11,000 empty bottles in', (await stock(PRE, RMW)) === 30000 - 11400 && (await stock(BOT, EBW)) === 11000);
  rep('The empty bottle now costs what the preform costs ($0.05)', Number((await q('select unit_cost from products where id = $1', [BOT]))[0].unit_cost) === 0.05);
  r = await log('pm1', { good_qty: 10 }); rep('A second log for the same worker and day -> 409', r.s === 409);

  // within the allowance
  r = await log('pm1', { worker_id: W2.id, good_qty: 9000, damaged_qty: 15, damage_reason: 'normal start-up rejects' }); const L2 = r.d || {};
  rep('15 damaged is within the allowance: nothing chargeable', r.s === 201 && Number(L2.chargeable_qty) === 0 && Number(L2.charge_amount) === 0);
  r = await api('pm2', 'POST', `/production/blow/logs/${L2.id}/decision`, { decision: 'approve', note: 'n/a' }); rep('No decision on a log with nothing chargeable (409)', r.s === 409);

  // ---------- decision
  r = await api('tech', 'POST', `/production/blow/logs/${L1.id}/decision`, { decision: 'approve', note: 'ok' }); rep('Technician cannot decide a charge (403)', r.s === 403);
  r = await api('pm2', 'POST', `/production/blow/logs/${L1.id}/decision`, { decision: 'waive', note: '' }); rep('A decision needs a note -> 400', r.s === 400);
  r = await api('pm2', 'POST', `/production/blow/logs/${L1.id}/decision`, { decision: 'approve', note: 'checked the rejects bin, 400 confirmed' });
  rep('Manager approves the $19.00 charge', r.s === 200 && r.d.status === 'charge_approved', `[${r.s}] ${r.e}`);
  r = await api('pm2', 'POST', `/production/blow/logs/${L1.id}/decision`, { decision: 'waive', note: 'changed mind' }); rep('Deciding twice -> 409', r.s === 409);
  r = await api('pm1', 'POST', `/production/blow/logs/${L1.id}/void`, { reason: 'try to undo' }); rep('An approved charge cannot be voided (409)', r.s === 409);

  // ---------- void and re-record
  r = await api('pm1', 'POST', `/production/blow/logs/${L2.id}/void`, { reason: 'wrong worker entered' });
  rep('Voiding returns the preforms and removes the bottles', r.s === 200 && r.d.status === 'voided' && (await stock(PRE, RMW)) === 30000 - 11400 && (await stock(BOT, EBW)) === 11000, `[${r.s}] ${r.e}`);
  r = await log('pm1', { worker_id: W2.id, good_qty: 9000, damaged_qty: 15, damage_reason: 'normal start-up rejects' }); rep('After voiding, the same worker and day can be recorded again', r.s === 201);

  // ---------- rule change applies to new logs only; waive
  r = await api('pm1', 'PUT', '/production/blow/rules', { free_allowance: 50 }); rep('Manager raises the allowance to 50', r.s === 200 && Number(r.d.free_allowance) === 50);
  r = await log('pm1', { worker_id: W3.id, log_date: yesterday, good_qty: 5000, damaged_qty: 60, damage_reason: 'power cut mid-cycle' }); const L3 = r.d || {};
  rep('New log uses the new allowance: 60 - 50 = 10 chargeable ($0.50)', r.s === 201 && Number(L3.allowance_qty) === 50 && Number(L3.chargeable_qty) === 10 && Number(L3.charge_amount) === 0.5, JSON.stringify(L3));
  rep('The earlier log keeps the allowance it was recorded with (20)', Number((await q('select allowance_qty from blow_shift_logs where id=$1', [L1.id]))[0].allowance_qty) === 20);
  r = await api('pm2', 'POST', `/production/blow/logs/${L3.id}/decision`, { decision: 'waive', note: 'power cut, not the worker' }); rep('Manager waives a charge with a note', r.s === 200 && r.d.status === 'charge_waived');

  // ---------- void refused when the bottles were already used
  r = await log('pm1', { worker_id: W3.id, log_date: today, good_qty: 100, damaged_qty: 0 }); const L4 = r.d || {};
  await api('admin', 'POST', '/inventory/movements', { product_id: BOT, warehouse_id: EBW, movement_type: 'OUT', quantity: await stock(BOT, EBW), reference_type: 'adjustment' });
  r = await api('pm1', 'POST', `/production/blow/logs/${L4.id}/void`, { reason: 'mistake' });
  rep('Void is refused when the bottles have already left the store, and nothing changes', r.s === 400 && (await q('select status from blow_shift_logs where id=$1', [L4.id]))[0].status === 'recorded', `[${r.s}] ${r.e}`);

  // ---------- list + monthly deductions
  r = await api('tech', 'GET', `/production/blow/logs?from=${yesterday}&to=${today}`);
  const l1 = (r.d || []).find((x) => x.id === L1.id);
  rep('Log list shows worker, loss % and who decided', r.s === 200 && l1 && l1.worker_name === 'E2E Blower One' && Number(l1.loss_pct) === 3.51 && l1.decided_by_name, JSON.stringify(l1 && [l1.loss_pct, l1.decided_by_name]));
  r = await api('tech', 'GET', `/production/blow/deductions?month=${month}`);
  const d1 = (r.d?.workers || []).find((w) => w.worker_id === W1.id), d2 = (r.d?.workers || []).find((w) => w.worker_id === W2.id);
  rep('Deductions: Blower One owes $19.00 approved, 1 day over the allowance', r.s === 200 && d1 && Number(d1.approved_amount) === 19 && d1.days_over_allowance === 1 && Number(d1.chargeable_qty) === 380, JSON.stringify(d1));
  rep('Deductions: Blower Two owes nothing and the voided log is not counted', d2 && Number(d2.approved_amount) === 0 && d2.days === 1, JSON.stringify(d2));
  r = await api('cash', 'GET', `/production/blow/deductions?month=${month}`); rep('Cashier cannot read deductions (403)', r.s === 403);

  // ---------- audit + integrity
  const aud = await q(`select count(*)::int n from audit_logs where entity_type in ('blow_shift_log','production_worker','production_loss_rule') and created_at > now() - interval '10 minutes'`);
  rep('Workers, logs, decisions and rule changes are audited', aud[0].n >= 12, `rows=${aud[0].n}`);
  // ---------- a whole day for several workers at once (the Production Manager enters the common details once)
  await q(`update production_loss_rules set free_allowance = 20 where station = 'blow'`);
  const mkW = async (n) => (await api('pm1', 'POST', '/production/blow/workers', { code: `TST-WB${n}-${stamp}`, full_name: `E2E Bulk ${n}` })).d || {};
  const [B1, B2, B3] = [await mkW(1), await mkW(2), await mkW(3)];
  const common = { log_date: today, preform_product_id: PRE, bottle_product_id: BOT, raw_warehouse_id: RMW, bottle_warehouse_id: EBW };
  const preBefore = await stock(PRE, RMW), botBefore = await stock(BOT, EBW);
  r = await api('cash', 'POST', '/production/blow/logs/bulk', { ...common, rows: [{ worker_id: B1.id, good_qty: 100 }] }); rep('Cashier cannot record a bulk day (403)', r.s === 403);
  r = await api('pm1', 'POST', '/production/blow/logs/bulk', { ...common, rows: [] }); rep('A bulk day without workers -> 400', r.s === 400);
  r = await api('pm1', 'POST', '/production/blow/logs/bulk', { ...common, rows: [{ worker_id: B1.id, good_qty: 100 }, { worker_id: B1.id, good_qty: 50 }] }); rep('The same worker twice in one bulk day -> 400', r.s === 400);
  r = await api('pm1', 'POST', '/production/blow/logs/bulk', { ...common, rows: [{ worker_id: B1.id, good_qty: 1000, damaged_qty: 50, damage_reason: 'mould hot' }, { worker_id: B2.id, good_qty: 800, damaged_qty: 10 }] });
  rep('A damaged row without its reason refuses the WHOLE day and names the worker', r.s === 400 && /E2E Bulk 2/.test(r.e || '') && /reason/i.test(r.e || ''), `[${r.s}] ${r.e}`);
  rep('...and nothing was saved: no log, no stock moved', (await q('select count(*)::int n from blow_shift_logs where worker_id = any($1)', [[B1.id, B2.id]]))[0].n === 0 && (await stock(PRE, RMW)) === preBefore && (await stock(BOT, EBW)) === botBefore);
  r = await api('pm1', 'POST', '/production/blow/logs/bulk', { ...common, rows: [{ worker_id: B1.id, good_qty: 1000, damaged_qty: 50, damage_reason: 'mould hot' }, { worker_id: B2.id, good_qty: 800, damaged_qty: 10, damage_reason: 'burst' }, { worker_id: B3.id, good_qty: 600 }] });
  rep('The Production Manager records 3 workers at once', r.s === 201 && r.d.length === 3, `[${r.s}] ${r.e}`);
  const bl = r.d || [];
  rep('Each worker has his own log: B1 chargeable 30, B2 within the allowance (0), B3 none', Number(bl[0].chargeable_qty) === 30 && Number(bl[1].chargeable_qty) === 0 && Number(bl[2].chargeable_qty) === 0 && new Set(bl.map((x) => x.worker_id)).size === 3, JSON.stringify(bl.map((x) => [x.worker_id, x.chargeable_qty, x.allowance_qty])));
  rep('Stock: 2,460 preforms out (2,400 good + 60 damaged), 2,400 bottles in', (await stock(PRE, RMW)) === preBefore - 2460 && (await stock(BOT, EBW)) === botBefore + 2400);
  r = await api('pm1', 'POST', '/production/blow/logs/bulk', { ...common, rows: [{ worker_id: B3.id, good_qty: 10 }] }); rep('A worker who already has a log that day is refused (409) and named', r.s === 409 && /E2E Bulk 3/.test(r.e || ''), `[${r.s}] ${r.e}`);
  for (const [label, pid] of [['preform', PRE], ['empty bottle', BOT]]) {
    const sl = Number((await q('select coalesce(sum(quantity),0) n from stock_levels where product_id=$1', [pid]))[0].n);
    const sm = Number((await q('select coalesce(sum(signed_quantity),0) n from stock_movements where product_id=$1', [pid]))[0].n);
    rep(`Inventory integrity (${label}): stock_levels equals the signed movement ledger`, Math.abs(sl - sm) < 0.0005, `levels=${sl} ledger=${sm}`);
  }
  // ---------- the Empty bottles list
  r = await api('pm1', 'GET', '/production/blow/bottles');
  const eb = (r.d || []).find((x) => x.id === BOT);
  rep('The Empty bottles list shows the size the station blew, with its stock, what was made and its cost',
    r.s === 200 && !!eb && Number(eb.stock_qty) > 0 && Number(eb.good_qty) >= 2400 && Array.isArray(eb.preforms) && eb.preforms.length >= 1 && eb.unit_cost !== undefined, `[${r.s}] ${JSON.stringify(eb || r.e)}`);
  rep('...and a preform is never listed as an empty bottle', !(r.d || []).some((x) => x.id === PRE));
  r = await api('cash', 'GET', '/production/blow/bottles'); rep('A cashier cannot open the Empty bottles list (403)', r.s === 403, `[${r.s}]`);
  await q(`update production_loss_rules set free_allowance = 20 where station = 'blow'`);
  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
