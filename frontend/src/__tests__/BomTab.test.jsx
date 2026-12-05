import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import BomTab from '../pages/production/BomTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const RAW = [{ id: 1, name: 'Preform 500ml', unit: 'pcs' }, { id: 2, name: 'Cap', unit: 'pcs' }, { id: 3, name: 'Label', unit: 'pcs' }];
// Preform: 1,000 in two stores; Cap: 30; Label: none in any store
const STOCK = [
  { product_id: 1, quantity: '600', warehouse_name: 'Materials A' }, { product_id: 1, quantity: '400', warehouse_name: 'Materials B' },
  { product_id: 2, quantity: '30', warehouse_name: 'Materials A' }
];
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/production/bom') return send([]);
    if (u === '/products?type=finished_good') return send([{ id: 9, name: 'Bottled Water 500ml (24-pack)' }]);
    if (u === '/products?type=raw_material') return send(RAW);
    if (u === '/inventory/stock-levels') return send(STOCK);
    return send([]);
  });
});
const open = async () => {
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Production Manager' }));
  render(<AuthProvider><BomTab /></AuthProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /New Bill of Materials/ }));
  await screen.findByText('Materials per Unit');
};
const row = (i) => ({ select: screen.getAllByRole('combobox').filter((s) => s.querySelector('option[value="1"]'))[i], qty: screen.getAllByPlaceholderText('Qty per unit')[i] });

describe('Bill of materials: the stock is shown while the recipe is made', () => {
  it('lists each material with what is in stock (all stores together)', async () => {
    await open();
    const { select } = row(0);
    expect(within(select).getByRole('option', { name: 'Preform 500ml — in stock: 1,000 pcs' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Cap — in stock: 30 pcs' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Label — in stock: 0 pcs' })).toBeInTheDocument();
  });

  it('says how many units the stock covers when it is enough', async () => {
    await open();
    fireEvent.change(row(0).select, { target: { value: '1' } });
    fireEvent.change(row(0).qty, { target: { value: '24' } });
    expect(screen.getByLabelText('Stock of this material')).toHaveTextContent('In stock: 1,000 pcs — enough for 41 unit(s)');
    expect(screen.getByLabelText('Stock check')).toHaveTextContent('you can make 41 unit(s)');
  });

  it('names the material that is short when the stock cannot make even one unit', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Add Material/ }));
    fireEvent.change(row(0).select, { target: { value: '1' } });
    fireEvent.change(row(0).qty, { target: { value: '24' } });
    fireEvent.change(row(1).select, { target: { value: '3' } });
    fireEvent.change(row(1).qty, { target: { value: '24' } });
    const check = screen.getByLabelText('Stock check');
    expect(check).toHaveTextContent('Not enough stock to make even one unit');
    expect(check).toHaveTextContent('Label (in stock 0 pcs, one unit needs 24)');
    expect(check).not.toHaveTextContent('Preform 500ml'); // the one that is enough is not named
    expect(check).toHaveTextContent('You can still save the BOM');
  });

  it('with several materials, the one that limits the number of units is named', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Add Material/ }));
    fireEvent.change(row(0).select, { target: { value: '1' } });
    fireEvent.change(row(0).qty, { target: { value: '24' } }); // 41 units
    fireEvent.change(row(1).select, { target: { value: '2' } });
    fireEvent.change(row(1).qty, { target: { value: '1' } }); // 30 units
    const check = screen.getByLabelText('Stock check');
    expect(check).toHaveTextContent('you can make 30 unit(s), limited by Cap');
  });

  it('shows no stock when the user may not read the stores, and the form still works', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/inventory/stock-levels') return Promise.reject({ response: { status: 403, data: { error: 'no' } } });
      if (u === '/products?type=raw_material') return send(RAW);
      return send([]);
    });
    await open();
    expect(screen.queryByLabelText('Stock check')).toBeNull();
    expect(within(row(0).select).getByRole('option', { name: 'Cap' })).toBeInTheDocument();
  });
});

describe('Bill of materials: a product has only one', () => {
  const withBoms = () => {
    const prev = client.get.getMockImplementation();
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/production/bom') return send([{ id: 5, product_id: 9, name: 'rays 500ml', is_active: true, item_count: 2 }]);
      return prev(url);
    });
  };
  it('says which products already have one, and refuses to make a second before the Save fails', async () => {
    withBoms();
    await open();
    const fg = screen.getByText('Finished Good').closest('.form-field').querySelector('select');
    expect(within(fg).getByRole('option', { name: 'Bottled Water 500ml (24-pack) — has a BOM' })).toBeInTheDocument();
    fireEvent.change(fg, { target: { value: '9' } });
    expect(screen.getByRole('alert')).toHaveTextContent('already has the Bill of Materials “rays 500ml”');
    expect(screen.getByRole('button', { name: /Save BOM/ })).toBeDisabled();
  });
});

describe('Bill of materials: a recipe can be changed (empty bottle instead of the preform)', () => {
  it('the Production Manager swaps the preform for the empty bottle and saves', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/production/bom') return send([{ id: 5, product_id: 9, name: 'BOM 24-pack', product_name: 'Bottled Water 500ml (24-pack)', is_active: true }]);
      if (u === '/production/bom/5') return send({ id: 5, name: 'BOM 24-pack', product_name: 'Bottled Water 500ml (24-pack)', items: [{ raw_material_product_id: 1, raw_material_name: 'Preform 500ml', quantity_per_unit: '24.0000', unit: 'pcs' }] });
      if (u === '/products?type=raw_material') return send([...RAW, { id: 7, name: 'Empty bottle 500ml', unit: 'pcs' }]);
      return send([]);
    });
    client.put = vi.fn().mockResolvedValue({ data: { data: {} } });
    localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Production Manager' }));
    render(<AuthProvider><BomTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /View/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit materials' }));
    fireEvent.change(screen.getByLabelText('Material 1'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save materials' }));
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/production/bom/5', { items: [{ raw_material_product_id: 7, quantity_per_unit: 24 }] }));
  });

  it('someone who cannot edit recipes does not get the Edit button', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/production/bom') return send([{ id: 5, product_id: 9, name: 'BOM 24-pack', product_name: 'Bottled Water', is_active: true }]);
      if (u === '/production/bom/5') return send({ id: 5, name: 'BOM 24-pack', product_name: 'Bottled Water', items: [] });
      return send([]);
    });
    localStorage.setItem('user', JSON.stringify({ id: 2, fullName: 'C', role: 'Cashier' }));
    render(<AuthProvider><BomTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /View/ }));
    await screen.findByText(/BOM 24-pack — Bottled Water/);
    expect(screen.queryByRole('button', { name: 'Edit materials' })).not.toBeInTheDocument();
  });
});
