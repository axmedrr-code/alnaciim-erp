const { Router } = require('express');
const { pool, withTransaction } = require('../config/db');
const { asyncHandler, ApiError } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/auth');
const { postStockMovement } = require('../utils/stockLedger');
const { logAudit } = require('../services/auditService');

// Bottled water (cartons) on a truck. Each truck has its own stock place, a warehouse "Truck <plate> (cartons)" (trucks.cargo_warehouse_id):
// loading moves cartons from the store to it, a sale from the truck is an ordinary Retail sale that takes cartons from it, and the return
// moves what the Storekeeper counts back to the store. "On the truck" is therefore always the real stock of that place, never a guess.
const { storeIds, canUseStore } = require('../utils/storeScope');

const router = Router();

const LOAD_ROLES = ['Admin', 'Storekeeper'];
const VIEW_ROLES = ['Admin', 'Storekeeper', 'Data Entry Operator', 'Route Supervisor', 'Supervisor', 'Operation Manager', 'Sales Manager', 'Inventory Manager'];
// What is loaded on a truck: bottled water (cartons) or ice. Each kind has its own open load per truck and its own screen; both are kept in the
// stock place of the truck, which holds the stock of every product by itself.
const KIND_CATEGORY = { bottled_water: 'Bottled Water', ice: 'Ice Products' };
const KIND_LABEL = { bottled_water: 'Cartons', ice: 'Ice' };
function kindOf(v) {
  const k = v === undefined || v === null || v === '' ? 'bottled_water' : String(v);
  if (!KIND_CATEGORY[k]) throw new ApiError(400, 'kind must be bottled_water or ice');
  return k;
}
const num = (v) => Number(v || 0);

// A Storekeeper works with the loads of their own store only (like every other Storekeeper screen).
function ownStore(req, warehouseId) {
  if (req.user.role !== 'Storekeeper') return;
  if (!canUseStore(req.user, warehouseId)) {
    throw new ApiError(403, 'Storekeepers may only load and receive trucks for their assigned warehouse');
  }
}

// the stores a load came from: its first store plus every store that added cartons to it
async function loadStoreIds(client, loadId, firstStoreId) {
  const { rows } = await client.query('SELECT DISTINCT source_warehouse_id FROM truck_carton_load_sources WHERE load_id = $1', [loadId]);
  return [...new Set([firstStoreId, ...rows.map((r) => r.source_warehouse_id)])];
}

function positive(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new ApiError(400, `${label} must be a number greater than zero`);
  return n;
}

async function cargoWarehouseFor(client, truck) {
  if (truck.cargo_warehouse_id) {
    await client.query('UPDATE warehouses SET is_active = true WHERE id = $1 AND NOT is_active', [truck.cargo_warehouse_id]);
    return truck.cargo_warehouse_id;
  }
  const code = `TRK-${truck.truck_code || truck.id}`.slice(0, 20);
  const { rows } = await client.query(
    `INSERT INTO warehouses (code, name, type, location) VALUES ($1, $2, 'general', 'On the truck')
     ON CONFLICT (code) DO UPDATE SET is_active = true RETURNING id`,
    [code, `Truck ${truck.plate_number} (cartons)`.slice(0, 100)]
  );
  await client.query('UPDATE trucks SET cargo_warehouse_id = $1 WHERE id = $2', [rows[0].id, truck.id]);
  return rows[0].id;
}

// loaded / sold / on the truck now, per product, for a list of loads
async function describeLoads(client, loads) {
  if (!loads.length) return [];
  const items = (await client.query(
    `SELECT i.*, p.sku, p.name AS product_name, p.unit FROM truck_carton_load_items i JOIN products p ON p.id = i.product_id
     WHERE i.load_id = ANY($1::int[]) ORDER BY p.name`, [loads.map((l) => l.id)])).rows;
  // what is on each truck and what was sold from it since it was loaded: two queries for all the loads (never one per product)
  const open = loads.filter((l) => l.status !== 'returned' && l.cargo_warehouse_id);
  const stockMap = new Map(); const soldMap = new Map();
  if (open.length) {
    const stockRows = (await client.query(
      'SELECT warehouse_id, product_id, quantity FROM stock_levels WHERE warehouse_id = ANY($1::int[]) AND product_id = ANY($2::int[])',
      [open.map((l) => l.cargo_warehouse_id), [...new Set(items.map((i) => i.product_id))]])).rows;
    for (const r of stockRows) stockMap.set(`${r.warehouse_id}:${r.product_id}`, r.quantity);
    const soldRows = (await client.query(
      `SELECT l.id AS load_id, m.product_id, COALESCE(SUM(m.quantity), 0) AS q
       FROM truck_carton_loads l JOIN trucks t ON t.id = l.truck_id
       JOIN stock_movements m ON m.warehouse_id = t.cargo_warehouse_id AND m.movement_type = 'OUT' AND m.reference_type = 'sales' AND m.created_at >= l.loaded_at
       WHERE l.id = ANY($1::int[]) AND m.product_id = ANY($2::int[]) GROUP BY l.id, m.product_id`,
      [open.map((l) => l.id), [...new Set(items.map((i) => i.product_id))]])).rows;
    for (const r of soldRows) soldMap.set(`${r.load_id}:${r.product_id}`, r.q);
  }
  const srcRows = (await client.query(
    `SELECT s.load_id, s.source_warehouse_id AS warehouse_id, w.name, SUM(s.quantity_loaded)::float AS quantity
     FROM truck_carton_load_sources s JOIN warehouses w ON w.id = s.source_warehouse_id
     WHERE s.load_id = ANY($1::int[]) GROUP BY s.load_id, s.source_warehouse_id, w.name ORDER BY MIN(s.id)`, [loads.map((l) => l.id)])).rows;
  const out = [];
  for (const l of loads) {
    const sources = srcRows.filter((r) => r.load_id === l.id).map(({ warehouse_id, name, quantity }) => ({ warehouse_id, name, quantity }));
    const mine = items.filter((i) => i.load_id === l.id);
    const lines = [];
    for (const i of mine) {
      if (l.status === 'returned') {
        lines.push({ product_id: i.product_id, sku: i.sku, product_name: i.product_name, unit: i.unit, loaded: num(i.quantity_loaded), sold: num(i.quantity_sold), on_truck: num(i.quantity_short), returned: num(i.quantity_returned), short: num(i.quantity_short) });
        continue;
      }
      const stock = stockMap.get(`${l.cargo_warehouse_id}:${i.product_id}`);
      const sold = { q: soldMap.get(`${l.id}:${i.product_id}`) || 0 };
      lines.push({ product_id: i.product_id, sku: i.sku, product_name: i.product_name, unit: i.unit, loaded: num(i.quantity_loaded), sold: num(sold.q), on_truck: num(stock) });
    }
    // the cartons on the truck against what the truck can carry (only when its capacity is given in cartons)
    const cartonsOnTruck = lines.reduce((n, i) => n + Number(i.on_truck || 0), 0);
    const cap = l.capacity && /^carton/i.test(l.capacity_unit || '') ? Number(l.capacity) : null;
    out.push({ ...l, sources, items: lines, cartons_on_truck: cartonsOnTruck, capacity_cartons: cap, over_capacity: cap != null && cartonsOnTruck > cap });
  }
  return out;
}

const LOAD_SELECT = `SELECT l.*, t.plate_number, t.truck_code, t.cargo_warehouse_id, t.capacity, t.capacity_unit, sw.name AS source_warehouse_name, lu.full_name AS loaded_by_name, ru.full_name AS returned_by_name
  FROM truck_carton_loads l JOIN trucks t ON t.id = l.truck_id JOIN warehouses sw ON sw.id = l.source_warehouse_id
  JOIN users lu ON lu.id = l.loaded_by LEFT JOIN users ru ON ru.id = l.returned_by`;

// ------------------------------------------------------------------ list: what is on the trucks
router.get('/', requireRole(...VIEW_ROLES), asyncHandler(async (req, res) => {
  const status = req.query.status === 'returned' ? 'returned' : req.query.status === 'all' ? 'all' : 'loaded';
  const kind = kindOf(req.query.kind);
  const where = ['l.kind = $1']; const params = [kind];
  if (status !== 'all') { params.push(status); where.push(`l.status = $${params.length}`); }
  if (status === 'returned') where.push(`l.returned_at >= now() - interval '14 days'`);
  if (req.user.role === 'Storekeeper') {
    if (!storeIds(req.user).length) return res.json({ data: [], error: null });
    params.push(storeIds(req.user)); where.push(`(l.source_warehouse_id = ANY($${params.length}::int[]) OR EXISTS (SELECT 1 FROM truck_carton_load_sources s WHERE s.load_id = l.id AND s.source_warehouse_id = ANY($${params.length}::int[])))`);
  }
  const { rows } = await pool.query(`${LOAD_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.loaded_at DESC LIMIT 100`, params);
  const client = await pool.connect();
  try { res.json({ data: await describeLoads(client, rows), error: null }); } finally { client.release(); }
}));

// Cartons that were not found on return and are still counted on a truck (an open question for Logistics)
router.get('/unresolved', requireRole(...VIEW_ROLES), asyncHandler(async (req, res) => {
  const kind = kindOf(req.query.kind);
  const params = [KIND_CATEGORY[kind], kind];
  let scope = '';
  if (req.user.role === 'Storekeeper') {
    if (!storeIds(req.user).length) return res.json({ data: [], error: null });
    params.push(storeIds(req.user));
    scope = `AND EXISTS (SELECT 1 FROM truck_carton_loads l WHERE l.truck_id = t.id AND l.kind = $2 AND (l.source_warehouse_id = ANY($3::int[]) OR EXISTS (SELECT 1 FROM truck_carton_load_sources s WHERE s.load_id = l.id AND s.source_warehouse_id = ANY($3::int[]))))`;
  }
  const { rows } = await pool.query(
    `SELECT t.id AS truck_id, t.plate_number, p.id AS product_id, p.name AS product_name, sl.quantity::float AS quantity
     FROM trucks t JOIN stock_levels sl ON sl.warehouse_id = t.cargo_warehouse_id AND sl.quantity > 0
     JOIN products p ON p.id = sl.product_id JOIN categories pc ON pc.id = p.category_id AND pc.name = $1
     WHERE NOT EXISTS (SELECT 1 FROM truck_carton_loads o WHERE o.truck_id = t.id AND o.kind = $2 AND o.status = 'loaded') ${scope}
     ORDER BY t.plate_number, p.name`, params);
  res.json({ data: rows, error: null });
}));

// Bottled water products with stock in a store, to choose from when loading
router.get('/loadable', requireRole(...LOAD_ROLES), asyncHandler(async (req, res) => {
  const warehouseId = Number(req.query.source_warehouse_id);
  if (!Number.isInteger(warehouseId) || warehouseId <= 0) throw new ApiError(400, 'source_warehouse_id is required');
  ownStore(req, warehouseId);
  const { rows } = await pool.query(
    `SELECT p.id, p.sku, p.name, p.unit, sl.quantity::float AS stock FROM stock_levels sl
     JOIN products p ON p.id = sl.product_id AND p.is_active JOIN categories c ON c.id = p.category_id AND c.name = $2
     WHERE sl.warehouse_id = $1 AND sl.quantity > 0 ORDER BY p.name`, [warehouseId, KIND_CATEGORY[kindOf(req.query.kind)]]);
  res.json({ data: rows, error: null });
}));

// ------------------------------------------------------------------ load a truck
router.post('/', requireRole(...LOAD_ROLES), asyncHandler(async (req, res) => {
  const { truck_id, source_warehouse_id, items, notes } = req.body || {};
  const kind = kindOf(req.body && req.body.kind);
  const truckId = Number(truck_id); const sourceId = Number(source_warehouse_id);
  if (!Number.isInteger(truckId) || truckId <= 0) throw new ApiError(400, 'truck_id is required');
  if (!Number.isInteger(sourceId) || sourceId <= 0) throw new ApiError(400, 'source_warehouse_id is required');
  if (!Array.isArray(items) || !items.length || items.length > 30) throw new ApiError(400, 'Add 1 to 30 products to load');
  ownStore(req, sourceId);
  const lines = new Map();
  for (const it of items) {
    const pid = Number(it && it.product_id);
    if (!Number.isInteger(pid) || pid <= 0) throw new ApiError(400, 'Every line needs a product');
    lines.set(pid, (lines.get(pid) || 0) + positive(it.quantity, 'The quantity'));
  }

  const loadId = await withTransaction(async (client) => {
    const truck = (await client.query('SELECT * FROM trucks WHERE id = $1 FOR UPDATE', [truckId])).rows[0];
    if (!truck || truck.archived_at) throw new ApiError(404, 'Truck not found');
    if (truck.status && truck.status !== 'active') throw new ApiError(409, `Truck ${truck.plate_number} is ${truck.status}, it cannot be loaded`);
    if (/^lit/i.test(truck.capacity_unit || '')) throw new ApiError(409, `Truck ${truck.plate_number} is a tanker (capacity in liters): cartons are loaded on a carton truck`);
    const source = (await client.query('SELECT id, is_active FROM warehouses WHERE id = $1', [sourceId])).rows[0];
    if (!source || !source.is_active) throw new ApiError(404, 'Source warehouse not found');
    const okProducts = (await client.query(
      `SELECT p.id FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ANY($1::int[]) AND c.name = $2 AND p.is_active`,
      [[...lines.keys()], KIND_CATEGORY[kind]])).rows;
    if (okProducts.length !== lines.size) throw new ApiError(400, `Only ${KIND_CATEGORY[kind]} products (${kind === 'ice' ? 'ice' : 'cartons'}) can be loaded here`);

    const open = (await client.query(`SELECT * FROM truck_carton_loads WHERE truck_id = $1 AND kind = $2 AND status = 'loaded' FOR UPDATE`, [truckId, kind])).rows[0];
    const cargoId = await cargoWarehouseFor(client, truck);
    let id;
    if (open) id = open.id;
    else {
      id = (await client.query(
        `INSERT INTO truck_carton_loads (truck_id, source_warehouse_id, loaded_by, notes, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [truckId, sourceId, req.user.id, notes ? String(notes).slice(0, 500) : null, kind])).rows[0].id;
    }
    for (const [productId, quantity] of lines) {
      const out = await postStockMovement(client, {
        productId, warehouseId: sourceId, movementType: 'TRANSFER_OUT', quantity, referenceType: 'transfer', relatedWarehouseId: cargoId,
        performedBy: req.user.id, notes: `Cartons loaded on truck ${truck.plate_number}`
      });
      await postStockMovement(client, {
        productId, warehouseId: cargoId, movementType: 'TRANSFER_IN', quantity, referenceType: 'transfer', referenceId: out.id, relatedWarehouseId: sourceId,
        performedBy: req.user.id, notes: `Cartons loaded on truck ${truck.plate_number}`
      });
      await client.query(
        `INSERT INTO truck_carton_load_items (load_id, product_id, quantity_loaded) VALUES ($1, $2, $3)
         ON CONFLICT (load_id, product_id) DO UPDATE SET quantity_loaded = truck_carton_load_items.quantity_loaded + EXCLUDED.quantity_loaded`,
        [id, productId, quantity]);
      await client.query(
        `INSERT INTO truck_carton_load_sources (load_id, product_id, source_warehouse_id, quantity_loaded) VALUES ($1, $2, $3, $4)
         ON CONFLICT (load_id, product_id, source_warehouse_id) DO UPDATE SET quantity_loaded = truck_carton_load_sources.quantity_loaded + EXCLUDED.quantity_loaded`,
        [id, productId, sourceId, quantity]);
    }
    await logAudit(client, { userId: req.user.id, action: open ? 'UPDATE' : 'CREATE', entityType: 'truck_carton_load', entityId: id, newValue: { truck_id: truckId, source_warehouse_id: sourceId, items: [...lines].map(([product_id, quantity]) => ({ product_id, quantity })) } });
    return id;
  });
  const { rows } = await pool.query(`${LOAD_SELECT} WHERE l.id = $1`, [loadId]);
  const client = await pool.connect();
  try { res.status(201).json({ data: (await describeLoads(client, rows))[0], error: null }); } finally { client.release(); }
}));

// ------------------------------------------------------------------ the truck is back: count what is left and receive it into the store
router.post('/:id/return', requireRole(...LOAD_ROLES), asyncHandler(async (req, res) => {
  const { items, notes } = req.body || {};
  if (!Array.isArray(items) || !items.length) throw new ApiError(400, 'Enter the counted cartons of every product');
  const counted = new Map();
  for (const it of items) {
    const pid = Number(it && it.product_id); const n = Number(it && it.counted_quantity);
    if (!Number.isInteger(pid) || pid <= 0) throw new ApiError(400, 'Every line needs a product');
    if (!Number.isFinite(n) || n < 0) throw new ApiError(400, 'The counted quantity must be zero or more');
    counted.set(pid, n);
  }

  const result = await withTransaction(async (client) => {
    const load = (await client.query(`${LOAD_SELECT} WHERE l.id = $1 FOR UPDATE OF l`, [Number(req.params.id)])).rows[0];
    if (!load) throw new ApiError(404, 'Load not found');
    const storesOfLoad = await loadStoreIds(client, load.id, load.source_warehouse_id);
    if (req.user.role === 'Storekeeper' && !storesOfLoad.some((w) => canUseStore(req.user, w))) {
      throw new ApiError(403, 'Storekeepers may only load and receive trucks for their assigned warehouse');
    }
    if (load.status !== 'loaded') throw new ApiError(409, 'This truck has already been received back');
    const loadItems = (await client.query(
      `SELECT i.*, p.name AS product_name FROM truck_carton_load_items i JOIN products p ON p.id = i.product_id WHERE i.load_id = $1`, [load.id])).rows;
    for (const i of loadItems) if (!counted.has(i.product_id)) throw new ApiError(400, `Enter the counted cartons of ${i.product_name} (zero if none are left)`);
    for (const pid of counted.keys()) if (!loadItems.some((i) => i.product_id === pid)) throw new ApiError(400, 'A counted product is not part of this load');

    const shortages = [];
    for (const i of loadItems) {
      const stock = (await client.query('SELECT COALESCE(quantity, 0) AS q FROM stock_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE', [i.product_id, load.cargo_warehouse_id])).rows[0];
      const expected = num(stock && stock.q);
      const countedQty = counted.get(i.product_id);
      if (countedQty > expected + 0.0005) throw new ApiError(400, `${i.product_name}: ${countedQty} counted but only ${expected} should be on the truck. Check the count or the sales of this truck.`);
      const sold = num((await client.query(
        `SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_movements WHERE warehouse_id = $1 AND product_id = $2 AND movement_type = 'OUT' AND reference_type = 'sales' AND created_at >= $3`,
        [load.cargo_warehouse_id, i.product_id, load.loaded_at])).rows[0].q);
      if (countedQty > 0) {
        // what is left goes back to the stores it came from: the store loaded LAST is filled first, each up to what it gave; anything above
        // what was loaded (should not happen) goes to the first store
        const shares = (await client.query(
          'SELECT source_warehouse_id, quantity_loaded::float AS q FROM truck_carton_load_sources WHERE load_id = $1 AND product_id = $2 ORDER BY id DESC', [load.id, i.product_id])).rows;
        let left = countedQty; const parts = [];
        for (const sh of shares) { if (left <= 0.0005) break; const give = Math.min(left, sh.q); parts.push([sh.source_warehouse_id, give]); left = Math.round((left - give) * 1000) / 1000; }
        if (left > 0.0005) parts.push([load.source_warehouse_id, left]);
        for (const [storeId, qty] of parts) {
          const out = await postStockMovement(client, {
            productId: i.product_id, warehouseId: load.cargo_warehouse_id, movementType: 'TRANSFER_OUT', quantity: qty, referenceType: 'transfer', relatedWarehouseId: storeId,
            performedBy: req.user.id, notes: `Cartons received back from truck ${load.plate_number}`
          });
          await postStockMovement(client, {
            productId: i.product_id, warehouseId: storeId, movementType: 'TRANSFER_IN', quantity: qty, referenceType: 'transfer', referenceId: out.id, relatedWarehouseId: load.cargo_warehouse_id,
            performedBy: req.user.id, notes: `Cartons received back from truck ${load.plate_number}`
          });
        }
      }
      const short = Math.round((expected - countedQty) * 1000) / 1000;
      await client.query(
        'UPDATE truck_carton_load_items SET quantity_sold = $1, quantity_returned = $2, quantity_short = $3 WHERE id = $4',
        [sold, countedQty, short > 0 ? short : 0, i.id]);
      if (short > 0.0005) shortages.push({ product: i.product_name, short });
    }
    // Missing cartons are not written off here: they stay counted on the truck and are reported to Logistics as a shortage to investigate.
    for (const s of shortages) {
      await client.query(
        `INSERT INTO exceptions (type, truck_id, description, quantity, raised_by) VALUES ('shortage', $1, $2, $3, $4)`,
        [load.truck_id, `${load.kind === 'ice' ? 'Ice missing' : 'Cartons missing'} when truck ${load.plate_number} came back (load #${load.id}): ${s.product}, ${s.short} ${load.kind === 'ice' ? 'units' : 'cartons'}`, s.short, req.user.id]);
    }
    await client.query(`UPDATE truck_carton_loads SET status = 'returned', returned_by = $1, returned_at = now(), notes = COALESCE($2, notes) WHERE id = $3`,
      [req.user.id, notes ? String(notes).slice(0, 500) : null, load.id]);
    await logAudit(client, { userId: req.user.id, action: 'UPDATE', entityType: 'truck_carton_load', entityId: load.id, oldValue: { status: 'loaded' }, newValue: { status: 'returned', shortages } });
    return { id: load.id, shortages };
  });
  const { rows } = await pool.query(`${LOAD_SELECT} WHERE l.id = $1`, [result.id]);
  const client = await pool.connect();
  try { res.json({ data: { ...(await describeLoads(client, rows))[0], shortages: result.shortages }, error: null }); } finally { client.release(); }
}));

module.exports = router;
