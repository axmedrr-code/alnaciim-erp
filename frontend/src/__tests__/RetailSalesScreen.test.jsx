import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import RetailSalesTab from '../pages/sales/RetailSalesTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u.startsWith('/retail/warehouses')) return send([{ id: 3, name: 'Distribution Depot' }, { id: 4, name: 'Other Store' }]);
    if (u.includes('warehouse_id=3')) return send([{ id: 9, name: 'Bottle 1.5L', unit: 'pcs', stock: '170.000' }]);
    if (u.includes('warehouse_id=4')) return send([]);
    return send([]);
  });
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Cashier' }));
});
const urls = () => client.get.mock.calls.map((c) => c[0]);
const productSelect = () => screen.getByText(/Select a warehouse first|Product…|No stock in this warehouse/).closest('select');

// A sale could be started from a product with no stock in the chosen warehouse and failed only on Save ("Insufficient stock").
// Now the product list follows the warehouse and shows what is on hand.
describe('Retail sales screen: products follow the warehouse', () => {
  it('offers no products until a warehouse is chosen', async () => {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    await screen.findByRole('option', { name: 'Distribution Depot' });
    expect(productSelect()).toBeDisabled();
    expect(urls().some((u) => u.startsWith('/retail/products'))).toBe(false);
  });

  it('lists only the products in stock in the chosen warehouse, with the quantity on hand', async () => {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    const warehouse = (await screen.findByRole('option', { name: 'Distribution Depot' })).closest('select');
    fireEvent.change(warehouse, { target: { value: '3' } });
    expect(await screen.findByRole('option', { name: /Bottle 1\.5L \(pcs\) — in stock: 170/ })).toBeInTheDocument();
    expect(urls()).toContain('/retail/products?department=bottled_water&warehouse_id=3');
  });

  it('says so when the warehouse has no stock, and changing the warehouse clears the chosen product', async () => {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    const warehouse = (await screen.findByRole('option', { name: 'Distribution Depot' })).closest('select');
    fireEvent.change(warehouse, { target: { value: '3' } });
    const option = await screen.findByRole('option', { name: /Bottle 1\.5L/ });
    fireEvent.change(option.closest('select'), { target: { value: '9' } });
    expect(option.closest('select').value).toBe('9');
    fireEvent.change(warehouse, { target: { value: '4' } });
    expect(await screen.findByRole('option', { name: 'No stock in this warehouse' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('option', { name: 'No stock in this warehouse' }).closest('select').value).toBe(''));
  });
});
