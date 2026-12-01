import { useEffect, useState } from 'react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import CustomerImport from './CustomerImport';

const EMPTY_FORM = { code: '', name: '', type: 'retail', phone: '', city: '', qaade_id: '', business_line: '' };
const PAGE_SIZE = 25;
const BUSINESS_LINES = [['', 'Not classified'], ['bulk_water', 'Bulk Water (tank / drum)'], ['ice', 'Ice'], ['bottled_water', 'Bottled Water'], ['both', 'Ice + Bottled Water']];
const STATUS_BADGE = { active: 'ok', inactive: 'low', suspended: 'pending', closed: 'low' };

function StatementModal({ customerId, onClose }) {
  const { user } = useAuth();
  const canReverse = ['Admin', 'Sales Manager', 'Finance Officer'].includes(user?.role);
  const { rows, reload } = useApi(`/customers/${customerId}/statement`);
  if (!rows) return <div className="card"><p className="muted">Loading statement…</p></div>;

  async function reversePayment(r) {
    const reason = window.prompt(`Reverse payment ${r.reference}? This reinstates the receivable. Reason (optional):`);
    if (reason === null) return;
    try {
      await client.post(`/sales/orders/${r.sales_order_id}/payments/${r.payment_id}/reverse`, { reason: reason || undefined });
      reload();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to reverse payment');
    }
  }

  return (
    <div className="card">
      <div className="toolbar" style={{ justifyContent: 'space-between' }}>
        <strong>Account Statement — {rows.customer.name} {rows.customer.hno ? `(${rows.customer.hno})` : ''}</strong>
        <button className="btn secondary" onClick={onClose}>Close</button>
      </div>
      <Table
        columns={[
          { key: 'entry_date', header: 'Date', render: (r) => String(r.entry_date).slice(0, 10) },
          { key: 'entry_type', header: 'Type', render: (r) => <span className={`badge badge--${r.entry_type === 'invoice' ? 'pending' : 'ok'}`}>{r.entry_type}</span> },
          { key: 'reference', header: 'Reference' },
          { key: 'amount', header: 'Amount', render: (r) => `${Number(r.amount) < 0 ? '-' : ''}$${Math.abs(Number(r.amount)).toFixed(2)}` },
          { key: 'running_balance', header: 'Running Balance', render: (r) => `$${Number(r.running_balance).toFixed(2)}` },
          canReverse && { key: 'actions', header: '', render: (r) => r.entry_type === 'payment' && <button className="btn secondary" onClick={() => reversePayment(r)}>Reverse</button> }
        ].filter(Boolean)}
        rows={rows.statement}
        emptyText="No invoices or payments recorded for this customer yet."
      />
      <p style={{ marginTop: 12, fontWeight: 600 }}>Closing Balance: ${Number(rows.closing_balance).toFixed(2)}</p>
    </div>
  );
}

function ActivityModal({ customerId, onClose }) {
  const { rows } = useApi(`/customers/${customerId}/activity`);
  if (!rows) return <div className="card"><p className="muted">Loading activity…</p></div>;

  const EVENT_BADGE = { order_created: 'pending', delivery: 'info', payment: 'ok' };

  return (
    <div className="card">
      <div className="toolbar" style={{ justifyContent: 'space-between' }}>
        <strong>Activity History — {rows.customer.name}</strong>
        <button className="btn secondary" onClick={onClose}>Close</button>
      </div>
      <Table
        columns={[
          { key: 'event_date', header: 'Date', render: (r) => r.event_date ? new Date(r.event_date).toLocaleString() : '—' },
          { key: 'event_type', header: 'Event', render: (r) => <span className={`badge badge--${EVENT_BADGE[r.event_type] || 'info'}`}>{r.event_type.replace('_', ' ')}</span> },
          { key: 'reference', header: 'Reference' },
          { key: 'details', header: 'Details' }
        ]}
        rows={rows.activity}
        emptyText="No activity recorded for this customer yet."
      />
    </div>
  );
}

export default function CustomersTab() {
  const { user } = useAuth();
  const canEdit = ['Admin', 'Sales Manager'].includes(user?.role);
  const [showImport, setShowImport] = useState(false);
  // The company has ~14,000 customers: the list is searched and shown one page at a time.
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search.trim()); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const listUrl = `/customers?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}${debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : ''}`;
  const { rows, reload, loading, meta } = useApi(listUrl, [listUrl]);
  const total = meta?.total ?? rows?.length ?? 0;
  const { rows: qaades } = useApi('/qaades');
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(null);
  const [statementCustomerId, setStatementCustomerId] = useState(null);
  const [activityCustomerId, setActivityCustomerId] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    try {
      await client.post('/customers', { ...form, qaade_id: form.qaade_id ? Number(form.qaade_id) : undefined, business_line: form.business_line || null });
      setForm(EMPTY_FORM);
      setShowForm(false);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create customer');
    }
  }

  async function updateBusinessLine(id, business_line) {
    try { await client.put(`/customers/${id}`, { business_line: business_line || null }); setError(null); reload(); }
    catch (err) { setError(err.response?.data?.error || 'Could not change the business line'); }
  }

  async function updateStatus(id, status) {
    await client.put(`/customers/${id}`, { status });
    reload();
  }

  return (
    <div>
      <div className="toolbar">
        {canEdit && <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? 'Cancel' : '+ New Customer'}</button>}
        {canEdit && <button className="btn secondary" onClick={() => setShowImport((s) => !s)}>{showImport ? 'Close import' : 'Import from Excel'}</button>}
        <input aria-label="Search customers" placeholder="Search by name, code, HNO or phone…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
      </div>
      {canEdit && showImport && <CustomerImport onDone={() => reload && reload()} />}
      {error && !showForm && <div className="error-box">{error}</div>}

      {showForm && (
        <form className="stacked-form card" onSubmit={handleSubmit}>
          {error && <div className="error-box" style={{ gridColumn: '1/-1' }}>{error}</div>}
          <label>Code<input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
          <label>Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="retail">Retail</option>
              <option value="wholesale">Wholesale</option>
              <option value="distributor">Distributor</option>
              <option value="tanker">Tanker</option>
            </select>
          </label>
          <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
          <label>City<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
          <label>Business line
            <select value={form.business_line} onChange={(e) => setForm({ ...form, business_line: e.target.value })}>
              {BUSINESS_LINES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>Qaade (Route)
            <select value={form.qaade_id} onChange={(e) => setForm({ ...form, qaade_id: e.target.value })}>
              <option value="">Unassigned</option>
              {qaades?.map((q) => <option key={q.id} value={q.id}>{q.name} ({q.qaade_code})</option>)}
            </select>
          </label>
          <div><button className="btn" type="submit">Save</button></div>
        </form>
      )}

      <div className="card table-wrap">
        <table>
          <thead>
            <tr><th>HNO</th><th>Code</th><th>Name</th><th>Type</th><th>Phone</th><th>City</th><th>Qaade</th><th>Business line</th><th>Credit Limit</th><th>Status</th><th style={{ minWidth: 180 }}>Actions</th></tr>
          </thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id}>
                <td>{c.hno || '—'}</td>
                <td>{c.code}</td>
                <td>{c.name}</td>
                <td>{c.type}</td>
                <td>{c.phone}</td>
                <td>{c.city}</td>
                <td>{c.qaade_name || '—'}</td>
                <td>
                  {canEdit ? (
                    <select aria-label={`Business line of ${c.name}`} value={c.business_line || ''} onChange={(e) => updateBusinessLine(c.id, e.target.value)} style={{ padding: '2px 6px' }}>
                      {BUSINESS_LINES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  ) : (BUSINESS_LINES.find(([v]) => v === (c.business_line || ''))?.[1])}
                </td>
                <td>${Number(c.credit_limit).toFixed(2)}</td>
                <td>
                  {canEdit ? (
                    <select value={c.status} onChange={(e) => updateStatus(c.id, e.target.value)} style={{ padding: '2px 6px' }}>
                      <option value="active">active</option>
                      <option value="inactive">inactive</option>
                      <option value="suspended">suspended</option>
                      <option value="closed">closed</option>
                    </select>
                  ) : (
                    <span className={`badge badge--${STATUS_BADGE[c.status]}`}>{c.status}</span>
                  )}
                </td>
                <td style={{ display: 'flex', gap: 6 }}>
                  <button className="btn secondary" onClick={() => setStatementCustomerId(c.id)}>Statement</button>
                  <button className="btn secondary" onClick={() => setActivityCustomerId(c.id)}>Activity</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && !rows ? <p className="muted">Loading…</p> : !rows?.length && <p className="muted">{debouncedSearch ? 'No customer matches the search.' : 'No customers yet.'}</p>}
        {total > 0 && (
          <div className="toolbar" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <span className="muted">Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total.toLocaleString()}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button className="btn secondary" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <button className="btn secondary" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>Next</button>
            </span>
          </div>
        )}
      </div>

      {statementCustomerId && <StatementModal customerId={statementCustomerId} onClose={() => setStatementCustomerId(null)} />}
      {activityCustomerId && <ActivityModal customerId={activityCustomerId} onClose={() => setActivityCustomerId(null)} />}
    </div>
  );
}
