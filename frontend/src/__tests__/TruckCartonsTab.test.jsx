import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import TruckCartonsTab from '../pages/sales/TruckCartonsTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const LOAD = {
  id: 7, plate_number: 'TRK-12', source_warehouse_name: 'Finished Goods Warehouse', loaded_by_name: 'Store Keeper', loaded_at: '2026-11-29T07:00:00Z', status: 'loaded',
  items: [{ product_id: 5, product_name: 'Bottled Water 1.5L (12-pack)', loaded: 50, sold: 12, on_truck: 38 }]
};
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/truck-cartons') return send([LOAD]);
    if (u === '/truck-cartons?status=returned') return send([]);
    if (u === '/truck-cartons/unresolved') return send([{ truck_id: 3, plate_number: 'TRK-99', product_id: 5, product_name: 'Bottled Water 1.5L (12-pack)', quantity: 4 }]);
    if (u === '/trucks') return send([{ id: 1, plate_number: 'TRK-12', status: 'active' }, { id: 2, plate_number: 'OLD-1', status: 'inactive' }]);
    if (u.startsWith('/truck-cartons/loadable')) return send([{ id: 5, name: 'Bottled Water 1.5L (12-pack)', stock: 60 }]);
    return send([]);
  });
  client.post.mockResolvedValue({ data: { data: { shortages: [] } } });
});
const renderAs = (role, extra = {}) => { localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role, ...extra })); return render(<AuthProvider><TruckCartonsTab /></AuthProvider>); };

describe('Truck cartons: what is left on the truck, and receiving it back', () => {
  it('shows the Storekeeper each truck with loaded, sold and what is on it now', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    expect(await screen.findByText('Truck TRK-12')).toBeInTheDocument();
    expect(screen.getByLabelText('Cartons left on truck TRK-12')).toHaveTextContent('38');
    const table = screen.getByRole('table', { name: 'Cartons of truck TRK-12' });
    expect(within(table).getByText('50')).toBeInTheDocument(); // loaded
    expect(within(table).getByText('12')).toBeInTheDocument(); // sold
    expect(within(table).getByText('38')).toBeInTheDocument(); // on the truck now
  });

  it('shows the cartons that are still counted on a truck after a shortage', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    const table = await screen.findByRole('table', { name: 'Cartons still counted on a truck' });
    expect(within(table).getByText('TRK-99')).toBeInTheDocument();
    expect(within(table).getByText('4')).toBeInTheDocument();
  });

  it('receiving back: the count is sent, and fewer cartons than expected shows the missing ones first', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: 'Receive back…' }));
    const form = await screen.findByRole('form', { name: 'Receive truck TRK-12' });
    fireEvent.change(within(form).getByLabelText('Counted Bottled Water 1.5L (12-pack)'), { target: { value: '34' } });
    expect(within(form).getByText(/4 carton\(s\) are missing/)).toBeInTheDocument();
    client.post.mockResolvedValue({ data: { data: { shortages: [{ product: 'Bottled Water 1.5L (12-pack)', short: 4 }] } } });
    fireEvent.click(within(form).getByRole('button', { name: /Confirm and receive/ }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-cartons/7/return', { items: [{ product_id: 5, counted_quantity: 34 }] }));
    expect(await screen.findByText(/4 carton\(s\) were not found: reported to Logistics/)).toBeInTheDocument();
  });

  it('an empty count field means "all that should be there"', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: 'Receive back…' }));
    const form = await screen.findByRole('form', { name: 'Receive truck TRK-12' });
    fireEvent.click(within(form).getByRole('button', { name: /Confirm and receive/ }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-cartons/7/return', { items: [{ product_id: 5, counted_quantity: 38 }] }));
    expect(await screen.findByText('The truck is received back into the store.')).toBeInTheDocument();
  });

  it('loading a truck: only active trucks, the own store, only the bottled water in stock', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    const truck = (await screen.findAllByRole('combobox'))[0];
    expect([...truck.options].map((o) => o.textContent)).toEqual(['Select…', 'TRK-12']); // the inactive truck is not offered
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/truck-cartons/loadable?source_warehouse_id=9'));
    fireEvent.change(truck, { target: { value: '1' } });
    fireEvent.change(await screen.findByLabelText('Product'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Cartons'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load the truck' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-cartons', { truck_id: 1, source_warehouse_id: 9, items: [{ product_id: 5, quantity: 20 }] }));
  });

  it('a Data Entry Operator sees the trucks but has no button to load or receive', async () => {
    renderAs('Data Entry Operator');
    expect(await screen.findByText('Truck TRK-12')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Load cartons/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Receive back…' })).not.toBeInTheDocument();
  });
});

describe('Truck cartons: the water on a truck in liters', () => {
  const WITH_LITRES = {
    ...LOAD, truck_id: 1, litres_on_truck: 456, litres_loaded: 600, capacity_litres: 400, over_capacity: true, cartons_without_litres: 0,
    items: [{ product_id: 5, product_name: 'Bottled Water 1.5L (12-pack)', carton_litres: 12, loaded: 50, sold: 12, on_truck: 38 }]
  };
  const withLoad = (load) => {
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => (String(url) === '/truck-cartons' ? send([load]) : prev(url)));
  };

  it('shows the liters of each product and the total against the capacity of the truck, with a warning when it is over', async () => {
    withLoad(WITH_LITRES);
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    const water = await screen.findByLabelText('Water on truck TRK-12');
    expect(water).toHaveTextContent('Water on the truck: 456 L of 400 L (114%)');
    expect(water).toHaveTextContent('over the capacity of the truck');
    const table = screen.getByRole('table', { name: 'Cartons of truck TRK-12' });
    expect(within(table).getByText('456 L')).toBeInTheDocument(); // 38 cartons x 12 L
  });

  it('within the capacity there is no warning', async () => {
    withLoad({ ...WITH_LITRES, capacity_litres: 1000, over_capacity: false });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    const water = await screen.findByLabelText('Water on truck TRK-12');
    expect(water).toHaveTextContent('456 L of 1,000 L (46%)');
    expect(water).not.toHaveTextContent('over the capacity');
  });

  it('says which products have no liters per carton', async () => {
    withLoad({ ...WITH_LITRES, litres_on_truck: 0, capacity_litres: null, over_capacity: false, cartons_without_litres: 1, items: [{ ...WITH_LITRES.items[0], carton_litres: null }] });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    expect(await screen.findByLabelText('Water on truck TRK-12')).toHaveTextContent('1 product(s) have no liters per carton');
  });

  it('while loading, shows the liters of this load and warns when it is more than the truck can carry', async () => {
    withLoad(WITH_LITRES);
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/trucks') return send([{ id: 1, plate_number: 'TRK-12', status: 'active', capacity: 400, capacity_unit: 'liters' }]);
      if (u.startsWith('/truck-cartons/loadable')) return send([{ id: 5, name: 'Bottled Water 1.5L (12-pack)', stock: 60, carton_litres: 12 }]);
      return prev(url);
    });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    fireEvent.change(await screen.findByLabelText(/^Truck/), { target: { value: '1' } });
    fireEvent.change(await screen.findByLabelText('Product'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Cartons'), { target: { value: '5' } });
    const note = await screen.findByLabelText('Liters of this load');
    expect(note).toHaveTextContent('This load: 60 L + 456 L already on the truck = 516 L');
    expect(note).toHaveTextContent('more than the truck can carry');
  });
});
