import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import ReportsPage from '../pages/reports/ReportsPage';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const SALES = [
  { product_name: 'Bulk Water (Tanker)', customer_name: 'E2E Route Customer 1', sales_rep_name: 'E2E rop sales', units_sold: '450', revenue: '900' },
  { product_name: 'TST TCR Bottle 7499426', customer_name: 'TST TCR Customer 7499426', sales_rep_name: 'E2E tcr cash', units_sold: '17', revenue: '340' },
  { product_name: 'Bottled Water 1.5L (12-pack)', customer_name: 'Jaamac Ciise', sales_rep_name: 'Dhubane', units_sold: '3', revenue: '16.5' },
  { product_name: 'Bottled Water 19L Dispenser Bottle', customer_name: 'Jaamac Ciise', sales_rep_name: 'Dhubane', units_sold: '5', revenue: '15' },
  { product_name: 'Bottled Water 500ml (24-pack)', customer_name: 'Hodan Shop', sales_rep_name: 'TSTrep Real?', units_sold: '1', revenue: '4.5' } // "TSTrep" is not a test prefix (no word boundary)
];
const CUSTOMERS = [
  { hno: '1', name: 'E2E Billing Customer 1', type: 'retail', order_count: 2, total_sales: '400' },
  { hno: '2', name: 'Jaamac Ciise', type: 'retail', order_count: 1, total_sales: '31.5' }
];
beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u.startsWith('/reports/sales-by-customer')) return send(CUSTOMERS);
    if (u.startsWith('/reports/sales')) return send(SALES);
    return send([]);
  });
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'Admin', role: 'Admin' }));
});
const openSales = async (tab) => {
  render(<AuthProvider><ReportsPage /></AuthProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /^Sales$/ }));
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(tab) }));
};

describe('Reports: the test data is hidden unless it is asked for', () => {
  it('the Sales Report hides the rows of the automated tests (E2E, TST) and says how many', async () => {
    await openSales('Sales Report');
    expect((await screen.findAllByText('Dhubane', { selector: 'td' })).length).toBe(2);
    expect(screen.queryByText('E2E Route Customer 1')).toBeNull();
    expect(screen.queryByText('TST TCR Customer 7499426')).toBeNull();
    expect(screen.getByText('· 2 hidden')).toBeInTheDocument();
    expect(screen.getAllByText('Jaamac Ciise')).toHaveLength(2); // both lines of the real sale
  });

  it('Show test data brings them back', async () => {
    await openSales('Sales Report');
    await screen.findByText('Hodan Shop');
    fireEvent.click(screen.getByLabelText(/Show test data/));
    expect(screen.getByText('E2E Route Customer 1')).toBeInTheDocument();
    expect(screen.getByText('TST TCR Customer 7499426')).toBeInTheDocument();
    expect(screen.queryByText(/hidden/)).toBeNull();
  });

  it('a real name that only starts with the letters of a test prefix is not hidden', async () => {
    await openSales('Sales Report');
    expect(await screen.findByText('Hodan Shop')).toBeInTheDocument();
  });

  it('Sales by Customer hides the test customers too', async () => {
    await openSales('Sales by Customer');
    expect(await screen.findByText('Jaamac Ciise')).toBeInTheDocument();
    expect(screen.queryByText('E2E Billing Customer 1')).toBeNull();
    fireEvent.click(screen.getByLabelText(/Show test data/));
    expect(screen.getByText('E2E Billing Customer 1')).toBeInTheDocument();
  });
});
