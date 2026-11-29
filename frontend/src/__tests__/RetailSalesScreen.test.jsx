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

// Ice and Bottled Water customers are separate: the customer search follows the Department, and switching the Department clears
// the customer that was chosen for the other business.
describe('Retail sales screen: customers follow the department', () => {
  const ICE_CUSTOMER = { id: 21, name: 'Grand Hotel Baraf', hno: '7769197', phone: '063', business_line: 'ice' };
  const BOTTLE_CUSTOMER = { id: 22, name: 'Hodan Shop', hno: '88', phone: '064', business_line: 'bottled_water' };
  beforeEach(() => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u.startsWith('/retail/warehouses')) return send([{ id: 3, name: 'Distribution Depot' }]);
      if (u.startsWith('/retail/customers/search') && u.includes('department=ice')) return send([ICE_CUSTOMER]);
      if (u.startsWith('/retail/customers/search') && u.includes('department=bottled_water')) return send([BOTTLE_CUSTOMER]);
      return send([]);
    });
  });
  const customerBox = () => screen.getByPlaceholderText('Search by HNO, name, or phone…');

  it('asks the server for the customers of the selected department only', async () => {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    await screen.findByRole('option', { name: 'Distribution Depot' });
    fireEvent.change(customerBox(), { target: { value: 'baraf' } });
    expect(await screen.findByText(/Hodan Shop/)).toBeInTheDocument(); // Bottled Water is the default department
    expect(urls()).toContain('/retail/customers/search?q=baraf&department=bottled_water');
    const dept = screen.getAllByRole('combobox')[0]; // Department
    fireEvent.change(dept, { target: { value: 'ice' } });
    fireEvent.change(customerBox(), { target: { value: 'baraf' } });
    expect(await screen.findByText(/Grand Hotel Baraf/)).toBeInTheDocument();
    expect(screen.queryByText(/Hodan Shop/)).not.toBeInTheDocument();
    expect(urls()).toContain('/retail/customers/search?q=baraf&department=ice');
  });

  it('switching the department drops the customer chosen for the other department', async () => {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    await screen.findByRole('option', { name: 'Distribution Depot' });
    fireEvent.change(customerBox(), { target: { value: 'hodan' } });
    fireEvent.click(await screen.findByText(/Hodan Shop/));
    expect(await screen.findByText('Selected customer')).toBeInTheDocument();
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ice' } });
    await waitFor(() => expect(screen.queryByText('Selected customer')).not.toBeInTheDocument());
    expect(customerBox()).toHaveValue('');
  });
});

// Receive Payment and Customer Statement follow the department too.
describe('Retail Receive Payment / Statement: customers follow the department', () => {
  const FOUND = { id: 31, hno: '77', name: 'Hodan Shop', phone: '064', outstanding_balance: 5, department_balances: [{ key: 'bottled_water', label: 'Bottled Water', balance: 5 }] };
  beforeEach(() => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u.startsWith('/retail/warehouses')) return send([]);
      if (u.startsWith('/billing/customers/search')) return send([FOUND]);
      return send([]);
    });
  });
  async function openTab(name) {
    render(<AuthProvider><RetailSalesTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name }));
  }

  it('Receive Payment asks for the customers of the selected department and drops the customer when it changes', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Cashier' }));
    await openTab('Receive Payment');
    fireEvent.change(screen.getByPlaceholderText('Search by invoice number, customer, or phone…'), { target: { value: 'hodan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Hodan Shop')).toBeInTheDocument();
    expect(urls()).toContain('/billing/customers/search?q=hodan&business_line=bottled_water');
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ice' } }); // Department
    await waitFor(() => expect(screen.queryByText('Hodan Shop')).not.toBeInTheDocument());
    expect(screen.getByPlaceholderText('Search by invoice number, customer, or phone…')).toHaveValue('');
    fireEvent.change(screen.getByPlaceholderText('Search by invoice number, customer, or phone…'), { target: { value: 'baraf' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(urls()).toContain('/billing/customers/search?q=baraf&business_line=ice'));
  });

  it('Customer Statement asks for the customers of the selected department too', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Cashier' }));
    await openTab('Customer Statement');
    fireEvent.change(screen.getByPlaceholderText('Search by HNO, name, or phone…'), { target: { value: 'hodan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Hodan Shop')).toBeInTheDocument();
    expect(urls()).toContain('/billing/customers/search?q=hodan&business_line=bottled_water');
  });
});

