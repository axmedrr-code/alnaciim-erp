import { useState } from 'react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const EMPTY_FORM = { code: '', name: '', type: 'general', location: '' };

export default function WarehousesTab() {
  const { user } = useAuth();
  const canEdit = ['Admin', 'Inventory Manager'].includes(user?.role);
  const { rows, reload } = useApi('/warehouses');
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(null);
  // The list shows the stores that are in use. The inactive ones (kept for their history) and the stock places of the trucks are behind a switch.
  const [showInactive, setShowInactive] = useState(false);
  const [showTrucks, setShowTrucks] = useState(false);
  const isTruckPlace = (w) => /^TRK-/.test(w.code || '') || w.location === 'On the truck';
  const shown = (rows || []).filter((w) => (showInactive || w.is_active) && (showTrucks || !isTruckPlace(w)));
  const hiddenCount = (rows || []).length - shown.length;

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    try {
      await client.post('/warehouses', form);
      setForm(EMPTY_FORM);
      setShowForm(false);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create warehouse');
    }
  }

  return (
    <div>
      <div className="toolbar">
        {canEdit && <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? 'Cancel' : '+ New Warehouse'}</button>}
      </div>

      {showForm && (
        <form className="stacked-form card" onSubmit={handleSubmit}>
          {error && <div className="error-box" style={{ gridColumn: '1/-1' }}>{error}</div>}
          <label>Code<input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
          <label>Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="raw_material">Raw Material</option>
              <option value="finished_goods">Finished Goods</option>
              <option value="spare_parts">Spare Parts</option>
              <option value="general">General</option>
            </select>
          </label>
          <label>Location<input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
          <div><button className="btn" type="submit">Save</button></div>
        </form>
      )}

      <div className="toolbar" style={{ gap: 16, alignItems: 'center' }}>
        <label style={{ fontWeight: 400 }}><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
        <label style={{ fontWeight: 400 }}><input type="checkbox" checked={showTrucks} onChange={(e) => setShowTrucks(e.target.checked)} /> Show truck stock places</label>
        {rows && hiddenCount > 0 && <span className="muted">{hiddenCount} hidden</span>}
      </div>
      <div className="card">
        <Table
          columns={[
            { key: 'code', header: 'Code' },
            { key: 'name', header: 'Name' },
            { key: 'type', header: 'Type' },
            { key: 'location', header: 'Location' },
            { key: 'manager_name', header: 'Manager' },
            { key: 'is_active', header: 'Status', render: (r) => (r.is_active ? 'Active' : 'Inactive') }
          ]}
          rows={rows ? shown : rows}
          emptyText="No warehouses to show."
          searchable searchPlaceholder="Search warehouses…" sortable
        />
      </div>
    </div>
  );
}
