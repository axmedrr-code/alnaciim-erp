import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, XCircle, Ban, Settings2 } from 'lucide-react';
import client from '../../api/client';
import { useApi } from '../../components/useApi';
import { useAuth } from '../../context/AuthContext';
import Table from '../../components/Table';

// Blow moulding station (before the filling line): daily log per worker, free allowance, chargeable excess,
// manager decision, and the monthly salary deductions per worker.
const fmt = (n, d = 3) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: d });
const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const todayIso = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const MANAGERS = ['Admin', 'Production Manager'];
const STATUS = {
  recorded: { label: 'Recorded', color: 'var(--text-muted, #64748b)' },
  charge_approved: { label: 'Charge approved', color: 'var(--danger, #dc2626)' },
  charge_waived: { label: 'Charge waived', color: 'var(--success, #16a34a)' },
  voided: { label: 'Voided', color: 'var(--text-muted, #64748b)' }
};
const LAST_KEY = 'blowLogDefaults';
/** Workers created by the automated tests (codes TST-…, PWUI-…, E2E-…) are hidden by default. */
export const isTestWorker = (code) => /^(TST|PWUI|E2E)-/i.test(code || '');
function HideTest({ value, onChange }) {
  return <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, fontWeight: 400 }}><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> Hide automated-test data</label>;
}
const readLast = () => { try { return JSON.parse(localStorage.getItem(LAST_KEY) || '{}'); } catch (_) { return {}; } };
const saveLast = (v) => { try { localStorage.setItem(LAST_KEY, JSON.stringify(v)); } catch (_) {} };

/** Same rule as the server: damage up to the allowance is normal; the rest is chargeable at the preform's unit cost. */
export function previewCharge(damaged, allowance, unitCost) {
  const chargeable = Math.max((Number(damaged) || 0) - (Number(allowance) || 0), 0);
  return { chargeable, amount: Math.round(chargeable * (Number(unitCost) || 0) * 100) / 100 };
}

function AllowanceBar({ rule, canManage, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState(null);
  async function save() {
    setError(null);
    if (value === '' || Number(value) < 0) { setError('Enter 0 or more.'); return; }
    try { await client.put('/production/blow/rules', { free_allowance: Number(value) }); setEditing(false); onSaved(); }
    catch (err) { setError(err.response?.data?.error || 'Could not save.'); }
  }
  return (
    <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 220 }}>
        <strong>Normal damage: {fmt(rule?.free_allowance ?? 20)} pcs per worker per day</strong>
        <div className="muted" style={{ fontSize: 12 }}>Damage up to this is not charged. Every piece above it is charged to the worker at the preform's cost, after a Production Manager approves.</div>
      </div>
      {canManage && !editing && <button className="btn secondary" type="button" onClick={() => { setValue(String(Number(rule?.free_allowance ?? 20))); setEditing(true); }}><Settings2 size={15} /> Change</button>}
      {editing && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input aria-label="Free allowance (pcs per day)" type="number" min="0" step="1" value={value} onChange={(e) => setValue(e.target.value)} style={{ width: 100 }} />
          <button className="btn" type="button" onClick={save}>Save</button>
          <button className="btn secondary" type="button" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      )}
      {error && <div className="error-box" role="alert" style={{ width: '100%' }}><AlertCircle size={15} /> {error}</div>}
    </div>
  );
}

function LogForm({ rule, workers, onSaved }) {
  const last = readLast();
  const [f, setF] = useState({ log_date: todayIso(), shift: 'Morning', worker_id: '', machine_id: '', preform_product_id: last.preform_product_id || '',
    bottle_product_id: last.bottle_product_id || '', raw_warehouse_id: last.raw_warehouse_id || '', bottle_warehouse_id: last.bottle_warehouse_id || '',
    good_qty: '', damaged_qty: '', damage_reason: '' });
  const [products, setProducts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [machines, setMachines] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [many, setMany] = useState(false); // one worker, or the whole day of several workers at once
  const [rows, setRows] = useState({}); // worker id -> { good, damaged, reason }
  useEffect(() => {
    client.get('/products?type=raw_material&is_active=true').then((r) => setProducts(r.data.data || [])).catch(() => {});
    client.get('/warehouses').then((r) => setWarehouses((r.data.data || []).filter((w) => w.is_active && w.type === 'raw_material'))).catch(() => {});
    client.get('/production/machines').then((r) => setMachines((r.data.data || []).filter((m) => m.status !== 'retired'))).catch(() => {});
  }, []);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const preform = products.find((p) => String(p.id) === String(f.preform_product_id));
  const charge = previewCharge(f.damaged_qty, rule?.free_allowance ?? 20, preform?.unit_cost);

  const setRow = (id, k, v) => setRows((p) => ({ ...p, [id]: { ...(p[id] || {}), [k]: v } }));
  const filled = workers.filter((w) => { const r = rows[w.id] || {}; return (r.good !== undefined && r.good !== '') || Number(r.damaged) > 0; });

  async function submitMany(e) {
    e.preventDefault();
    setError(null);
    if (!f.preform_product_id || !f.bottle_product_id) return setError('Choose the preform and the empty bottle item.');
    if (!f.raw_warehouse_id || !f.bottle_warehouse_id) return setError('Choose where the preforms come from and where the empty bottles go.');
    if (!filled.length) return setError('Enter the bottles of at least one worker.');
    for (const w of filled) {
      const r = rows[w.id];
      if (Number(r.damaged) > 0 && !(r.reason || '').trim()) return setError(`${w.full_name}: give the reason for the damaged bottles.`);
    }
    setBusy(true);
    try {
      const body = { log_date: f.log_date, shift: f.shift, machine_id: f.machine_id ? Number(f.machine_id) : null, preform_product_id: Number(f.preform_product_id),
        bottle_product_id: Number(f.bottle_product_id), raw_warehouse_id: Number(f.raw_warehouse_id), bottle_warehouse_id: Number(f.bottle_warehouse_id),
        rows: filled.map((w) => { const r = rows[w.id]; return { worker_id: w.id, good_qty: Number(r.good) || 0, damaged_qty: Number(r.damaged) || 0, damage_reason: (r.reason || '').trim() || undefined }; }) };
      const r = await client.post('/production/blow/logs/bulk', body);
      saveLast({ preform_product_id: f.preform_product_id, bottle_product_id: f.bottle_product_id, raw_warehouse_id: f.raw_warehouse_id, bottle_warehouse_id: f.bottle_warehouse_id });
      setRows({});
      onSaved(r.data.data);
    } catch (err) { setError(err.response?.data?.error || 'Could not save the day. Nothing was saved.'); }
    finally { setBusy(false); }
  }

  async function submit(e) {
    if (many) return submitMany(e);
    e.preventDefault();
    setError(null);
    if (!f.worker_id) return setError('Choose the worker.');
    if (!f.preform_product_id || !f.bottle_product_id) return setError('Choose the preform and the empty bottle item.');
    if (!f.raw_warehouse_id || !f.bottle_warehouse_id) return setError('Choose where the preforms come from and where the empty bottles go.');
    if (f.good_qty === '' || Number(f.good_qty) < 0) return setError('Enter the good empty bottles produced.');
    if (Number(f.damaged_qty) > 0 && !f.damage_reason.trim()) return setError('Give the reason for the damaged bottles.');
    setBusy(true);
    try {
      const body = { ...f, worker_id: Number(f.worker_id), machine_id: f.machine_id ? Number(f.machine_id) : null, preform_product_id: Number(f.preform_product_id),
        bottle_product_id: Number(f.bottle_product_id), raw_warehouse_id: Number(f.raw_warehouse_id), bottle_warehouse_id: Number(f.bottle_warehouse_id),
        good_qty: Number(f.good_qty), damaged_qty: Number(f.damaged_qty) || 0, damage_reason: f.damage_reason.trim() || undefined };
      const r = await client.post('/production/blow/logs', body);
      saveLast({ preform_product_id: f.preform_product_id, bottle_product_id: f.bottle_product_id, raw_warehouse_id: f.raw_warehouse_id, bottle_warehouse_id: f.bottle_warehouse_id });
      setF((p) => ({ ...p, worker_id: '', good_qty: '', damaged_qty: '', damage_reason: '' }));
      onSaved(r.data.data);
    } catch (err) { setError(err.response?.data?.error || 'Could not save the log.'); }
    finally { setBusy(false); }
  }

  return (
    <form className="card" onSubmit={submit} aria-label="Blow moulding daily log">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ marginTop: 0 }}>{many ? "Record the day of several workers" : "Record a worker's day"}</h3>
        <button type="button" className="secondary" onClick={() => { setMany((m) => !m); setError(null); }}>{many ? 'One worker only' : 'Several workers at once'}</button>
      </div>
      {error && <div className="error-box" role="alert"><AlertCircle size={15} /> {error}</div>}
      <div className="form-grid">
        <div className="form-field"><label htmlFor="bl-date">Date</label><input id="bl-date" type="date" max={todayIso()} value={f.log_date} onChange={set('log_date')} /></div>
        <div className="form-field"><label htmlFor="bl-shift">Shift</label>
          <select id="bl-shift" value={f.shift} onChange={set('shift')}><option>Morning</option><option>Afternoon</option><option>Night</option></select></div>
        {!many && <div className="form-field"><label htmlFor="bl-worker">Worker</label>
          <select id="bl-worker" value={f.worker_id} onChange={set('worker_id')}>
            <option value="">Choose a worker…</option>
            {workers.map((w) => <option key={w.id} value={w.id}>{w.full_name} ({w.code})</option>)}
          </select></div>}
        <div className="form-field"><label htmlFor="bl-machine">Blow machine (optional)</label>
          <select id="bl-machine" value={f.machine_id} onChange={set('machine_id')}>
            <option value="">—</option>
            {machines.map((m) => <option key={m.id} value={m.id}>{m.name || m.code} ({m.code})</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="bl-pre">Preform used</label>
          <select id="bl-pre" value={f.preform_product_id} onChange={set('preform_product_id')}>
            <option value="">Choose the preform…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="bl-bot">Empty bottle produced</label>
          <select id="bl-bot" value={f.bottle_product_id} onChange={set('bottle_product_id')}>
            <option value="">Choose the empty bottle item…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="bl-rw">Preforms taken from</label>
          <select id="bl-rw" value={f.raw_warehouse_id} onChange={set('raw_warehouse_id')}>
            <option value="">Choose a store…</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="bl-bw">Empty bottles kept in</label>
          <select id="bl-bw" value={f.bottle_warehouse_id} onChange={set('bottle_warehouse_id')}>
            <option value="">Choose a store…</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></div>
        {!many && <><div className="form-field"><label htmlFor="bl-good">Good empty bottles (pcs)</label><input id="bl-good" type="number" min="0" step="1" value={f.good_qty} onChange={set('good_qty')} /></div>
        <div className="form-field"><label htmlFor="bl-dmg">Damaged / lost (pcs)</label><input id="bl-dmg" type="number" min="0" step="1" value={f.damaged_qty} onChange={set('damaged_qty')} /></div>
        <div className="form-field span-2"><label htmlFor="bl-reason">Reason for the damage</label>
          <input id="bl-reason" value={f.damage_reason} onChange={set('damage_reason')} placeholder="e.g. mould too hot, bottles burst" /></div></>}
      </div>
      {many && (
        <div style={{ overflowX: 'auto' }}>
          <p className="muted" style={{ margin: '8px 0' }}>One row per worker. Leave a worker empty if he did not work today. If one row is refused, nothing is saved.</p>
          <table className="simple-table" style={{ width: '100%' }} aria-label="Workers of the day">
            <thead><tr><th>Worker</th><th>Good empty bottles</th><th>Damaged / lost</th><th>Reason for the damage</th><th>Charge</th></tr></thead>
            <tbody>{workers.map((w) => {
              const r = rows[w.id] || {};
              const c = previewCharge(r.damaged, rule?.free_allowance ?? 20, preform?.unit_cost);
              return (
                <tr key={w.id}>
                  <td>{w.full_name} <span className="muted">({w.code})</span></td>
                  <td><input type="number" min="0" step="1" aria-label={`Good bottles of ${w.full_name}`} value={r.good ?? ''} onChange={(e) => setRow(w.id, 'good', e.target.value)} style={{ width: 110 }} /></td>
                  <td><input type="number" min="0" step="1" aria-label={`Damaged bottles of ${w.full_name}`} value={r.damaged ?? ''} onChange={(e) => setRow(w.id, 'damaged', e.target.value)} style={{ width: 110 }} /></td>
                  <td><input aria-label={`Reason for ${w.full_name}`} value={r.reason ?? ''} onChange={(e) => setRow(w.id, 'reason', e.target.value)} placeholder="only if damaged" /></td>
                  <td>{Number(r.damaged) > 0 ? (c.chargeable > 0 ? <strong style={{ color: 'var(--danger, #dc2626)' }}>{money(c.amount)}</strong> : <span className="muted">none</span>) : '—'}</td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}
      {!many && Number(f.damaged_qty) > 0 && (
        <p role="status" style={{ fontSize: 13, color: charge.chargeable > 0 ? 'var(--danger, #dc2626)' : 'var(--success, #16a34a)' }}>
          {charge.chargeable > 0
            ? <>Above the normal {fmt(rule?.free_allowance ?? 20)} pcs: <strong>{fmt(charge.chargeable)} pcs × {money(preform?.unit_cost)} = {money(charge.amount)}</strong> chargeable to the worker (needs a Production Manager's approval).</>
            : <>Within the normal {fmt(rule?.free_allowance ?? 20)} pcs: nothing is charged.</>}
        </p>
      )}
      <div className="form-actions"><button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : many ? `Save ${filled.length || ''} log${filled.length === 1 ? '' : 's'}`.replace('  ', ' ') : 'Save log'}</button></div>
    </form>
  );
}

function DecisionPanel({ log, mode, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function send(decision) {
    setError(null);
    if (note.trim().length < 3) return setError('Write a note of at least 3 characters.');
    setBusy(true);
    try {
      if (mode === 'void') await client.post(`/production/blow/logs/${log.id}/void`, { reason: note.trim() });
      else await client.post(`/production/blow/logs/${log.id}/decision`, { decision, note: note.trim() });
      onDone();
    } catch (err) { setError(err.response?.data?.error || 'Could not save.'); }
    finally { setBusy(false); }
  }
  return (
    <div className="card" role="dialog" aria-label={mode === 'void' ? 'Void log' : 'Decide charge'} style={{ borderColor: 'var(--primary)' }}>
      <strong>{log.worker_name} · {String(log.log_date).slice(0, 10)}</strong>
      <p style={{ margin: '6px 0', fontSize: 13 }}>
        {mode === 'void'
          ? 'Voiding returns the preforms to stock and removes the empty bottles. Use it for a wrong entry.'
          : <>Damaged {fmt(log.damaged_qty)} pcs, normal {fmt(log.allowance_qty)} → chargeable <strong>{fmt(log.chargeable_qty)} pcs = {money(log.charge_amount)}</strong>. Reason given: {log.damage_reason || '—'}</>}
      </p>
      {error && <div className="error-box" role="alert"><AlertCircle size={15} /> {error}</div>}
      <div className="form-field"><label htmlFor="bd-note">{mode === 'void' ? 'Why void it? (required)' : 'Note (required)'}</label>
        <textarea id="bd-note" rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'void' ? 'e.g. entered for the wrong worker' : 'e.g. checked the rejects bin, count confirmed'} /></div>
      <div className="form-actions">
        {mode === 'void'
          ? <button className="btn" type="button" disabled={busy} onClick={() => send()}><Ban size={15} /> Void log</button>
          : <>
            <button className="btn" type="button" disabled={busy} onClick={() => send('approve')}><CheckCircle2 size={15} /> Approve charge</button>
            <button className="btn secondary" type="button" disabled={busy} onClick={() => send('waive')}><XCircle size={15} /> Waive (not the worker's fault)</button>
          </>}
        <button className="btn secondary" type="button" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function BlowDailyLogTab() {
  const { user } = useAuth();
  const canManage = MANAGERS.includes(user?.role);
  const [range, setRange] = useState({ from: daysAgo(6), to: todayIso() });
  const [message, setMessage] = useState(null);
  const [acting, setActing] = useState(null); // { log, mode }
  const [hideTest, setHideTest] = useState(true);
  const rules = useApi('/production/blow/rules');
  const workers = useApi('/production/blow/workers');
  const logs = useApi(`/production/blow/logs?from=${range.from}&to=${range.to}`, [range.from, range.to]);
  const rows = (logs.rows || []).filter((l) => !hideTest || !isTestWorker(l.worker_code));
  const blowWorkers = (workers.rows || []).filter((w) => w.station === 'blow' && (!hideTest || !isTestWorker(w.code)));
  const totals = useMemo(() => rows.filter((l) => l.status !== 'voided').reduce((t, l) => ({
    good: t.good + Number(l.good_qty), damaged: t.damaged + Number(l.damaged_qty), pending: t.pending + (l.status === 'recorded' && Number(l.chargeable_qty) > 0 ? 1 : 0)
  }), { good: 0, damaged: 0, pending: 0 }), [rows]);

  const columns = [
    { key: 'log_date', header: 'Date', render: (l) => String(l.log_date).slice(0, 10) },
    { key: 'worker_name', header: 'Worker', render: (l) => `${l.worker_name} (${l.worker_code})` },
    { key: 'good_qty', header: 'Good', render: (l) => fmt(l.good_qty) },
    { key: 'damaged_qty', header: 'Damaged', render: (l) => fmt(l.damaged_qty) },
    { key: 'loss_pct', header: 'Loss %', render: (l) => (l.loss_pct == null ? '—' : `${Number(l.loss_pct).toFixed(2)}%`) },
    { key: 'chargeable_qty', header: 'Above normal', render: (l) => (Number(l.chargeable_qty) > 0 ? <strong style={{ color: 'var(--danger, #dc2626)' }}>{fmt(l.chargeable_qty)} pcs · {money(l.charge_amount)}</strong> : '—'), searchText: (l) => String(l.chargeable_qty) },
    { key: 'damage_reason', header: 'Reason', render: (l) => l.damage_reason || '—' },
    { key: 'status', header: 'Status', render: (l) => <span style={{ color: STATUS[l.status]?.color }}>{STATUS[l.status]?.label || l.status}{l.decision_note ? ` — ${l.decision_note}` : ''}</span>, searchText: (l) => STATUS[l.status]?.label || l.status },
    ...(canManage ? [{ key: 'actions', header: '', render: (l) => (
      <div style={{ display: 'flex', gap: 6 }}>
        {l.status === 'recorded' && Number(l.chargeable_qty) > 0 && <button className="btn" type="button" onClick={() => setActing({ log: l, mode: 'decide' })}>Decide…</button>}
        {(l.status === 'recorded' || l.status === 'charge_waived') && <button className="btn secondary" type="button" onClick={() => setActing({ log: l, mode: 'void' })}>Void…</button>}
      </div>
    ), searchText: () => '' }] : [])
  ];

  const refresh = (msg) => { setMessage(msg); setActing(null); logs.reload(); };
  return (
    <div>
      <AllowanceBar rule={rules.rows} canManage={canManage} onSaved={() => { rules.reload(); setMessage('Normal-damage allowance saved. It applies to logs recorded from now on.'); }} />
      {message && <div className="success-box" role="status">{message}</div>}
      {canManage && (blowWorkers.length
        ? <LogForm rule={rules.rows} workers={blowWorkers} onSaved={(l) => refresh(Number(l.chargeable_qty) > 0
            ? `Saved. ${fmt(l.chargeable_qty)} pcs above normal (${money(l.charge_amount)}) wait for a Production Manager's decision.`
            : 'Saved. The damage is within the normal allowance; nothing is charged.')} />
        : <div className="card muted">Add the blow workers first (Blow Moulding → Workers).</div>)}
      {acting && <DecisionPanel log={acting.log} mode={acting.mode} onClose={() => setActing(null)} onDone={() => refresh(acting.mode === 'void' ? 'Log voided: preforms returned, empty bottles removed.' : 'Decision saved.')} />}
      <div className="card">
        <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap', marginBottom: 8 }}>
          <h3 style={{ margin: 0, flex: 1 }}>Daily logs</h3>
          <div className="form-field" style={{ margin: 0 }}><label htmlFor="bl-from">From</label><input id="bl-from" type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></div>
          <div className="form-field" style={{ margin: 0 }}><label htmlFor="bl-to">To</label><input id="bl-to" type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></div>
          <HideTest value={hideTest} onChange={setHideTest} />
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>
          Good {fmt(totals.good)} · damaged {fmt(totals.damaged)} ({totals.good + totals.damaged > 0 ? ((100 * totals.damaged) / (totals.good + totals.damaged)).toFixed(2) : '0.00'}%)
          {totals.pending > 0 && <> · <strong style={{ color: 'var(--danger, #dc2626)' }}>{totals.pending} charge{totals.pending > 1 ? 's' : ''} waiting for a decision</strong></>}
        </p>
        {logs.error && <div className="error-box" role="alert">{logs.error}</div>}
        <Table columns={columns} rows={rows} emptyText={logs.loading ? 'Loading…' : 'No blow logs in this period.'} searchable pageSize={20} />
      </div>
    </div>
  );
}

export function BlowDeductionsTab() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [hideTest, setHideTest] = useState(true);
  const { rows, error, loading } = useApi(`/production/blow/deductions?month=${month}`, [month]);
  const workers = (rows?.workers || []).filter((w) => !hideTest || !isTestWorker(w.worker_code));
  const total = workers.reduce((t, w) => ({ approved: t.approved + Number(w.approved_amount), pending: t.pending + Number(w.pending_amount) }), { approved: 0, pending: 0 });
  const columns = [
    { key: 'worker_name', header: 'Worker', render: (w) => `${w.worker_name} (${w.worker_code})` },
    { key: 'days', header: 'Days' },
    { key: 'good_qty', header: 'Good', render: (w) => fmt(w.good_qty) },
    { key: 'damaged_qty', header: 'Damaged', render: (w) => fmt(w.damaged_qty) },
    { key: 'loss_pct', header: 'Loss %', render: (w) => (w.loss_pct == null ? '—' : `${Number(w.loss_pct).toFixed(2)}%`) },
    { key: 'days_over_allowance', header: 'Days over normal' },
    { key: 'chargeable_qty', header: 'Pcs above normal', render: (w) => fmt(w.chargeable_qty) },
    { key: 'approved_amount', header: 'Deduct from salary', render: (w) => <strong style={{ color: Number(w.approved_amount) > 0 ? 'var(--danger, #dc2626)' : undefined }}>{money(w.approved_amount)}</strong>, searchText: (w) => money(w.approved_amount) },
    { key: 'pending_amount', header: 'Waiting for decision', render: (w) => money(w.pending_amount) },
    { key: 'waived_amount', header: 'Waived', render: (w) => money(w.waived_amount) }
  ];
  return (
    <div>
      <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
        <div className="form-field" style={{ margin: 0 }}><label htmlFor="bd-month">Month</label><input id="bd-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        <div style={{ flex: 1, fontSize: 13 }}>
          To deduct from salaries: <strong>{money(total.approved)}</strong>
          {total.pending > 0 && <> · still waiting for a decision: <strong>{money(total.pending)}</strong> (decide these in Daily Log before salaries)</>}
        </div>
        <HideTest value={hideTest} onChange={setHideTest} />
      </div>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Salary deductions — {month}</h3>
        <p className="muted" style={{ fontSize: 12 }}>Only approved charges are deducted. Hand this list to whoever prepares salaries.</p>
        <Table columns={columns} rows={workers} emptyText={loading ? 'Loading…' : 'No blow logs this month.'} sortable />
      </div>
    </div>
  );
}

export function BlowWorkersTab() {
  const { user } = useAuth();
  const canManage = MANAGERS.includes(user?.role);
  const [hideTest, setHideTest] = useState(true);
  const { rows, reload, loading } = useApi('/production/blow/workers?include_inactive=true');
  const [f, setF] = useState({ code: '', full_name: '', phone: '' });
  const [error, setError] = useState(null);
  async function add(e) {
    e.preventDefault();
    setError(null);
    if (!f.code.trim() || f.full_name.trim().length < 2) return setError('Enter a worker code and full name.');
    try { await client.post('/production/blow/workers', { code: f.code.trim(), full_name: f.full_name.trim(), phone: f.phone.trim() || undefined, station: 'blow' }); setF({ code: '', full_name: '', phone: '' }); reload(); }
    catch (err) { setError(err.response?.data?.error || 'Could not add the worker.'); }
  }
  async function toggle(w) {
    try { await client.put(`/production/blow/workers/${w.id}`, { is_active: !w.is_active }); reload(); }
    catch (err) { setError(err.response?.data?.error || 'Could not update the worker.'); }
  }
  const columns = [
    { key: 'code', header: 'Code' },
    { key: 'full_name', header: 'Name' },
    { key: 'station', header: 'Station' },
    { key: 'phone', header: 'Phone', render: (w) => w.phone || '—' },
    { key: 'is_active', header: 'Status', render: (w) => (w.is_active ? 'Active' : 'Inactive'), searchText: (w) => (w.is_active ? 'Active' : 'Inactive') },
    ...(canManage ? [{ key: 'act', header: '', render: (w) => <button className="btn secondary" type="button" onClick={() => toggle(w)}>{w.is_active ? 'Deactivate' : 'Activate'}</button>, searchText: () => '' }] : [])
  ];
  return (
    <div>
      {canManage && (
        <form className="card" onSubmit={add} aria-label="Add worker">
          <h3 style={{ marginTop: 0 }}>Add a blow worker</h3>
          {error && <div className="error-box" role="alert"><AlertCircle size={15} /> {error}</div>}
          <div className="form-grid">
            <div className="form-field"><label htmlFor="bw-code">Worker code</label><input id="bw-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="e.g. BLW-01" /></div>
            <div className="form-field"><label htmlFor="bw-name">Full name</label><input id="bw-name" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></div>
            <div className="form-field"><label htmlFor="bw-phone">Phone (optional)</label><input id="bw-phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
          </div>
          <div className="form-actions"><button className="btn" type="submit">Add worker</button></div>
        </form>
      )}
      <div className="card">
        <HideTest value={hideTest} onChange={setHideTest} />
        <Table columns={columns} rows={(rows || []).filter((w) => !hideTest || !isTestWorker(w.code))} emptyText={loading ? 'Loading…' : 'No workers yet.'} searchable />
      </div>
    </div>
  );
}

/** Every empty-bottle size the blow station has made: stock per store, cost, what was made, and which recipes use it. */
export function BlowBottlesTab() {
  const { rows, error, loading } = useApi('/production/blow/bottles');
  const list = rows || [];
  const showCost = list.some((b) => b.unit_cost !== undefined && b.unit_cost !== null);
  const columns = [
    { key: 'name', header: 'Empty bottle', render: (b) => <strong>{b.name}</strong> },
    { key: 'sku', header: 'Code' },
    { key: 'stock_qty', header: 'In stock', render: (b) => `${fmt(b.stock_qty)} ${b.unit || ''}`, searchText: (b) => String(b.stock_qty) },
    { key: 'stores', header: 'Where', render: (b) => (b.stores || []).map((s) => `${s.warehouse}: ${fmt(s.quantity)}`).join(' · ') || '—', searchText: (b) => (b.stores || []).map((s) => s.warehouse).join(' ') },
    ...(showCost ? [{ key: 'unit_cost', header: 'Cost each', render: (b) => `$${Number(b.unit_cost || 0).toFixed(4)}`, searchText: (b) => String(b.unit_cost) }] : []),
    { key: 'good_qty', header: 'Blown (good)', render: (b) => fmt(b.good_qty) },
    { key: 'damaged_qty', header: 'Damaged', render: (b) => fmt(b.damaged_qty) },
    { key: 'preforms', header: 'Made from', render: (b) => (b.preforms || []).join(', ') || '—', searchText: (b) => (b.preforms || []).join(' ') },
    { key: 'used_in', header: 'Used in recipes', render: (b) => (b.used_in || []).join(', ') || <span className="muted">not used yet</span>, searchText: (b) => (b.used_in || []).join(' ') },
    { key: 'last_log_date', header: 'Last blown', render: (b) => (b.last_log_date ? String(b.last_log_date).slice(0, 10) : '—') }
  ];
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Empty bottles</h3>
      <p className="muted" style={{ fontSize: 12 }}>Each size appears here the first time it is blown in the Daily Log. Stock moves with every log (and when a log is voided).</p>
      {error && <div className="error-box" role="alert">{error}</div>}
      <Table columns={columns} rows={list} emptyText={loading ? 'Loading…' : 'No empty bottles yet. Record a blow log first.'} searchable />
    </div>
  );
}
