import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import UsersTab from '../pages/settings/UsersTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const WH = [
  { id: 1, code: 'WH-FG-01', name: 'Finished Goods Warehouse', type: 'finished_goods', is_active: true },
  { id: 2, code: 'WH-DEP-01', name: 'Distribution Depot', type: 'general', is_active: true },
  { id: 3, code: 'TST-OLD', name: 'TST Old Store', type: 'general', is_active: false },
  { id: 4, code: 'TRK-A1', name: 'Truck A1 (cartons)', type: 'general', is_active: true, location: 'On the truck' }
];
const ROLES = [{ id: 7, name: 'Storekeeper' }, { id: 8, name: 'Cashier' }];
const USERS = [
  { id: 10, full_name: 'Abdimahad', email: 'abdi@x.com', role_name: 'Storekeeper', role_id: 7, is_active: true, assigned_warehouse_id: null, assigned_warehouse_name: null },
  { id: 11, full_name: 'Sagal Abdi', email: 'sagal@x.com', role_name: 'Storekeeper', role_id: 7, is_active: true, assigned_warehouse_id: 1, assigned_warehouse_name: 'Finished Goods Warehouse' },
  { id: 12, full_name: 'Old Timer', email: 'old@x.com', role_name: 'Cashier', role_id: 8, is_active: false, assigned_warehouse_id: 3, assigned_warehouse_name: 'TST Old Store' }
];
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset(); client.put.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/users') return send(USERS);
    if (u === '/users/roles') return send(ROLES);
    if (u === '/warehouses') return send(WH);
    return send([]);
  });
  client.put.mockResolvedValue({ data: { data: {} } });
  client.post.mockResolvedValue({ data: { data: {} } });
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'Admin', role: 'Admin' }));
});
const open = async () => { render(<AuthProvider><UsersTab /></AuthProvider>); await screen.findByLabelText('Assigned warehouse of Abdimahad'); };

describe('Users: the assigned warehouse (a Storekeeper works with one store)', () => {
  it('the list lets the Admin choose the store of an active user, from the stores in use only', async () => {
    await open();
    const select = screen.getByLabelText('Assigned warehouse of Abdimahad');
    expect(select).toHaveValue('');
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['None', 'Finished Goods Warehouse', 'Distribution Depot']); // no inactive, no truck place
    expect(screen.getByLabelText('Assigned warehouse of Sagal Abdi')).toHaveValue('1');
    expect(screen.queryByLabelText('Assigned warehouse of Old Timer')).toBeNull(); // an inactive user is not edited
  });

  it('choosing a store saves it for that user and says the user must sign in again', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Assigned warehouse of Abdimahad'), { target: { value: '2' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { assigned_warehouse_id: 2 }));
    expect(await screen.findByRole('status')).toHaveTextContent('Abdimahad is assigned to Distribution Depot. They must sign in again to see it.');
  });

  it('None takes the store away', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Assigned warehouse of Sagal Abdi'), { target: { value: '' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/11', { assigned_warehouse_id: null }));
  });

  it('shows the message of the server when the store is refused', async () => {
    client.put.mockRejectedValueOnce({ response: { data: { error: 'This warehouse is not in use: choose an active one' } } });
    await open();
    fireEvent.change(screen.getByLabelText('Assigned warehouse of Abdimahad'), { target: { value: '1' } });
    expect(await screen.findByText('This warehouse is not in use: choose an active one')).toBeInTheDocument();
  });

  it('the new user form has the field, and a Storekeeper cannot be saved without a store', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '+ New User' }));
    const form = screen.getByText('Save User').closest('form');
    fireEvent.change(within(form).getByLabelText('Employee Code'), { target: { value: 'EMP-9' } });
    fireEvent.change(within(form).getByLabelText('Full Name'), { target: { value: 'New Keeper' } });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'new@x.com' } });
    fireEvent.change(within(form).getByLabelText('Password'), { target: { value: 'Abcdefgh1!' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: '7' } });
    expect(within(form).getByText(/required for a Storekeeper/)).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Save User' }));
    expect(await screen.findByText('A Storekeeper works with one store: choose the Assigned Warehouse.')).toBeInTheDocument();
    expect(client.post).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText('Assigned Warehouse', { exact: false }), { target: { value: '1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save User' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/users', expect.objectContaining({ role_id: 7, assigned_warehouse_id: 1, full_name: 'New Keeper' })));
  });

  it('another role can be saved without a store', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '+ New User' }));
    const form = screen.getByText('Save User').closest('form');
    fireEvent.change(within(form).getByLabelText('Employee Code'), { target: { value: 'EMP-8' } });
    fireEvent.change(within(form).getByLabelText('Full Name'), { target: { value: 'New Cashier' } });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'cash@x.com' } });
    fireEvent.change(within(form).getByLabelText('Password'), { target: { value: 'Abcdefgh1!' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: '8' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save User' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/users', expect.objectContaining({ role_id: 8, assigned_warehouse_id: undefined })));
  });
});

describe('Users: the team of a Storekeeper', () => {
  it('lets the Admin choose the team lead of a Storekeeper, from the Storekeepers who are not in a team', async () => {
    await open();
    const select = screen.getByLabelText('Team lead of Abdimahad');
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['None', 'Sagal Abdi']); // not himself
    expect(screen.queryByLabelText('Team lead of Old Timer')).toBeNull(); // an inactive user, and not a Storekeeper
  });

  it('choosing a lead saves it and says the lead must sign in again', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Team lead of Abdimahad'), { target: { value: '11' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { supervisor_id: 11 }));
    expect(await screen.findByRole('status')).toHaveTextContent('Abdimahad is now in the team of Sagal Abdi');
  });

  it('None takes the person out of the team', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Team lead of Abdimahad'), { target: { value: '' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { supervisor_id: null }));
  });

  it('a person who is already in a team cannot be chosen as a lead (one level)', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/users') return send(USERS.map((x) => (x.id === 11 ? { ...x, supervisor_id: 99 } : x)));
      if (u === '/users/roles') return send(ROLES);
      if (u === '/warehouses') return send(WH);
      return send([]);
    });
    await open();
    expect([...screen.getByLabelText('Team lead of Abdimahad').querySelectorAll('option')].map((o) => o.textContent)).toEqual(['None']);
  });

  it('shows the message of the server when the lead is refused', async () => {
    client.put.mockRejectedValueOnce({ response: { data: { error: 'This Storekeeper is in a team himself: a team has one level' } } });
    await open();
    fireEvent.change(screen.getByLabelText('Team lead of Abdimahad'), { target: { value: '11' } });
    expect(await screen.findByText(/a team has one level/)).toBeInTheDocument();
  });
});
