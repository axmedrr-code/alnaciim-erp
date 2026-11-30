import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import TankersTab from '../pages/sales/TankersTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
vi.mock('../pages/sales/TruckLoadsTab', () => ({ default: () => null }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const TRUCK = { id: 1, plate_number: 'TRK-12', status: 'active', capacity: 200, capacity_unit: 'cartons', assigned_driver_id: null, assigned_salesman_id: null };
const CREW = [{ id: 7, full_name: 'Deeqa Mohamed', role_name: 'Driver' }, { id: 8, full_name: 'Dhubane', role_name: 'Sales Rep' }];
beforeEach(() => {
  client.get.mockReset(); client.put.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/trucks') return send([TRUCK]);
    if (u === '/trucks/crew') return send(CREW);
    if (u === '/users') return Promise.reject({ response: { status: 403, data: { error: 'Requires one of roles: Admin' } } });
    return send([]);
  });
  client.put.mockResolvedValue({ data: { data: TRUCK } });
});
const renderAs = (role) => { localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role })); return render(<AuthProvider><TankersTab /></AuthProvider>); };

describe('Tankers: choosing the crew of a truck', () => {
  it.each(['Admin', 'Sales Manager', 'Route Supervisor'])('%s sees the active drivers and Sales Reps to choose from', async (role) => {
    renderAs(role);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = (await screen.findByText(/Edit Truck/)).closest('form');
    const driver = within(form).getByText('Assigned Driver').closest('.form-field').querySelector('select');
    expect(within(driver).getByRole('option', { name: 'Deeqa Mohamed' })).toBeInTheDocument();
    expect(within(driver).queryByRole('option', { name: 'Dhubane' })).toBeNull(); // a salesman is not offered as the driver
    const salesman = within(form).getByText(/Assigned Salesman/).closest('.form-field').querySelector('select');
    expect(within(salesman).getByRole('option', { name: 'Dhubane' })).toBeInTheDocument();
  });

  it('never asks for the Admin-only users list', async () => {
    renderAs('Sales Manager');
    await screen.findByText('TRK-12');
    expect(client.get).not.toHaveBeenCalledWith('/users');
  });

  it('the capacity of a truck can be given in cartons or liters (no kg)', async () => {
    renderAs('Admin');
    fireEvent.click(await screen.findByRole('button', { name: /New Truck/ }));
    const unit = screen.getByLabelText('Capacity unit');
    expect([...unit.querySelectorAll('option')].map((o) => o.value)).toEqual(['liters', 'cartons']);
  });

  it('a role that may only read does not ask for the crew list', async () => {
    renderAs('Finance Officer');
    await screen.findByText('TRK-12');
    expect(client.get).not.toHaveBeenCalledWith('/trucks/crew');
  });
});
