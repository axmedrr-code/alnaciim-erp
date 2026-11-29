import { useState } from 'react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const STORE_ROLES = ['Admin', 'Storekeeper', 'Inventory Manager'];
// Rows left by the automated test suites (their accounts are all named "E2E …", their stores carry these prefixes).
export const isTestRequisition = (r) => /^E2E /.test(r.requester_name || '');
export const isTestWarehouse = (w) => /^(TST|E2E|PWUI)-/i.test(w.code || '') || /^(E2E|TST|UATWF|WSEP|PWUI)\b|Warehouse renamed|^Truck (E2E|TST)/i.test(w.name || '');
const fmtQty = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

export default function MaterialIssuesTab() {
  const { user } = useAuth();
  const canIssue = STORE_ROLES.includes(user?.role);
  const canInspectStock = canIssue || user?.role === 'Operation Manager';
  const [version, setVersion] = useState(0);
  const { rows: issues } = useApi('/procurement/issues', [version]);
  const { rows: requisitions } = useApi('/procurement/requisitions', [version]);
  const { rows: warehouses } = useApi(canIssue ? '/warehouses' : null, [canIssue]);
  const [requisitionId, setRequisitionId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [eligible, setEligible] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [notes, setNotes] = useState('');
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hideTest, setHideTest] = useState(true);
  // Stock per warehouse for the selected requisition's items: only stores that actually hold them are offered.
  const [stockByWh, setStockByWh] = useState(null);

  async function loadRequisition(id) {
    setRequisitionId(id); setEligible(null); setQuantities({}); setError(''); setWarehouseId(''); setStockByWh(null);
    if (!id || !canInspectStock) return;
    try {
      const res = await client.get('/procurement/issues/issuable/' + id);
      setEligible(res.data.data);
      if (!canIssue) return;
      const lines = (res.data.data.lines || []).filter((l) => l.product_id && l.available_to_issue > 0);
      const byWh = {};
      for (const productId of [...new Set(lines.map((l) => l.product_id))]) {
        const levels = (await client.get('/inventory/stock-levels?product_id=' + productId)).data.data || [];
        for (const sl of levels) {
          if (!(Number(sl.quantity) > 0)) continue;
          const line = lines.find((l) => Number(l.product_id) === Number(sl.product_id));
          (byWh[sl.warehouse_id] = byWh[sl.warehouse_id] || []).push(`${line ? line.item_name : sl.product_name} ${fmtQty(sl.quantity)} ${sl.unit || ''}`.trim());
        }
      }
      setStockByWh(byWh);
      const candidates = (warehouses || []).filter((w) => w.is_active !== false && byWh[w.id] && !(hideTest && isTestWarehouse(w)));
      if (candidates.length === 1) setWarehouseId(String(candidates[0].id));
    } catch (e) { setError(e.response?.data?.error || e.message); }
  }

  async function createIssue(e) {
    e.preventDefault(); setError('');
    const lines = (eligible?.lines || []).filter((line) => Number(quantities[line.requisition_line_id]) > 0)
      .map((line) => ({ requisition_line_id: line.requisition_line_id, quantity: Number(quantities[line.requisition_line_id]) }));
    if (!lines.length || !warehouseId) { setError('Select a warehouse and enter at least one quantity to issue.'); return; }
    setBusy(true);
    try {
      await client.post('/procurement/issues', { requisition_id: Number(requisitionId), warehouse_id: Number(warehouseId), notes: notes || null, lines });
      setRequisitionId(''); setWarehouseId(''); setEligible(null); setQuantities({}); setNotes('');
      setVersion((v) => v + 1);
    } catch (e2) { setError(e2.response?.data?.error || e2.message); }
    finally { setBusy(false); }
  }

  async function openIssue(row) {
    setError('');
    try { setDetail((await client.get('/procurement/issues/' + row.id)).data.data); }
    catch (e) { setError(e.response?.data?.error || e.message); }
  }

  const [disputeText, setDisputeText] = useState(null); // null = not disputing; string = dispute reason being typed

  async function confirmIssue(decision) {
    const comments = decision === 'dispute' ? (disputeText || '').trim() : '';
    if (decision === 'dispute' && comments.length < 3) { setError('Write what is wrong (quantity or condition) before disputing.'); return; }
    setError(''); setBusy(true);
    try {
      await client.post('/procurement/issues/' + detail.id + '/confirm', { decision, comments: comments || null });
      setDetail((await client.get('/procurement/issues/' + detail.id)).data.data);
      setDisputeText(null);
      setVersion((v) => v + 1);
    } catch (e) { setError(e.response?.data?.error || e.message); }
    finally { setBusy(false); }
  }

  const eligibleRequisitions = (requisitions || []).filter((r) => ['po_issued', 'fulfilled'].includes(r.status) && !(hideTest && isTestRequisition(r)));
  const warehouseOptions = stockByWh
    ? (warehouses || []).filter((w) => w.is_active !== false && stockByWh[w.id] && !(hideTest && isTestWarehouse(w)))
    : [];
  const issueColumns = [
    { key: 'issue_number', header: 'Issue No.' },
    { key: 'pr_number', header: 'Requisition' },
    { key: 'department_name', header: 'Department' },
    { key: 'warehouse_name', header: 'Warehouse' },
    { key: 'issued_by_name', header: 'Issued By' },
    { key: 'issued_at', header: 'Date', render: (r) => new Date(r.issued_at).toLocaleDateString() },
    { key: 'status', header: 'Status' },
    { key: 'open', header: '', sortable: false, render: (r) => <button className="btn secondary small" style={{ whiteSpace: 'nowrap' }} onClick={() => openIssue(r)}>{r.status === 'issued' ? 'View / Confirm' : 'View'}</button> }
  ];

  return <div>
    {error && <div className="alert alert--error" role="alert">{error}</div>}
    {canIssue && <form className="card" onSubmit={createIssue} style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>Issue Accepted Materials to a Department</h3>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, fontWeight: 400 }}>
          <input type="checkbox" checked={hideTest} onChange={(e) => { setHideTest(e.target.checked); loadRequisition(''); }} /> Hide automated-test data
        </label>
      </div>
      <div className="form-grid">
        <div className="form-field"><label>Approved Requisition</label>
          <select value={requisitionId} onChange={(e) => loadRequisition(e.target.value)} required>
            <option value="">Select requisition…</option>
            {eligibleRequisitions.map((r) => <option key={r.id} value={r.id}>{r.pr_number} · {r.title} · {r.status}</option>)}
          </select>
        </div>
        <div className="form-field"><label>Warehouse</label>
          <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required disabled={!requisitionId || !stockByWh}>
            <option value="">{!requisitionId ? 'Choose a requisition first…' : !stockByWh ? 'Checking stock…' : warehouseOptions.length ? 'Select warehouse…' : 'No store holds these items'}</option>
            {warehouseOptions.map((w) => <option key={w.id} value={w.id}>{w.name} — {stockByWh[w.id].join(' · ')}</option>)}
          </select>
          {requisitionId && stockByWh && !warehouseOptions.length && <span className="muted" style={{ fontSize: 12 }}>None of the stores you can issue from has these items in stock. Receive the goods (GRN) first.</span>}
        </div>
      </div>
      {eligible?.lines?.filter((l) => l.product_id && l.available_to_issue > 0).map((line) =>
        <div key={line.requisition_line_id} style={{ display: 'grid', gridTemplateColumns: '2fr repeat(5,1fr)', gap: 8, alignItems: 'center', margin: '8px 0' }}>
          <span>{line.item_name} ({line.unit})</span>
          <span>Requested: {line.requested}</span><span>Accepted: {line.accepted}</span>
          <span>Issued: {line.issued}</span><span>Available: {line.available_to_issue}</span>
          <input aria-label={'Issue quantity ' + line.item_name} type="number" min="0" max={line.available_to_issue} step="0.001"
            value={quantities[line.requisition_line_id] || ''} onChange={(e) => setQuantities((q) => ({ ...q, [line.requisition_line_id]: e.target.value }))} />
        </div>
      )}
      {eligible && <p className="muted">Only accepted stock can be issued. The recipient must confirm or dispute receipt; disputed issues are reversed in stock and the ledger.</p>}
      <div className="form-field"><label>Notes</label><input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <button className="btn" disabled={busy || !eligible}>{busy ? 'Processing…' : 'Issue Materials'}</button>
    </form>}

    <section className="card">
      <h3>Material Issue History & Confirmations</h3>
      <Table columns={issueColumns} rows={(issues || []).filter((m) => !(hideTest && /^E2E /.test(m.issued_by_name || '')))} searchable searchPlaceholder="Search issue, requisition, department…" sortable pageSize={12} emptyText="No material issues found." />
    </section>

    {detail && <div className="modal-backdrop" onClick={() => { setDetail(null); setDisputeText(null); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Material issue ${detail.issue_number}`} onClick={(e) => e.stopPropagation()}>
        <div className="page-header"><h2>{detail.issue_number} · {detail.department_name}</h2><button className="btn secondary" onClick={() => { setDetail(null); setDisputeText(null); }}>Close</button></div>
        <p>{detail.pr_number} · {detail.title} · {detail.warehouse_name} · <strong>{detail.status}</strong></p>
        <p className="muted" style={{ marginTop: -6 }}>Issued by {detail.issued_by_name}{detail.issued_at ? ` on ${new Date(detail.issued_at).toLocaleString()}` : ''}</p>
        <Table columns={[
          { key: 'item_name', header: 'Item' }, { key: 'product_name', header: 'Stock Product' },
          { key: 'quantity', header: 'Issued Qty' }, { key: 'unit', header: 'Unit' }, { key: 'unit_cost', header: 'Unit Cost' }
        ]} rows={detail.items || []} />
        {detail.can_confirm && disputeText === null && <div className="toolbar" style={{ marginTop: 12 }}>
          <button className="btn" disabled={busy} onClick={() => confirmIssue('confirm')}>Confirm Receipt</button>
          <button className="btn danger" disabled={busy} onClick={() => setDisputeText('')}>Dispute & Return…</button>
        </div>}
        {detail.can_confirm && disputeText !== null && <div style={{ marginTop: 12 }}>
          <div className="form-field"><label htmlFor="issue-dispute">What is wrong? (quantity or condition)</label>
            <textarea id="issue-dispute" rows="3" value={disputeText} onChange={(e) => setDisputeText(e.target.value)} placeholder="e.g. received 900 preforms, not 1,000; 2 cartons crushed" /></div>
          <div className="toolbar">
            <button className="btn danger" disabled={busy} onClick={() => confirmIssue('dispute')}>Dispute & return to stock</button>
            <button className="btn secondary" disabled={busy} onClick={() => setDisputeText(null)}>Back</button>
          </div>
        </div>}
        {!detail.can_confirm && detail.status === 'issued' && <p className="muted" style={{ marginTop: 12 }}>Waiting for confirmation by the requester or the head of {detail.department_name}. The storekeeper who issued it cannot confirm it.</p>}
        {detail.confirm_notes && <p><strong>Confirmation note:</strong> {detail.confirm_notes}</p>}
      </div>
    </div>}
  </div>;
}
