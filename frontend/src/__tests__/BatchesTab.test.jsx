import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import BatchesTab from '../pages/production/BatchesTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const batch = (id, o = {}) => ({ id, batch_number: `PB-${id}`, production_type: 'BOTTLING', product_id: 10 + id, product_name: 'Bottled Water 1.5L (12-pack)', machine_id: 1, machine_name: 'Filling Line 1', planned_qty: 100, actual_qty: null, unit: 'box', status: 'planned', supervisor_id: 1, ...o });
const BATCHES = [
  batch(1, { bom_id: 5, bom_name: 'rays 500ml', bom_active: true }),
  batch(2, { product_name: 'Bottled Water 5L (4-pack)', machine_name: 'Blow Machine', bom_id: 6, bom_name: '5L BOM', bom_active: true }),
  batch(3, { product_name: 'Ice Block 5kg', machine_name: 'Ice Line', bom_id: null, bom_name: null })
];
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u.startsWith('/production/batches')) return send(BATCHES);
    if (u === '/production/machines') return send([{ id: 1, name: 'Filling Line 1' }]);
    if (u === '/products?type=finished_good') return send([{ id: 11, name: 'Bottled Water 1.5L (12-pack)' }, { id: 14, name: 'Ice Block 5kg' }]);
    if (u === '/warehouses') return send([]);
    if (u === '/production/bom') return send([{ id: 5, product_id: 11, name: 'rays 500ml', item_count: 2, is_active: true }]);
    return send([]);
  });
});
const open = async () => {
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Production Manager' }));
  render(<AuthProvider><BatchesTab /></AuthProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'All batches' }));
  await screen.findByText('PB-1');
};
const search = (text) => fireEvent.change(screen.getByPlaceholderText(/Search batch/), { target: { value: text } });

describe('Production orders: the bill of materials is shown and searchable', () => {
  it('shows the name of the bill of materials of each order (a dash when the product has none)', async () => {
    await open();
    const rows = screen.getAllByRole('row');
    expect(within(rows.find((r) => r.textContent.includes('PB-1'))).getByText('rays 500ml')).toBeInTheDocument();
    expect(within(rows.find((r) => r.textContent.includes('PB-3'))).getByText('—')).toBeInTheDocument();
  });

  it('finds an order by the name of its bill of materials', async () => {
    await open();
    search('rays 500ml');
    expect(screen.getByText('PB-1')).toBeInTheDocument();
    expect(screen.queryByText('PB-2')).toBeNull();
    expect(screen.queryByText('PB-3')).toBeNull();
  });

  it('finds an order by its product, and by its machine (they were not searchable)', async () => {
    await open();
    search('5L (4-pack)');
    expect(screen.getByText('PB-2')).toBeInTheDocument();
    expect(screen.queryByText('PB-1')).toBeNull();
    search('Ice Line');
    expect(screen.getByText('PB-3')).toBeInTheDocument();
    expect(screen.queryByText('PB-2')).toBeNull();
  });

  it('still finds an order by its batch number', async () => {
    await open();
    search('PB-2');
    expect(screen.getByText('PB-2')).toBeInTheDocument();
    expect(screen.queryByText('PB-1')).toBeNull();
  });

  it('the order form shows the bill of materials of the chosen output product, or says there is none', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /New Production Order/ }));
    const product = screen.getByText('Output Product').closest('.form-field').querySelector('select');
    fireEvent.change(product, { target: { value: '11' } });
    expect(screen.getByLabelText('Bill of materials of the product')).toHaveTextContent('Bill of Materials: rays 500ml · 2 material(s)');
    fireEvent.change(product, { target: { value: '14' } });
    expect(screen.getByLabelText('Bill of materials of the product')).toHaveTextContent('This product has no Bill of Materials yet');
  });
});
