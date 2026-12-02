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

  it('a truck loaded from two stores names both with what each gave', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/truck-cartons') return send([{ ...LOAD, sources: [{ warehouse_id: 9, name: 'Finished Goods Warehouse', quantity: 20 }, { warehouse_id: 10, name: 'Second Store', quantity: 30 }] }]);
      return send([]);
    });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    expect(await screen.findByText(/From Finished Goods Warehouse \(20\) \+ Second Store \(30\)/)).toBeInTheDocument();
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

describe('Truck cartons: the capacity of the truck in cartons', () => {
  const FULL = { ...LOAD, truck_id: 1, cartons_on_truck: 38, capacity_cartons: 40, over_capacity: false };
  const withLoad = (load, trucks) => {
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/truck-cartons') return send([load]);
      if (u === '/trucks' && trucks) return send(trucks);
      return prev(url);
    });
  };

  it('shows the cartons on the truck against its capacity', async () => {
    withLoad(FULL);
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    const cap = await screen.findByLabelText('Capacity of truck TRK-12');
    expect(cap).toHaveTextContent('38 of 40 cartons (95%)');
    expect(cap).not.toHaveTextContent('more than the truck can carry');
  });

  it('warns in red when there are more cartons than the truck can carry', async () => {
    withLoad({ ...FULL, cartons_on_truck: 50, over_capacity: true });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    expect(await screen.findByLabelText('Capacity of truck TRK-12')).toHaveTextContent('50 of 40 cartons (125%) — more than the truck can carry');
  });

  it('shows nothing when the truck has no capacity in cartons', async () => {
    withLoad({ ...FULL, capacity_cartons: null });
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    await screen.findByText('Truck TRK-12');
    expect(screen.queryByLabelText('Capacity of truck TRK-12')).toBeNull();
  });

  it('while loading, shows the cartons of this load with what is already on the truck, and warns when over', async () => {
    withLoad(FULL, [{ id: 1, plate_number: 'TRK-12', status: 'active', capacity: 40, capacity_unit: 'cartons' }]);
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    fireEvent.change(await screen.findByLabelText(/^Truck/), { target: { value: '1' } });
    fireEvent.change(await screen.findByLabelText('Product'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Cartons'), { target: { value: '5' } });
    const note = await screen.findByLabelText('Cartons of this load');
    expect(note).toHaveTextContent('This load: 5 + 38 already on the truck = 43 of 40 cartons');
    expect(note).toHaveTextContent('more than the truck can carry');
  });
});

describe('Truck cartons: which trucks can be loaded', () => {
  it('offers active trucks only, and not a tanker (capacity in liters)', async () => {
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => (String(url) === '/trucks' ? send([
      { id: 1, plate_number: 'CARTON-1', status: 'active', capacity: 200, capacity_unit: 'cartons' },
      { id: 2, plate_number: 'NOUNIT-2', status: 'active' },
      { id: 3, plate_number: 'TANKER-3', status: 'active', capacity: 5000, capacity_unit: 'liters' },
      { id: 4, plate_number: 'OLD-4', status: 'inactive' }
    ]) : prev(url)));
    renderAs('Storekeeper', { assignedWarehouseId: 9 });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    const truck = (await screen.findByText('Truck', { selector: 'label' })).querySelector('select');
    const names = [...truck.querySelectorAll('option')].map((o) => o.textContent);
    expect(names).toEqual(['Select…', 'CARTON-1', 'NOUNIT-2']);
  });

  it('a Storekeeper with no store assigned is told so, instead of a form that cannot work', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: null });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No store is assigned to you');
    expect(screen.getByRole('alert')).toHaveTextContent('Settings → Users → Assigned Warehouse');
    expect(screen.queryByRole('button', { name: 'Load the truck' })).toBeNull();
  });

  it('a team lead chooses among his own store and the stores of his team, and not any other', async () => {
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => (String(url) === '/warehouses' ? send([
      { id: 9, name: 'Finished Goods Warehouse', is_active: true }, { id: 12, name: 'Ice Store', is_active: true }, { id: 15, name: 'Other Store', is_active: true }
    ]) : prev(url)));
    renderAs('Storekeeper', { assignedWarehouseId: 9, warehouseIds: [9, 12] });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    const store = (await screen.findByText('Store', { selector: 'label' })).querySelector('select');
    await waitFor(() => expect([...store.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Select…', 'Finished Goods Warehouse', 'Ice Store']));
  });

  it('a Storekeeper with one store (no team) is not asked for the store', async () => {
    renderAs('Storekeeper', { assignedWarehouseId: 9, warehouseIds: [9] });
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    expect(await screen.findByRole('button', { name: 'Load the truck' })).toBeInTheDocument();
    expect(screen.queryByText('Store', { selector: 'label' })).toBeNull();
  });

  it('the Admin still chooses the store', async () => {
    renderAs('Admin');
    fireEvent.click(await screen.findByRole('button', { name: '+ Load cartons on a truck' }));
    expect(await screen.findByRole('button', { name: 'Load the truck' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
