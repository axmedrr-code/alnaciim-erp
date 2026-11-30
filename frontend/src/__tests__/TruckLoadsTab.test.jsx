import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import TruckLoadsTab from '../pages/sales/TruckLoadsTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const TRUCKS = [
  { id: 1, plate_number: 'TANKER-1', status: 'active', capacity: 5000, capacity_unit: 'liters' },
  { id: 2, plate_number: 'NOUNIT-2', status: 'active' },
  { id: 3, plate_number: 'CARTON-3', status: 'active', capacity: 200, capacity_unit: 'cartons' },
  { id: 4, plate_number: 'OLD-4', status: 'inactive' },
  { id: 5, plate_number: 'WORKSHOP-5', status: 'maintenance' },
  { id: 6, plate_number: 'BUSY-6', status: 'active', capacity: 3000, capacity_unit: 'liters' }
];
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/trucks') return send(TRUCKS);
    if (u === '/sales/truck-loads') return send([{ id: 90, truck_id: 6, status: 'loaded', plate_number: 'BUSY-6', quantity_loaded: 100, delivered_liters: 0 }]);
    return send([]);
  });
});

describe('Load Tanker: which trucks are offered', () => {
  it('only active tankers that are not already loaded (no inactive, in-maintenance or carton truck)', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Storekeeper', assignedWarehouseId: 9 }));
    render(<AuthProvider><TruckLoadsTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '+ Load Tanker' }));
    const truck = (await screen.findByText('Truck', { selector: 'label' })).querySelector('select');
    expect([...truck.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Select…', 'TANKER-1', 'NOUNIT-2']);
  });
});
