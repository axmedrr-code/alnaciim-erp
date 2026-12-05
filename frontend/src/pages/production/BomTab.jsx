import { useMemo, useState } from 'react';
import { Plus, X, CheckCircle2, AlertCircle, Eye } from 'lucide-react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';

function BomDetail({ bomId, onClose, canEdit, rawMaterials, onSaved }) {
  const { rows, reload } = useApi(`/production/bom/${bomId}`);
  const [editing, setEditing] = useState(false);
  const [lines, setLines] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  if (!rows) return <div className="card"><p className="muted">Loading…</p></div>;

  const startEdit = () => { setLines(rows.items.map((i) => ({ raw_material_product_id: String(i.raw_material_product_id), quantity_per_unit: String(Number(i.quantity_per_unit)) }))); setError(null); setEditing(true); };
  const setLine = (i, field, value) => setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, [field]: value } : l)));
  async function save(e) {
    e.preventDefault(); setError(null); setSaving(true);
    try {
      await client.put(`/production/bom/${bomId}`, { items: lines.map((l) => ({ raw_material_product_id: Number(l.raw_material_product_id), quantity_per_unit: Number(l.quantity_per_unit) })) });
      setEditing(false); reload(); onSaved && onSaved();
    } catch (err) { setError(err.response?.data?.error || 'Could not save the recipe'); } finally { setSaving(false); }
  }

  return (
    <div className="card">
      <div className="card__header">
        <h3>{rows.name} — {rows.product_name}</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          {canEdit && !editing && <button className="btn" onClick={startEdit}>Edit materials</button>}
          <button className="btn secondary" onClick={onClose}><X size={13} /> Close</button>
        </div>
      </div>
      {editing ? (
        <form onSubmit={save} aria-label="Edit materials">
          <p className="muted" style={{ marginTop: 0 }}>Change what one unit of {rows.product_name} uses, for example the empty bottle from the blow moulding station instead of the preform. Batches already completed keep what they used.</p>
          {error && <div className="error-box" role="alert"><AlertCircle size={15} /> {error}</div>}
          {lines.map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
              <select required aria-label={`Material ${i + 1}`} value={l.raw_material_product_id} onChange={(e) => setLine(i, 'raw_material_product_id', e.target.value)} style={{ flex: 2 }}>
                <option value="">Raw material…</option>
                {rawMaterials?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input required type="number" step="0.0001" aria-label={`Quantity ${i + 1}`} value={l.quantity_per_unit} onChange={(e) => setLine(i, 'quantity_per_unit', e.target.value)} style={{ flex: 1 }} />
              <button type="button" className="secondary" aria-label={`Remove material ${i + 1}`} disabled={lines.length < 2} onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}><X size={13} /></button>
            </div>
          ))}
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setLines((p) => [...p, { raw_material_product_id: '', quantity_per_unit: '' }])}><Plus size={13} /> Add Material</button>
            <button className="btn" type="submit" disabled={saving}><CheckCircle2 size={15} /> Save materials</button>
            <button type="button" className="secondary" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <Table
          columns={[
            { key: 'raw_material_name', header: 'Raw Material' },
            { key: 'quantity_per_unit', header: 'Qty per Unit', render: (r) => `${Number(r.quantity_per_unit).toLocaleString()} ${r.unit}` }
          ]}
          rows={rows.items}
        />
      )}
    </div>
  );
}

// under a material row: what is in stock, and whether it covers at least one unit
function StockNote({ item, haveStock, have, unit }) {
  if (!haveStock || !item.raw_material_product_id) return null;
  const per = Number(item.quantity_per_unit);
  const units = per > 0 ? Math.floor(have / per) : null;
  const bad = per > 0 && units < 1;
  return (
    <div className={bad ? 'error-text' : 'muted'} style={{ fontSize: 12, marginTop: 3, color: bad ? 'var(--danger, #b91c1c)' : undefined }} aria-label="Stock of this material">
      In stock: {have.toLocaleString()} {unit}
      {units != null && (bad ? ` — short: not enough for one unit (needs ${per.toLocaleString()})` : ` — enough for ${units.toLocaleString()} unit(s)`)}
    </div>
  );
}

export default function BomTab() {
  const { user } = useAuth();
  const canEdit = ['Admin', 'Production Manager'].includes(user?.role);
  const { rows, reload } = useApi('/production/bom');
  const { rows: finishedGoods } = useApi('/products?type=finished_good');
  const { rows: rawMaterials } = useApi('/products?type=raw_material');
  const [productId, setProductId] = useState('');
  const [name, setName] = useState('');
  const [items, setItems] = useState([{ raw_material_product_id: '', quantity_per_unit: '' }]);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [viewingId, setViewingId] = useState(null);
  // what is in the stores now, so the recipe can be checked against it while it is being made (not needed to save it)
  const { rows: stockRows } = useApi(showForm ? '/inventory/stock-levels' : null, [showForm]);
  const onHand = useMemo(() => {
    const m = new Map();
    for (const r of stockRows || []) m.set(Number(r.product_id), (m.get(Number(r.product_id)) || 0) + Number(r.quantity || 0));
    return m;
  }, [stockRows]);
  const unitOf = (id) => rawMaterials?.find((p) => String(p.id) === String(id))?.unit || '';
  const nameOf = (id) => rawMaterials?.find((p) => String(p.id) === String(id))?.name || '';
  const haveStock = stockRows != null;
  const stockOf = (id) => onHand.get(Number(id)) || 0;
  // for each chosen material with a quantity: how many units of the finished good the stock covers
  const checks = items.filter((it) => it.raw_material_product_id && Number(it.quantity_per_unit) > 0).map((it) => ({ id: it.raw_material_product_id, name: nameOf(it.raw_material_product_id), unit: unitOf(it.raw_material_product_id), per: Number(it.quantity_per_unit), have: stockOf(it.raw_material_product_id), units: Math.floor(stockOf(it.raw_material_product_id) / Number(it.quantity_per_unit)) }));
  const canMake = checks.length ? Math.min(...checks.map((c) => c.units)) : null;
  const short = checks.filter((c) => c.units < 1);

  // a product has only one bill of materials: say so before the Save fails
  const existingBom = productId ? rows?.find((b) => String(b.product_id) === String(productId)) : null;

  function updateItem(i, field, value) {
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, [field]: value } : it)));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    try {
      await client.post('/production/bom', {
        product_id: Number(productId),
        name,
        items: items.map((it) => ({ raw_material_product_id: Number(it.raw_material_product_id), quantity_per_unit: Number(it.quantity_per_unit) }))
      });
      setProductId(''); setName(''); setItems([{ raw_material_product_id: '', quantity_per_unit: '' }]);
      setShowForm(false);
      setSuccess('Bill of materials saved.');
      setTimeout(() => setSuccess(null), 4000);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create BOM');
    }
  }

  return (
    <div>
      <p className="muted">Defines how much of each raw material one unit of a finished good consumes. Used to auto-calculate consumption when a production batch is completed.</p>
      {success && <div className="success-box"><CheckCircle2 size={15} /> {success}</div>}
      <div className="toolbar">
        {canEdit && <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? <><X size={15} /> Cancel</> : <><Plus size={15} /> New Bill of Materials</>}</button>}
      </div>

      {showForm && (
        <form className="form-modern" onSubmit={handleSubmit}>
          <h3 className="form-modern__title">New Bill of Materials</h3>
          {error && <div className="error-box"><AlertCircle size={15} /> {error}</div>}
          <div className="form-section">
            <div className="form-section__title">Output</div>
            <div className="form-grid">
              <div className="form-field">
                <label>Finished Good</label>
                <select required value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Select…</option>
                  {finishedGoods?.map((p) => <option key={p.id} value={p.id}>{p.name}{rows?.some((b) => b.product_id === p.id) ? ' — has a BOM' : ''}</option>)}
                </select>
                {existingBom && <span style={{ fontSize: 12, color: 'var(--danger, #b91c1c)' }} role="alert">This product already has the Bill of Materials “{existingBom.name}”. A product can have only one: choose another product.</span>}
              </div>
              <div className="form-field">
                <label>BOM Name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            </div>
          </div>
          <div className="form-section">
            <div className="form-section__title">Materials per Unit</div>
            {items.map((it, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', gap: 10 }}>
                <select required value={it.raw_material_product_id} onChange={(e) => updateItem(i, 'raw_material_product_id', e.target.value)} style={{ flex: 2 }}>
                  <option value="">Raw material…</option>
                  {rawMaterials?.map((p) => <option key={p.id} value={p.id}>{p.name}{haveStock ? ` — in stock: ${stockOf(p.id).toLocaleString()} ${p.unit || ''}` : ''}</option>)}
                </select>
                <input required type="number" step="0.0001" placeholder="Qty per unit" value={it.quantity_per_unit} onChange={(e) => updateItem(i, 'quantity_per_unit', e.target.value)} style={{ flex: 1 }} />
              </div>
              <StockNote item={it} haveStock={haveStock} have={stockOf(it.raw_material_product_id)} unit={unitOf(it.raw_material_product_id)} />
              </div>
            ))}
            {haveStock && checks.length > 0 && (
              <div className={short.length ? 'warning-box' : 'muted'} role="status" aria-label="Stock check" style={{ margin: '8px 0' }}>
                {short.length > 0
                  ? <>Not enough stock to make even one unit: {short.map((c, k) => <span key={c.id}>{k ? '; ' : ''}<strong>{c.name}</strong> (in stock {c.have.toLocaleString()} {c.unit}, one unit needs {c.per.toLocaleString()})</span>)}. You can still save the BOM.</>
                  : <>With the stock in the stores now you can make <strong>{canMake.toLocaleString()}</strong> unit(s){checks.length > 1 ? <>, limited by <strong>{checks.find((c) => c.units === canMake).name}</strong></> : null}.</>}
              </div>
            )}
            <button type="button" className="secondary" onClick={() => setItems((p) => [...p, { raw_material_product_id: '', quantity_per_unit: '' }])}><Plus size={13} /> Add Material</button>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit" disabled={!!existingBom}><CheckCircle2 size={15} /> Save BOM</button>
            <button type="button" className="secondary" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card">
        <Table
          columns={[
            { key: 'product_name', header: 'Product' },
            { key: 'name', header: 'BOM Name' },
            { key: 'is_active', header: 'Status', render: (r) => <span className={`badge badge--${r.is_active ? 'ok' : 'low'}`}>{r.is_active ? 'Active' : 'Inactive'}</span> },
            { key: 'actions', header: '', sortable: false, render: (b) => <button className="btn secondary" onClick={() => setViewingId(b.id)}><Eye size={13} /> View</button> }
          ]}
          rows={rows}
          emptyText="No bills of materials defined yet."
          searchable searchPlaceholder="Search BOMs…" sortable
        />
      </div>

      {viewingId && <BomDetail key={viewingId} bomId={viewingId} onClose={() => setViewingId(null)} canEdit={canEdit} rawMaterials={rawMaterials} onSaved={() => { setSuccess('Materials saved.'); setTimeout(() => setSuccess(null), 4000); reload(); }} />}
    </div>
  );
}
