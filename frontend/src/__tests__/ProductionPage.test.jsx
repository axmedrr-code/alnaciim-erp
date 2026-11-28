import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import ProductionPage from '../pages/production/ProductionPage';
import InventoryTypeTab from '../pages/production/InventoryTypeTab';

vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  return { ResponsiveContainer: Box, LineChart: Box, Line: Box, BarChart: Box, Bar: Box, PieChart: Box, Pie: Box, Cell: Box, XAxis: Box, YAxis: Box, CartesianGrid: Box, Tooltip: Box, Legend: Box, AreaChart: Box, Area: Box };
});
vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation(() => new Promise(() => {})); // every tab just waits: only the tab list is under test
});
const renderAs = (role, ui = <ProductionPage />) => {
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role }));
  return render(<AuthProvider>{ui}</AuthProvider>);
};

// /reports/inventory is 403 for a Technician. The Materials & Goods tabs called it and sat on "Loading…" for ever.
describe('Production page: stock tabs', () => {
  it('a Technician is not offered Materials & Goods', () => {
    renderAs('Technician');
    expect(screen.getByText('Production Orders')).toBeInTheDocument();
    expect(screen.queryByText('Materials & Goods')).not.toBeInTheDocument();
  });

  it.each(['Admin', 'Production Manager'])('%s still gets Materials & Goods', (role) => {
    renderAs(role);
    expect(screen.getByText('Materials & Goods')).toBeInTheDocument();
  });

  it('a refused stock request shows a message instead of loading for ever', async () => {
    client.get.mockImplementation(() => Promise.reject({ response: { status: 403, data: { error: 'Requires one of roles: Admin' } }, message: 'x' }));
    renderAs('Admin', <InventoryTypeTab productType="raw_material" label="Raw Material" />);
    expect(await screen.findByText(/Could not load the stock: Requires one of roles/)).toBeInTheDocument();
  });
});
