import { useEffect, useState } from 'react';
import { useApi } from '../../components/useApi';
import Table from '../../components/Table';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import ResetPasswordModal from '../../components/ResetPasswordModal';

export default function UsersTab() {
  const { rows, reload } = useApi('/users');
  const { rows: roles } = useApi('/users/roles');
  const { rows: warehouses } = useApi('/warehouses');
  const EMPTY = { employee_code: '', full_name: '', email: '', password: '', role_id: '', department: '', assigned_warehouse_id: '' };
  const [form, setForm] = useState(EMPTY);
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(null); // the person whose name / e-mail / phone / department are being edited
  const [edit, setEdit] = useState({ full_name: '', email: '', phone: '', department: '' });
  const [editError, setEditError] = useState(null);
  const [saving, setSaving] = useState(false);
  function startEdit(u) {
    setEditing(u); setEditError(null);
    setEdit({ full_name: u.full_name || '', email: u.email || '', phone: u.phone || '', department: u.department || '' });
  }
  async function saveEdit(e) {
    e.preventDefault();
    setEditError(null);
    const body = {};
    for (const k of ['full_name', 'email', 'phone', 'department']) if ((edit[k] || '') !== (editing[k] || '')) body[k] = edit[k].trim() === '' && (k === 'phone' || k === 'department') ? null : edit[k].trim();
    if (!Object.keys(body).length) { setEditing(null); return; }
    setSaving(true);
    try {
      await client.put(`/users/${editing.id}`, body);
      setNotice(`${edit.full_name.trim() || editing.full_name} is updated.`);
      setEditing(null);
      reload();
    } catch (err) {
      setEditError(err.response?.data?.error || 'Could not save the changes');
    } finally {
      setSaving(false);
    }
  }
  const [shown, setShown] = useState({}); // userId -> the stores ticked, shown at once while the save is on its way
  useEffect(() => { setShown({}); }, [rows]);
  const storesOf = (u) => shown[u.id] ?? (u.warehouse_ids || []).map(Number);
  // the stores a person can be assigned to: the ones in use (not the inactive ones, not the stock places of the trucks)
  const stores = (warehouses || []).filter((w) => w.is_active && !/^TRK-/.test(w.code || '') && w.location !== 'On the truck');
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(null);
  const { user: me } = useAuth();
  const [resetFor, setResetFor] = useState(null);
  // Not offered for the Admin's own account (Change password in the user menu) or for other Admins; the API refuses both too.
  const canReset = (u) => Number(u.id) !== Number(me?.id) && u.role_name !== 'Admin';

  const roleName = (id) => roles?.find((r) => String(r.id) === String(id))?.name;

  // a team lead is an active Storekeeper who is not in a team himself
  const leads = (rows || []).filter((u) => u.role_name === 'Storekeeper' && u.is_active && !u.supervisor_id);
  async function changeLead(u, value) {
    setNotice(null); setError(null);
    try {
      await client.put(`/users/${u.id}`, { supervisor_id: value ? Number(value) : null });
      setNotice(value ? `${u.full_name} is now in the team of ${leads.find((l) => String(l.id) === String(value))?.full_name || 'the lead'}, who works with his store. The lead must sign in again.` : `${u.full_name} is not in a team now.`);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not change the team lead');
    }
  }

  // tick / untick one store of a person: the whole list of his stores is sent (the first ticked one stays his main store)
  async function toggleStore(u, warehouseId, on) {
    setNotice(null); setError(null);
    const current = storesOf(u);
    const next = on ? [...current, Number(warehouseId)] : current.filter((id) => id !== Number(warehouseId));
    setShown((x) => ({ ...x, [u.id]: next }));
    try {
      await client.put(`/users/${u.id}`, { warehouse_ids: next });
      const names = next.map((id) => stores.find((w) => w.id === id)?.name).filter(Boolean);
      setNotice(names.length ? `${u.full_name} now works with: ${names.join(', ')}. They must sign in again to see it.` : `${u.full_name} has no store now.`);
      reload();
    } catch (err) {
      setShown((x) => { const c = { ...x }; delete c[u.id]; return c; }); // back to what is saved
      setError(err.response?.data?.error || 'Could not change the stores');
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (roleName(form.role_id) === 'Storekeeper' && !form.assigned_warehouse_id) {
      setError('A Storekeeper works with one store: choose the Assigned Warehouse.');
      return;
    }
    try {
      await client.post('/users', { ...form, role_id: Number(form.role_id), assigned_warehouse_id: form.assigned_warehouse_id ? Number(form.assigned_warehouse_id) : undefined });
      setForm(EMPTY);
      setShowForm(false);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create user');
    }
  }

  return (
    <div>
      <div className="toolbar">
        <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? 'Cancel' : '+ New User'}</button>
      </div>

      {showForm && (
        <form className="stacked-form card" onSubmit={handleSubmit}>
          {error && <div className="error-box" style={{ gridColumn: '1/-1' }}>{error}</div>}
          <label>Employee Code<input required value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} /></label>
          <label>Full Name<input required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></label>
          <label>Email<input required type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label>Password<input required type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
          <label>Role
            <select required value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })}>
              <option value="">Select…</option>
              {roles?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label>Department<input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></label>
          <label>Assigned Warehouse{roleName(form.role_id) === 'Storekeeper' ? ' (required for a Storekeeper)' : ' (optional)'}
            <select aria-label="Assigned Warehouse" value={form.assigned_warehouse_id} onChange={(e) => setForm({ ...form, assigned_warehouse_id: e.target.value })}>
              <option value="">None</option>
              {stores.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <div><button className="btn" type="submit">Save User</button></div>
        </form>
      )}

      {/* fixed in a corner, so a message never moves the list under the pointer */}
      <div style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 50, maxWidth: 420, display: 'grid', gap: 8 }}>
        {notice && <div className="success-box" role="status" style={{ margin: 0 }}>{notice}</div>}
        {!showForm && error && <div className="error-box" role="alert" style={{ margin: 0 }}>{error}</div>}
      </div>
      {editing && (
        <form className="stacked-form card" onSubmit={saveEdit} aria-label={`Edit ${editing.full_name}`}>
          <h3 style={{ gridColumn: '1/-1', marginTop: 0 }}>Edit {editing.full_name}</h3>
          {editError && <div className="error-box" role="alert" style={{ gridColumn: '1/-1' }}>{editError}</div>}
          <label>Full Name<input required value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></label>
          <label>Email<input required type="email" autoComplete="off" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></label>
          <label>Phone<input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
          <label>Department<input value={edit.department} onChange={(e) => setEdit({ ...edit, department: e.target.value })} /></label>
          <div style={{ gridColumn: '1/-1', display: 'flex', gap: 8 }}>
            <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
            <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="card">
        <Table
          columns={[
            { key: 'employee_code', header: 'Code' },
            { key: 'full_name', header: 'Name' },
            { key: 'email', header: 'Email' },
            { key: 'role_name', header: 'Role' },
            { key: 'department', header: 'Department' },
            { key: 'assigned_warehouse_name', header: 'Stores (tick the ones he is responsible for)',
              searchText: (r) => (r.warehouse_ids || []).map((id) => stores.find((w) => w.id === Number(id))?.name || '').join(' ') || r.assigned_warehouse_name || '',
              render: (r) => (r.is_active
                ? (
                  <div role="group" aria-label={`Stores of ${r.full_name}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', minWidth: 230 }}>
                    {stores.map((w) => {
                      const ticked = storesOf(r).includes(w.id);
                      return (
                        <label key={w.id} style={{ fontWeight: 400, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" aria-label={`${w.name} for ${r.full_name}`} checked={ticked} onChange={() => toggleStore(r, w.id, !ticked)} /> {w.name}
                        </label>
                      );
                    })}
                  </div>
                ) : (r.assigned_warehouse_name || '—')) },
            { key: 'supervisor_name', header: 'Team lead', searchText: (r) => r.supervisor_name || '', render: (r) => (r.role_name === 'Storekeeper' && r.is_active
              ? (
                <select aria-label={`Team lead of ${r.full_name}`} value={r.supervisor_id ? String(r.supervisor_id) : ''} onChange={(e) => changeLead(r, e.target.value)} style={{ minWidth: 150 }}>
                  <option value="">None</option>
                  {leads.filter((l) => l.id !== r.id).map((l) => <option key={l.id} value={l.id}>{l.full_name}</option>)}
                </select>
              ) : (r.supervisor_name || '—')) },
            { key: 'is_active', header: 'Active', render: (r) => (r.is_active ? 'Yes' : 'No') },
            { key: 'actions', header: '', sortable: false, render: (r) => (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
                {r.is_active && <button className="btn secondary small" onClick={() => startEdit(r)} aria-label={`Edit ${r.full_name}`}>Edit</button>}
                {canReset(r) && <button className="btn secondary small" onClick={() => setResetFor(r)} aria-label={`Reset password for ${r.email}`}>Reset password</button>}
              </div>) }
          ]}
          rows={rows}
        />
      </div>

      {resetFor && <ResetPasswordModal user={resetFor} onClose={() => setResetFor(null)} />}

      <div className="card">
        <h3>Warehouses ({warehouses?.length ?? '…'})</h3>
        <p className="muted">Manage warehouses from the Inventory → Warehouses tab.</p>
      </div>
    </div>
  );
}
