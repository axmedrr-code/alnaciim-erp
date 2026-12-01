import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import UsersTab from '../pages/settings/UsersTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const USERS = [
  { id: 10, full_name: 'Jamac Driver', email: 'jamac@x.com', phone: '0611', department: 'Logistics', role_name: 'Driver', role_id: 5, is_active: true, warehouse_ids: [] },
  { id: 12, full_name: 'Old Timer', email: 'old@x.com', phone: null, department: null, role_name: 'Cashier', role_id: 8, is_active: false, warehouse_ids: [] }
];
beforeEach(() => {
  client.get.mockReset(); client.put.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/users') return send(USERS);
    if (u === '/users/roles') return send([]);
    return send([]);
  });
  client.put.mockResolvedValue({ data: { data: {} } });
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'Admin', role: 'Admin' }));
});
const open = async () => { render(<AuthProvider><UsersTab /></AuthProvider>); return screen.findByRole('button', { name: 'Edit Jamac Driver' }); };

describe('Users: edit the name, e-mail, phone and department of a person', () => {
  it('has an Edit button for an active user (not for an inactive one)', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Edit Old Timer' })).toBeNull();
  });

  it('opens a form with the present values', async () => {
    fireEvent.click(await open());
    const form = screen.getByRole('form', { name: 'Edit Jamac Driver' });
    expect(within(form).getByLabelText('Full Name')).toHaveValue('Jamac Driver');
    expect(within(form).getByLabelText('Email')).toHaveValue('jamac@x.com');
    expect(within(form).getByLabelText('Phone')).toHaveValue('0611');
    expect(within(form).getByLabelText('Department')).toHaveValue('Logistics');
  });

  it('saves only what was changed (the name)', async () => {
    fireEvent.click(await open());
    const form = screen.getByRole('form', { name: 'Edit Jamac Driver' });
    fireEvent.change(within(form).getByLabelText('Full Name'), { target: { value: 'Jamac Cali' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { full_name: 'Jamac Cali' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Jamac Cali is updated.');
    expect(screen.queryByRole('form', { name: 'Edit Jamac Driver' })).toBeNull(); // the form is closed
  });

  it('an emptied phone or department is cleared (null)', async () => {
    fireEvent.click(await open());
    const form = screen.getByRole('form', { name: 'Edit Jamac Driver' });
    fireEvent.change(within(form).getByLabelText('Phone'), { target: { value: '' } });
    fireEvent.change(within(form).getByLabelText('Department'), { target: { value: ' ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/users/10', { phone: null, department: null }));
  });

  it('with nothing changed nothing is sent', async () => {
    fireEvent.click(await open());
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit Jamac Driver' })).getByRole('button', { name: 'Save changes' }));
    expect(client.put).not.toHaveBeenCalled();
    expect(screen.queryByRole('form', { name: 'Edit Jamac Driver' })).toBeNull();
  });

  it('shows the message of the server (an e-mail already used) and keeps the form open', async () => {
    client.put.mockRejectedValueOnce({ response: { data: { error: 'Duplicate value violates a unique constraint' } } });
    fireEvent.click(await open());
    const form = screen.getByRole('form', { name: 'Edit Jamac Driver' });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'admin@x.com' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Duplicate value violates a unique constraint');
    expect(screen.getByRole('form', { name: 'Edit Jamac Driver' })).toBeInTheDocument();
  });

  it('Cancel closes the form without saving', async () => {
    fireEvent.click(await open());
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit Jamac Driver' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Edit Jamac Driver' })).toBeNull();
    expect(client.put).not.toHaveBeenCalled();
  });
});
