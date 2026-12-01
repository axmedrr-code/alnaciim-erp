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
  { id: 10, full_name: 'Abdimahad', email: 'abdi@x.com', role_name: 'Storekeeper', role_id: 7, is_active: true, assigned_warehouse_id: null, assigned_warehouse_name: null, warehouse_ids: [] },
  { id: 11, full_name: 'Sagal Abdi', email: 'sagal@x.com', role_name: 'Storekeeper', role_id: 7, is_active: true, assigned_warehouse_id: 1, assigned_warehouse_name: 'Finished Goods Warehouse', warehouse_ids: [1, 2] },
  { id: 12, full_name: 'Old Timer', email: 'old@x.com', role_name: 'Cashier', role_id: 8, is_active: false, assigned_warehouse_id: 3, assigned_warehouse_name: 'TST Old Store', warehouse_ids: [3] }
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
const open = async () => { render(<AuthProvider><UsersTab /></AuthProvider>); await screen.findByRole('group', { name: 'Stores of Abdimahad' }); };

describe('Users: the stores a person is responsible for (tick them)', () => {
  it('shows a tick for each store in use (no inactive store, no truck place), ticked for the stores of the person', async () => {
    await open();
    const abdi = screen.getByRole('group', { name: 'Stores of Abdimahad' });
    expect(within(abdi).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Finished Goods Warehouse for Abdimahad', 'Distribution Depot for Abdimahad']);
    expect(within(abdi).getAllByRole('checkbox').every((c) => !c.checked)).toBe(true);
    const sagal = screen.getByRole('group', { name: 'Stores of Sagal Abdi' });
    expect(within(sagal).getByLabelText('Finished Goods Warehouse for Sagal Abdi')).toBeChecked();
    expect(within(sagal).getByLabelText('Distribution Depot for Sagal Abdi')).toBeChecked();
    expect(screen.queryByRole('group', { name: 'Stores of Old Timer' })).toBeNull(); // an inactive user is not edited
  });

  it('ticking a store adds it to the stores of the person and says he must sign in again', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Finished Goods Warehouse for Abdimahad'));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { warehouse_ids: [1] }));
    expect(await screen.findByRole('status')).toHaveTextContent('Abdimahad now works with: Finished Goods Warehouse. They must sign in again to see it.');
  });

  it('ticking a second store keeps the first: the whole list is sent', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/users') return send(USERS.map((x) => (x.id === 11 ? { ...x, warehouse_ids: [1] } : x)));
      if (u === '/users/roles') return send(ROLES);
      if (u === '/warehouses') return send(WH);
      return send([]);
    });
    await open();
    fireEvent.click(screen.getByLabelText('Distribution Depot for Sagal Abdi'));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/11', { warehouse_ids: [1, 2] }));
    expect(await screen.findByRole('status')).toHaveTextContent('Sagal Abdi now works with: Finished Goods Warehouse, Distribution Depot.');
  });

  it('unticking removes the store', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Distribution Depot for Sagal Abdi'));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/11', { warehouse_ids: [1] }));
  });

  it('unticking the last store leaves no store', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/users') return send(USERS.map((x) => (x.id === 11 ? { ...x, warehouse_ids: [1] } : x)));
      if (u === '/users/roles') return send(ROLES);
      if (u === '/warehouses') return send(WH);
      return send([]);
    });
    await open();
    fireEvent.click(screen.getByLabelText('Finished Goods Warehouse for Sagal Abdi'));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/11', { warehouse_ids: [] }));
    expect(await screen.findByRole('status')).toHaveTextContent('Sagal Abdi has no store now.');
  });

  it('a tick shows at once, before the server has answered (the list does not jump)', async () => {
    let answer;
    client.put.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await open();
    const tick = screen.getByLabelText('Finished Goods Warehouse for Abdimahad');
    expect(tick).not.toBeChecked();
    fireEvent.click(tick);
    expect(screen.getByLabelText('Finished Goods Warehouse for Abdimahad')).toBeChecked(); // at once
    expect(screen.queryByRole('status')).toBeNull(); // the message comes when the save is done
    answer({ data: { data: {} } });
    expect(await screen.findByRole('status')).toHaveTextContent('Abdimahad now works with');
  });

  it('a refused tick goes back to what is saved', async () => {
    client.put.mockRejectedValueOnce({ response: { data: { error: 'This warehouse is not in use: choose an active one' } } });
    await open();
    fireEvent.click(screen.getByLabelText('Finished Goods Warehouse for Abdimahad'));
    expect(await screen.findByText('This warehouse is not in use: choose an active one')).toBeInTheDocument();
    expect(screen.getByLabelText('Finished Goods Warehouse for Abdimahad')).not.toBeChecked();
  });

  it('the messages are in a fixed corner, so they never push the list down', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Finished Goods Warehouse for Abdimahad'));
    const message = await screen.findByRole('status');
    expect(message.parentElement).toHaveStyle({ position: 'fixed' });
  });

  it('shows the message of the server when a store is refused', async () => {
    client.put.mockRejectedValueOnce({ response: { data: { error: 'This warehouse is not in use: choose an active one' } } });
    await open();
    fireEvent.click(screen.getByLabelText('Finished Goods Warehouse for Abdimahad'));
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
