import { useState } from 'react';
import { useApi } from '../../components/useApi';
import client from '../../api/client';

// Import the customers of an Excel list for ONE salesperson: they become his customers (he finds only them on Truck Sales).
// A company with two places has one HNO for each place, so the two places are in the lists of two salespersons; an HNO that already
// belongs to another salesperson is never taken over (it comes back in the report).
export default function CustomerImport({ onDone }) {
  const { rows: crew } = useApi('/trucks/crew');
  const reps = (crew || []).filter((u) => u.role_name === 'Sales Rep');
  // the imported balances wait here until the Sales Manager confirms them (then the Cashier collects them; Finance is not touched)
  const { rows: waiting, reload: reloadWaiting } = useApi('/imports/customer-balances/pending');
  const [confirming, setConfirming] = useState(null);
  const [confirmed, setConfirmed] = useState(null);
  const [repId, setRepId] = useState('');
  const [kind, setKind] = useState('customers'); // 'customers' (HNO list) | 'balances' (phone, name, balance)
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function downloadTemplate() {
    try {
      const res = await client.get('/imports/customers/template', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = 'customer-import-template.xlsx'; a.click();
      URL.revokeObjectURL(url);
    } catch (err) { setError('Could not download the template'); }
  }

  async function confirmBalances(w) {
    setError(null); setConfirmed(null); setConfirming(w.sales_rep_id);
    try {
      const { data } = await client.post('/imports/customer-balances/confirm', { sales_rep_id: w.sales_rep_id });
      setConfirmed(`${data.data.invoices} balances of ${w.sales_rep} confirmed (${Number(data.data.total).toFixed(2)}). The Cashier can collect them now.`);
      if (reloadWaiting) reloadWaiting();
      if (onDone) onDone();
    } catch (err) { setError(err.response?.data?.error || 'Could not confirm the balances'); } finally { setConfirming(null); }
  }

  async function submit(e) {
    e.preventDefault(); setError(null); setResult(null);
    if (!repId) { setError('Choose the salesperson these customers belong to.'); return; }
    if (!file) { setError('Choose the Excel file.'); return; }
    const form = new FormData();
    form.append('sales_rep_id', repId);
    form.append('file', file);
    setBusy(true);
    try {
      const { data } = await client.post(kind === 'balances' ? '/imports/customer-balances/import' : '/imports/customers/import', form);
      setResult(data.data);
      if (kind === 'balances' && reloadWaiting) reloadWaiting();
      if (onDone) onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not import the file');
    } finally { setBusy(false); }
  }

  return (
    <form className="stacked-form card" onSubmit={submit} style={{ marginBottom: 14 }} aria-label="Import customers">
      <h3 style={{ gridColumn: '1/-1', marginTop: 0 }}>Import customers from Excel</h3>
      <p className="muted" style={{ gridColumn: '1/-1', margin: 0 }}>
        The customers of the file become the customers of the salesperson you choose.{' '}
        {kind === 'balances'
          ? 'Columns: Customer Number (the phone), Customer Name, Balance. New customers get no HNO (Ice and Bottled Water customers have none); each balance becomes one opening-balance invoice (a debt, not a sale) that waits for your confirmation; the Cashier then collects it and gets the payment number. A company with two places needs two different names. If the file has one sheet per salesperson, the sheet with his name is read.'
          : <>Columns: HNO, Name, Customer Phone, Guarantor Name, Tel, Status. A company with two places needs one HNO for each place. <button type="button" className="secondary small" onClick={downloadTemplate}>Download the template</button></>}
      </p>
      {error && <div className="error-box" role="alert" style={{ gridColumn: '1/-1' }}>{error}</div>}
      {confirmed && <div className="success-box" role="status" aria-label="Confirmed" style={{ gridColumn: '1/-1' }}>{confirmed}</div>}
      {waiting && waiting.length > 0 && (
        <div className="warning-box" aria-label="Waiting for confirmation" style={{ gridColumn: '1/-1' }}>
          <strong>Imported balances waiting for your confirmation</strong> (not debts yet; the Cashier cannot collect them until you confirm):
          {waiting.map((w) => (
            <div key={w.sales_rep_id} style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 6 }}>
              <span>{w.sales_rep}: {w.invoices} balances, ${Number(w.total).toFixed(2)}</span>
              <button type="button" className="btn small" disabled={confirming === w.sales_rep_id} onClick={() => confirmBalances(w)} aria-label={`Confirm ${w.sales_rep}`}>{confirming === w.sales_rep_id ? 'Confirming…' : 'Confirm'}</button>
            </div>
          ))}
        </div>
      )}
      <label>List type
        <select aria-label="List type" value={kind} onChange={(e) => { setKind(e.target.value); setResult(null); setError(null); }}>
          <option value="customers">Customers (HNO, Name, Phone…)</option>
          <option value="balances">Old list: Customer Number (phone), Customer Name, Balance</option>
        </select>
      </label>
      <label>Salesperson
        <select aria-label="Salesperson" value={repId} onChange={(e) => setRepId(e.target.value)}>
          <option value="">Select…</option>
          {reps.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </select>
      </label>
      <label>Excel file (.xlsx or .csv)
        <input aria-label="Excel file" type="file" accept=".xlsx,.xls,.csv" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </label>
      <div style={{ gridColumn: '1/-1' }}><button className="btn" type="submit" disabled={busy}>{busy ? 'Importing…' : 'Import'}</button></div>
      {result && (
        <div style={{ gridColumn: '1/-1' }} role="status" aria-label="Import result">
          {result.invoices !== undefined ? (
            <div className={result.errors_count ? 'warning-box' : 'success-box'}>
              {result.total} row(s) for {result.sales_rep}: <strong>{result.customers_new}</strong> new customers, <strong>{result.customers_found}</strong> found, <strong>{result.invoices}</strong> opening invoices waiting for confirmation (total {Number(result.invoice_total).toFixed(2)}), <strong>{result.errors_count}</strong> to check.
            </div>
          ) : (
          <div className={result.skipped ? 'warning-box' : 'success-box'}>
            {result.total} row(s) for {result.sales_rep}: <strong>{result.imported}</strong> new, <strong>{result.updated}</strong> updated, <strong>{result.skipped}</strong> not imported
            {result.belongs_to_other_salesperson > 0 && ` (${result.belongs_to_other_salesperson} already belong to another salesperson)`}.
          </div>
          )}
          {result.errors?.length > 0 && (
            <table className="simple-table" style={{ width: '100%', marginTop: 8 }} aria-label="Rows not imported">
              <thead><tr><th>Row</th><th>HNO</th><th>Name</th><th>Reason</th><th>What to do</th></tr></thead>
              <tbody>{result.errors.slice(0, 200).map((er, i) => <tr key={i}><td>{er.row}</td><td>{er.hno || '—'}</td><td>{er.name || '—'}</td><td>{er.reason}</td><td>{er.fix}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      )}
    </form>
  );
}
