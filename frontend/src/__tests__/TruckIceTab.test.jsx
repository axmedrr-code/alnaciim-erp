import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import TankerLoadingPage from '../pages/TankerLoadingPage';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
vi.mock('../pages/sales/TruckLoadsTab', () => ({ default: () => <div>TANKER TAB</div> }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const ICE_LOAD = {
  id: 31, truck_id: 1, plate_number: 'TRK-12', source_warehouse_name: 'Finished Goods Warehouse', loaded_by_name: 'Store Keeper', loaded_at: '2026-11-30T07:00:00Z', status: 'loaded',
  items: [{ product_id: 8, product_name: 'Ice Block 5kg', loaded: 40, sold: 6, on_truck: 34 }]
};
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/truck-cartons?kind=ice') return send([ICE_LOAD]);
    if (u === '/truck-cartons') return send([{ ...ICE_LOAD, id: 5, items: [{ product_id: 5, product_name: 'Bottled Water 500ml', loaded: 10, sold: 0, on_truck: 10 }] }]);
    if (u === '/truck-cartons/unresolved?kind=ice') return send([{ truck_id: 3, plate_number: 'TRK-99', product_id: 8, product_name: 'Ice Block 5kg', quantity: 4 }]);
    if (u === '/truck-cartons/unresolved') return send([]);
    if (u === '/trucks') return send([{ id: 1, plate_number: 'TRK-12', status: 'active', capacity: 100, capacity_unit: 'cartons' }]);
    if (u.startsWith('/truck-cartons/loadable') && u.includes('kind=ice')) return send([{ id: 8, name: 'Ice Block 5kg', stock: 70 }]);
    if (u.startsWith('/truck-cartons/loadable')) return send([{ id: 5, name: 'Bottled Water 500ml', stock: 60 }]);
    return send([]);
  });
  client.post.mockResolvedValue({ data: { data: { shortages: [] } } });
});
const openIce = async () => {
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Storekeeper', assignedWarehouseId: 9 }));
  render(<AuthProvider><TankerLoadingPage /></AuthProvider>);
  fireEvent.click(screen.getByRole('tab', { name: 'Ice' }));
  await screen.findByText('Truck TRK-12');
};

describe('Tanker Loading: the Ice tab', () => {
  it('has the three tabs: tanker liters, truck cartons and ice', () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Storekeeper', assignedWarehouseId: 9 }));
    render(<AuthProvider><TankerLoadingPage /></AuthProvider>);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Tanker (liters)', 'Truck cartons (bottled water)', 'Ice']);
  });

  it('shows the ice on the trucks (loaded, sold, on the truck now) and not the bottled water', async () => {
    await openIce();
    expect(screen.getByLabelText('Ice left on truck TRK-12')).toHaveTextContent('34');
    const table = screen.getByRole('table', { name: 'Ice of truck TRK-12' });
    expect(within(table).getByText('Ice Block 5kg')).toBeInTheDocument();
    expect(screen.queryByText('Bottled Water 500ml')).toBeNull();
    expect(screen.queryByLabelText('Capacity of truck TRK-12')).toBeNull(); // the capacity of a carton truck is not compared with ice
  });

  it('shows the ice that is still counted on a truck after a shortage', async () => {
    await openIce();
    const table = await screen.findByRole('table', { name: 'Ice still counted on a truck' });
    expect(within(table).getByText('TRK-99')).toBeInTheDocument();
  });

  it('loads ice: only ice is offered, and the request says kind ice', async () => {
    await openIce();
    fireEvent.click(screen.getByRole('button', { name: '+ Load ice on a truck' }));
    const form = (await screen.findByText('Truck', { selector: 'label' })).closest('form');
    fireEvent.change(within(form).getAllByRole('combobox')[0], { target: { value: '1' } });
    const product = within(form).getByLabelText('Product');
    await waitFor(() => expect(within(product).getByRole('option', { name: 'Ice Block 5kg — in store: 70' })).toBeInTheDocument());
    expect(within(product).queryByRole('option', { name: /Bottled Water/ })).toBeNull();
    fireEvent.change(product, { target: { value: '8' } });
    fireEvent.change(within(form).getByLabelText('Quantity'), { target: { value: '12' } });
    expect(screen.queryByLabelText('Cartons of this load')).toBeNull(); // no carton capacity note for ice
    fireEvent.click(within(form).getByRole('button', { name: 'Load the truck' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-cartons', { kind: 'ice', truck_id: 1, source_warehouse_id: 9, items: [{ product_id: 8, quantity: 12 }] }));
  });

  it('receiving back: the count of the ice is sent, and a missing quantity is said in ice', async () => {
    await openIce();
    fireEvent.click(screen.getByRole('button', { name: 'Receive back…' }));
    const form = await screen.findByRole('form', { name: 'Receive truck TRK-12' });
    fireEvent.change(within(form).getByLabelText('Counted Ice Block 5kg'), { target: { value: '30' } });
    expect(within(form).getByText(/4 unit\(s\) of ice are missing/)).toBeInTheDocument();
    client.post.mockResolvedValue({ data: { data: { shortages: [{ product: 'Ice Block 5kg', short: 4 }] } } });
    fireEvent.click(within(form).getByRole('button', { name: /Confirm and receive/ }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-cartons/31/return', { items: [{ product_id: 8, counted_quantity: 30 }] }));
    expect(await screen.findByText(/4 unit\(s\) of ice were not found/)).toBeInTheDocument();
  });
});
