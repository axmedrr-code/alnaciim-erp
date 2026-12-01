import { useState } from 'react';
import { useApi } from '../../components/useApi';
import client from '../../api/client';

// Import the customers of an Excel list for ONE salesperson: they become his customers (he finds only them on Truck Sales).
// A company with two places has one HNO for each place, so the two places are in the lists of two salespersons; an HNO that already
// belongs to another salesperson is never taken over (it comes back in the report).
export default function CustomerImport({ onDone }) {
  const { rows: crew } = useApi('/trucks/crew');
  const reps = (crew || []).filter((u) => u.role_name === 'Sales Rep');
  const [repId, setRepId] = useState('');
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

  async function submit(e) {
    e.preventDefault(); setError(null); setResult(null);
    if (!repId) { setError('Choose the salesperson these customers belong to.'); return; }
    if (!file) { setError('Choose the Excel file.'); return; }
    const form = new FormData();
    form.append('sales_rep_id', repId);
    form.append('file', file);
    setBusy(true);
    try {
      const { data } = await client.post('/imports/customers/import', form);
      setResult(data.data);
      if (onDone) onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not import the file');
    } finally { setBusy(false); }
  }

  return (
    <form className="stacked-form card" onSubmit={submit} style={{ marginBottom: 14 }} aria-label="Import customers">
      <h3 style={{ gridColumn: '1/-1', marginTop: 0 }}>Import customers from Excel</h3>
      <p className="muted" style={{ gridColumn: '1/-1', margin: 0 }}>
        The customers of the file become the customers of the salesperson you choose. Columns: HNO, Name, Customer Phone, Guarantor Name, Tel, Status.
        A company with two places needs one HNO for each place. <button type="button" className="secondary small" onClick={downloadTemplate}>Download the template</button>
      </p>
      {error && <div className="error-box" role="alert" style={{ gridColumn: '1/-1' }}>{error}</div>}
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
          <div className={result.skipped ? 'warning-box' : 'success-box'}>
            {result.total} row(s) for {result.sales_rep}: <strong>{result.imported}</strong> new, <strong>{result.updated}</strong> updated, <strong>{result.skipped}</strong> not imported
            {result.belongs_to_other_salesperson > 0 && ` (${result.belongs_to_other_salesperson} already belong to another salesperson)`}.
          </div>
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
