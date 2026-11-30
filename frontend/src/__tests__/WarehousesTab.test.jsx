import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import WarehousesTab from '../pages/inventory/WarehousesTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const WH = [
  { id: 1, code: 'WH-FG-01', name: 'Finished Goods Warehouse', type: 'finished_goods', is_active: true },
  { id: 2, code: 'WH-DEP-01', name: 'Distribution Depot', type: 'general', is_active: true },
  { id: 3, code: 'TST-OLD', name: 'TST Old Store', type: 'general', is_active: false },
  { id: 4, code: 'TRK-A1', name: 'Truck A1 (cartons)', type: 'general', is_active: true, location: 'On the truck' },
  { id: 5, code: 'TRK-A2', name: 'Truck A2 (cartons)', type: 'general', is_active: false, location: 'On the truck' }
];
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => (String(url) === '/warehouses' ? send(WH) : send([])));
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Admin' }));
});

describe('Warehouses: the stores in use are listed, the rest are behind a switch', () => {
  it('lists the active stores only, and says how many are hidden', async () => {
    render(<AuthProvider><WarehousesTab /></AuthProvider>);
    expect(await screen.findByText('Finished Goods Warehouse')).toBeInTheDocument();
    expect(screen.getByText('Distribution Depot')).toBeInTheDocument();
    expect(screen.queryByText('TST Old Store')).toBeNull(); // inactive
    expect(screen.queryByText('Truck A1 (cartons)')).toBeNull(); // the stock place of a truck
    expect(screen.getByText('3 hidden')).toBeInTheDocument();
  });

  it('Show inactive adds the inactive stores (not the truck places)', async () => {
    render(<AuthProvider><WarehousesTab /></AuthProvider>);
    await screen.findByText('Finished Goods Warehouse');
    fireEvent.click(screen.getByLabelText('Show inactive'));
    expect(screen.getByText('TST Old Store')).toBeInTheDocument();
    expect(screen.queryByText('Truck A1 (cartons)')).toBeNull();
    expect(screen.queryByText('Truck A2 (cartons)')).toBeNull();
  });

  it('Show truck stock places adds the active truck places', async () => {
    render(<AuthProvider><WarehousesTab /></AuthProvider>);
    await screen.findByText('Finished Goods Warehouse');
    fireEvent.click(screen.getByLabelText('Show truck stock places'));
    expect(screen.getByText('Truck A1 (cartons)')).toBeInTheDocument();
    expect(screen.queryByText('Truck A2 (cartons)')).toBeNull(); // inactive as well
    fireEvent.click(screen.getByLabelText('Show inactive'));
    expect(screen.getByText('Truck A2 (cartons)')).toBeInTheDocument();
    expect(screen.queryByText(/hidden/)).toBeNull();
  });

  it('shows the status of each store and can be searched', async () => {
    render(<AuthProvider><WarehousesTab /></AuthProvider>);
    await screen.findByText('Finished Goods Warehouse');
    expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(2);
    fireEvent.change(screen.getByPlaceholderText('Search warehouses…'), { target: { value: 'depot' } });
    expect(screen.getByText('Distribution Depot')).toBeInTheDocument();
    expect(screen.queryByText('Finished Goods Warehouse')).toBeNull();
  });
});
