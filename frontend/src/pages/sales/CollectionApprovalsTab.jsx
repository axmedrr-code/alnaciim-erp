import { useState } from 'react';
import { useApi } from '../../components/useApi';
import { useAuth } from '../../context/AuthContext';
import client from '../../api/client';

const money = (v) => `$${Number(v || 0).toFixed(2)}`;
const errText = (e, fallback) => e.response?.data?.error || fallback;
const METHOD = { cash: 'Cash', mobile_money: 'Mobile money', bank_transfer: 'Bank' };
const day = (d) => String(d || '').slice(0, 10);

// The money collected from a truck does not reach Finance at once: the Sales Manager confirms it, then the Cashier checks where the money is
// (cash in hand, a bank account, mobile money) and approves it; only that approval posts the accounting entry.
function Waiting({ title, hint, stage, canAct, actLabel, onAct, destinations, reload, setMessage, setError }) {
  const { rows, reload: reloadRows } = useApi(`/billing/payment-approvals?stage=${stage}`);
  const [picked, setPicked] = useState({});
  const [destination, setDestination] = useState('cash');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const list = rows || [];
  const ids = list.filter((r) => picked[r.id]).map((r) => r.id);
  const total = list.filter((r) => picked[r.id]).reduce((n, r) => n + r.amount, 0);
  const byCollector = list.reduce((m, r) => { (m[r.collector_name] = m[r.collector_name] || []).push(r); return m; }, {});

  async function run(fn) {
    setBusy(true); setError(null); setMessage(null);
    try { await fn(); setPicked({}); setReason(''); reloadRows(); reload(); } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }
  const act = () => run(async () => { setMessage(await onAct(ids, destination)); });
  const reject = () => run(async () => {
    const { data } = await client.post('/billing/payment-approvals/reject', { ids, reason });
    setMessage(`${data.data.rejected} rejected (${money(data.data.total)}): the customer owes it again.`);
  });

  return (
    <section className="card" aria-label={title} style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      <p className="muted" style={{ marginTop: 0 }}>{hint}</p>
      {!rows ? <p className="muted">Loading…</p> : !list.length ? <p className="muted">Nothing is waiting here.</p> : (
        <>
          {Object.entries(byCollector).map(([name, items]) => (
            <div key={name} style={{ marginBottom: 12 }}>
              <strong>{name}</strong> <span className="muted">· {items.length} collection(s) · {money(items.reduce((n, r) => n + r.amount, 0))}</span>
              <table className="simple-table" style={{ width: '100%' }} aria-label={`Collections of ${name}`}>
                <thead><tr><th /><th>Date</th><th>Customer</th><th>Receipt #</th><th>Type</th><th>Book no.</th><th>Method</th><th>Amount</th></tr></thead>
                <tbody>{items.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`Select ${r.receipt_number}`} checked={!!picked[r.id]} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })} /></td>
                    <td>{day(r.payment_date)}</td><td>{r.customer_name}</td><td>{r.receipt_number}</td><td>{r.is_sale ? 'Cash sale' : 'Collection'}</td><td>{r.book_number || '—'}</td><td>{METHOD[r.method] || r.method}</td><td>{money(r.amount)}</td>
                  </tr>))}</tbody>
              </table>
            </div>))}
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button type="button" className="secondary" onClick={() => setPicked(Object.fromEntries(list.map((r) => [r.id, true])))}>Select all</button>
            <span className="muted">{ids.length} selected · {money(total)}</span>
          </div>
          {canAct && (
            <div className="toolbar" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
              {destinations && (
                <select aria-label="Where is the money" value={destination} onChange={(e) => setDestination(e.target.value)}>
                  <option value="cash">Cash in hand</option>
                  {destinations.bank_accounts.map((b) => <option key={b.id} value={`bank:${b.id}`}>{b.name}{b.bank_name ? ` (${b.bank_name})` : ''}</option>)}
                </select>
              )}
              <button type="button" className="btn" disabled={busy || !ids.length} onClick={act}>{actLabel}</button>
              <input aria-label="Reason for rejecting" placeholder="Reason (needed to reject)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ minWidth: 220 }} />
              <button type="button" className="secondary" disabled={busy || !ids.length || reason.trim().length < 3} onClick={reject}>Reject selected</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default function CollectionApprovalsTab() {
  const { user } = useAuth();
  const role = user?.role;
  const isManager = role === 'Sales Manager' || role === 'Admin';
  const isCashier = role === 'Cashier' || role === 'Admin';
  const { rows: destinations } = useApi(isCashier ? '/billing/payment-destinations' : null);
  const { rows: history, reload: reloadHistory } = useApi('/billing/payment-approvals?stage=done');
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);

  const confirm = async (ids) => { const { data } = await client.post('/billing/payment-approvals/confirm', { ids }); return `${data.data.confirmed} confirmed (${money(data.data.total)}): they now wait for the Cashier.`; };
  const approve = async (ids, destination) => {
    const body = destination === 'cash' ? { ids, destination: 'cash' } : { ids, destination: 'bank', bank_account_id: Number(String(destination).split(':')[1]) };
    const { data } = await client.post('/billing/payment-approvals/approve', body);
    return `${data.data.approved} approved (${money(data.data.total)}): the accounting entry is posted.`;
  };

  return (
    <div>
      <p className="muted">Money the Drivers and Sales Reps take on their trucks (cash sales and collected debts). The Sales Manager confirms it, then the Cashier checks where the money is and approves it; only then does it reach Finance.</p>
      {message && <div className="success-box" role="status">{message}</div>}
      {error && <div className="error-box" role="alert">{String(error)}</div>}
      {isManager && <Waiting title="Waiting for the Sales Manager" hint="Confirm what the salesperson says he collected, or reject it with the reason." stage="manager" canAct actLabel="Confirm selected" onAct={confirm} reload={reloadHistory} setMessage={setMessage} setError={setError} />}
      {isCashier && <Waiting title="Waiting for the Cashier" hint="Check that the money is really there (cash in hand, bank account or mobile money), choose where it is, and approve." stage="cashier" canAct actLabel="Approve selected" onAct={approve} destinations={destinations} reload={reloadHistory} setMessage={setMessage} setError={setError} />}
      {!isManager && !isCashier && <p className="muted">Only the Sales Manager and the Cashier work here.</p>}
      <section className="card" aria-label="Last 30 days">
        <h3 style={{ marginTop: 0 }}>Last 30 days</h3>
        {!history ? <p className="muted">Loading…</p> : !history.length ? <p className="muted">No approved or rejected collections yet.</p> : (
          <table className="simple-table" style={{ width: '100%' }}>
            <thead><tr><th>Date</th><th>Collector</th><th>Customer</th><th>Receipt #</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>{history.map((r) => (
              <tr key={r.id}><td>{day(r.payment_date)}</td><td>{r.collector_name}</td><td>{r.customer_name}</td><td>{r.receipt_number}</td><td>{money(r.amount)}</td>
                <td>{r.approval_status === 'approved' ? 'Approved' : `Rejected: ${r.reject_reason || ''}`}</td></tr>))}</tbody>
          </table>
        )}
      </section>
    </div>
  );
}
