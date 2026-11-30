import { useMemo, useState } from 'react';
import { useApi } from '../../components/useApi';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const stamp = (v) => (v ? new Date(v).toLocaleString() : '');
const errText = (e, fallback) => e.response?.data?.error || fallback;
const total = (items, key) => items.reduce((n, i) => n + Number(i[key] || 0), 0);
const litres = (n) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString()} L`;
// the water on a truck in liters, against what the truck can carry
function Capacity({ load }) {
  if (!load.cartons_without_litres && !load.litres_on_truck) return null;
  const cap = load.capacity_litres;
  const pct = cap ? Math.round((load.litres_on_truck / cap) * 100) : null;
  return (
    <p style={{ margin: '8px 0', fontWeight: 600, color: load.over_capacity ? 'var(--danger, #b91c1c)' : undefined }} aria-label={`Water on truck ${load.plate_number}`}>
      Water on the truck: {litres(load.litres_on_truck)}{cap ? ` of ${litres(cap)} (${pct}%)` : ''}
      {load.over_capacity && ' — over the capacity of the truck'}
      {load.cartons_without_litres > 0 && <span className="muted" style={{ fontWeight: 400 }}> · {load.cartons_without_litres} product(s) have no liters per carton (set it in Inventory → Products)</span>}
    </p>
  );
}

// Bottled water cartons on a truck. The Storekeeper loads a truck from the store, the cartons are sold from it through the Retail sale,
// and when the truck is back the Storekeeper sees what is left on it, counts it and receives it into the store.
export default function TruckCartonsTab() {
  const { user } = useAuth();
  const canLoad = ['Admin', 'Storekeeper'].includes(user?.role);
  const [tick, setTick] = useState(0);
  const [showLoad, setShowLoad] = useState(false);
  const [receiving, setReceiving] = useState(null);
  const [message, setMessage] = useState(null);
  const { rows: loads, error } = useApi('/truck-cartons', [tick]);
  const { rows: unresolved } = useApi('/truck-cartons/unresolved', [tick]);
  const done = (text) => { setShowLoad(false); setReceiving(null); setMessage(text); setTick((t) => t + 1); };

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        Cartons of bottled water on the trucks. Loading takes them out of the store; what is sold from a truck is taken from the truck;
        when the truck is back, count what is left and receive it into the store.
      </p>
      <div className="toolbar">
        {canLoad && <button className="btn" onClick={() => { setMessage(null); setShowLoad((s) => !s); }}>{showLoad ? 'Cancel' : '+ Load cartons on a truck'}</button>}
        <button className="btn secondary" onClick={() => setTick((t) => t + 1)}>Refresh</button>
      </div>
      {message && <div className="success-box">{message}</div>}
      {error && <div className="error-box">{String(error)}</div>}
      {showLoad && <LoadForm loads={loads} onDone={() => done('The truck is loaded.')} />}

      <h3 style={{ margin: '14px 0 8px' }}>On the trucks now</h3>
      {!loads ? <p className="muted">Loading…</p> : !loads.length ? <p className="muted">No truck is carrying cartons right now.</p> : loads.map((l) => (
        <div className="card" key={l.id} style={{ marginBottom: 12 }}>
          <div className="card__header" style={{ alignItems: 'flex-start' }}>
            <div>
              <h4 style={{ margin: 0 }}>Truck {l.plate_number}</h4>
              <p className="muted" style={{ margin: '4px 0 0' }}>From {l.source_warehouse_name} · loaded by {l.loaded_by_name} · {stamp(l.loaded_at)}</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="muted" style={{ fontSize: 12 }}>Left on the truck</div>
              <div style={{ fontSize: 26, fontWeight: 700 }} aria-label={`Cartons left on truck ${l.plate_number}`}>{total(l.items, 'on_truck')}</div>
            </div>
          </div>
          <table className="simple-table" style={{ width: '100%' }} aria-label={`Cartons of truck ${l.plate_number}`}>
            <thead><tr><th>Product</th><th>L / carton</th><th>Loaded</th><th>Sold</th><th>On the truck now</th><th>Liters now</th></tr></thead>
            <tbody>{l.items.map((i) => (
              <tr key={i.product_id}><td>{i.product_name}</td><td>{i.carton_litres ?? '—'}</td><td>{i.loaded}</td><td>{i.sold}</td><td><strong>{i.on_truck}</strong></td><td>{i.carton_litres ? litres(i.on_truck * i.carton_litres) : '—'}</td></tr>))}</tbody>
          </table>
          <Capacity load={l} />
          {canLoad && <div className="toolbar" style={{ marginTop: 10 }}><button className="btn" onClick={() => { setMessage(null); setReceiving(l); }}>Receive back…</button></div>}
          {receiving?.id === l.id && <ReceiveForm load={l} onDone={(text) => done(text)} />}
        </div>
      ))}

      {unresolved?.length > 0 && (
        <div className="card" style={{ borderColor: 'var(--danger, #b91c1c)' }}>
          <h3 style={{ marginTop: 0 }}>Cartons still counted on a truck (not found on return)</h3>
          <p className="muted">They were reported to Logistics as a shortage and stay on the truck until the case is settled.</p>
          <table className="simple-table" style={{ width: '100%' }} aria-label="Cartons still counted on a truck">
            <thead><tr><th>Truck</th><th>Product</th><th>Cartons</th></tr></thead>
            <tbody>{unresolved.map((u) => <tr key={`${u.truck_id}-${u.product_id}`}><td>{u.plate_number}</td><td>{u.product_name}</td><td><strong>{u.quantity}</strong></td></tr>)}</tbody>
          </table>
        </div>
      )}
      <RecentReturns tick={tick} />
    </div>
  );
}

function RecentReturns({ tick }) {
  const { rows } = useApi('/truck-cartons?status=returned', [tick]);
  if (!rows?.length) return null;
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h3 style={{ marginTop: 0 }}>Received back (last 14 days)</h3>
      <table className="simple-table" style={{ width: '100%' }} aria-label="Trucks received back">
        <thead><tr><th>Truck</th><th>Received</th><th>By</th><th>Loaded</th><th>Sold</th><th>Back in the store</th><th>Missing</th></tr></thead>
        <tbody>{rows.map((l) => (
          <tr key={l.id}><td>{l.plate_number}</td><td>{stamp(l.returned_at)}</td><td>{l.returned_by_name}</td><td>{total(l.items, 'loaded')}</td><td>{total(l.items, 'sold')}</td><td>{total(l.items, 'returned')}</td>
            <td style={total(l.items, 'short') > 0 ? { color: 'var(--danger, #b91c1c)', fontWeight: 700 } : undefined}>{total(l.items, 'short') || '—'}</td></tr>))}</tbody>
      </table>
    </div>
  );
}

function LoadForm({ onDone, loads }) {
  const { user } = useAuth();
  const ownStore = user?.role === 'Storekeeper' ? String(user.assignedWarehouseId || '') : '';
  const { rows: trucks } = useApi('/trucks');
  const { rows: warehouses } = useApi(ownStore ? null : '/warehouses');
  const [storeId, setStoreId] = useState(ownStore);
  const [truckId, setTruckId] = useState('');
  const { rows: products } = useApi(storeId ? `/truck-cartons/loadable?source_warehouse_id=${storeId}` : null, [storeId]);
  const [lines, setLines] = useState([{ product_id: '', quantity: '' }]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const activeTrucks = useMemo(() => (trucks || []).filter((t) => (t.status || 'active') === 'active'), [trucks]);

  // the liters of this load, against the capacity of the truck (only when the capacity is given in liters)
  const chosen = lines.map((l) => ({ qty: Number(l.quantity) || 0, per: (products || []).find((p) => String(p.id) === String(l.product_id))?.carton_litres })).filter((c) => c.qty > 0);
  const thisLoad = chosen.reduce((n, c) => n + (c.per ? c.qty * c.per : 0), 0);
  const noLitres = chosen.filter((c) => !c.per).length;
  const truck = (trucks || []).find((t) => String(t.id) === String(truckId));
  const capacity = truck?.capacity && (!truck.capacity_unit || /^lit/i.test(truck.capacity_unit)) ? Number(truck.capacity) : null;
  const already = Number((loads || []).find((l) => String(l.truck_id) === String(truckId))?.litres_on_truck || 0);
  const over = capacity != null && thisLoad + already > capacity;
  const update = (i, patch) => setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  async function submit(e) {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      await client.post('/truck-cartons', { truck_id: Number(truckId), source_warehouse_id: Number(storeId), items: lines.map((l) => ({ product_id: Number(l.product_id), quantity: Number(l.quantity) })) });
      onDone();
    } catch (err) { setError(errText(err, 'Could not load the truck')); } finally { setBusy(false); }
  }
  return (
    <form className="stacked-form card" onSubmit={submit} style={{ marginBottom: 14 }}>
      {error && <div className="error-box" style={{ gridColumn: '1/-1' }}>{error}</div>}
      <label>Truck
        <select required value={truckId} onChange={(e) => setTruckId(e.target.value)}>
          <option value="">Select…</option>
          {activeTrucks.map((t) => <option key={t.id} value={t.id}>{t.plate_number}{t.driver_name ? ` — ${t.driver_name}` : ''}</option>)}
        </select>
      </label>
      {!ownStore && (
        <label>Store
          <select required value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            <option value="">Select…</option>
            {(warehouses || []).filter((w) => w.is_active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      )}
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, gridColumn: '1/-1' }}>
          <select aria-label="Product" required value={l.product_id} onChange={(e) => update(i, { product_id: e.target.value })} style={{ flex: 2 }}>
            <option value="">{storeId ? 'Product…' : 'Select the store first…'}</option>
            {(products || []).map((p) => <option key={p.id} value={p.id}>{p.name} — in store: {p.stock}{p.carton_litres ? ` · ${p.carton_litres} L each` : ''}</option>)}
          </select>
          <input aria-label="Cartons" required type="number" min="1" step="1" placeholder="Cartons" value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} style={{ flex: 1 }} />
        </div>
      ))}
      {thisLoad > 0 && (
        <div className={over ? 'warning-box' : 'muted'} style={{ gridColumn: '1/-1' }} role="status" aria-label="Liters of this load">
          This load: {litres(thisLoad)}{already > 0 ? ` + ${litres(already)} already on the truck = ${litres(thisLoad + already)}` : ''}{capacity ? ` · capacity of the truck ${litres(capacity)}` : ''}
          {over && ' — more than the truck can carry. You can still load it, but check the truck.'}
          {noLitres > 0 && ` · ${noLitres} product(s) have no liters per carton and are not counted`}
        </div>
      )}
      <div style={{ gridColumn: '1/-1', display: 'flex', gap: 8 }}>
        <button type="button" className="secondary" onClick={() => setLines((p) => [...p, { product_id: '', quantity: '' }])}>+ Add product</button>
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Loading…' : 'Load the truck'}</button>
      </div>
    </form>
  );
}

function ReceiveForm({ load, onDone }) {
  const [counted, setCounted] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const expected = (i) => Number(i.on_truck);
  const missing = load.items.reduce((n, i) => n + Math.max(0, expected(i) - Number(counted[i.product_id] === '' || counted[i.product_id] === undefined ? expected(i) : counted[i.product_id])), 0);

  async function submit(e) {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      const { data } = await client.post(`/truck-cartons/${load.id}/return`, {
        items: load.items.map((i) => ({ product_id: i.product_id, counted_quantity: counted[i.product_id] === undefined || counted[i.product_id] === '' ? expected(i) : Number(counted[i.product_id]) }))
      });
      const short = (data.data.shortages || []).reduce((n, s) => n + s.short, 0);
      onDone(short > 0 ? `The truck is received back. ${short} carton(s) were not found: reported to Logistics as a shortage.` : 'The truck is received back into the store.');
    } catch (err) { setError(errText(err, 'Could not receive the truck')); } finally { setBusy(false); }
  }
  return (
    <form className="stacked-form" onSubmit={submit} style={{ marginTop: 10 }} aria-label={`Receive truck ${load.plate_number}`}>
      {error && <div className="error-box" style={{ gridColumn: '1/-1' }}>{error}</div>}
      <p className="muted" style={{ gridColumn: '1/-1', margin: 0 }}>Count the cartons that are really on the truck. Only the cartons you count go back into the store.</p>
      {load.items.map((i) => (
        <label key={i.product_id}>{i.product_name} (should be {expected(i)})
          <input aria-label={`Counted ${i.product_name}`} type="number" min="0" max={expected(i)} step="1" placeholder={String(expected(i))}
            value={counted[i.product_id] ?? ''} onChange={(e) => setCounted((c) => ({ ...c, [i.product_id]: e.target.value }))} />
        </label>
      ))}
      {missing > 0 && <div className="warning-box" style={{ gridColumn: '1/-1' }}>{missing} carton(s) are missing: they will be reported to Logistics as a shortage.</div>}
      <div style={{ gridColumn: '1/-1' }}><button className="btn" type="submit" disabled={busy}>{busy ? 'Receiving…' : 'Confirm and receive into the store'}</button></div>
    </form>
  );
}
