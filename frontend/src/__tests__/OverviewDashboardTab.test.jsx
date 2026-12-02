import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import OverviewDashboardTab from '../pages/sales/OverviewDashboardTab';

vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  return { ResponsiveContainer: Box, PieChart: Box, Pie: Box, Cell: Box, Tooltip: Box, Legend: Box };
});
vi.mock('../api/client', () => ({ default: { get: vi.fn() } }));
import client from '../api/client';

const forbidden = () => Promise.reject({ response: { status: 403, data: { error: 'Requires one of roles: Admin, Finance Officer' } }, message: 'Request failed' });
const ok = (data) => Promise.resolve({ data: { data } });
const DEBTORS = { total_outstanding: 125.5, debtors: [{ name: 'Acme Debtor', balance: 125.5 }] };

function answer(routes) {
  client.get.mockImplementation((url) => {
    const key = Object.keys(routes).find((k) => String(url).startsWith(k));
    return key ? routes[key]() : ok([]);
  });
}
beforeEach(() => client.get.mockReset());

// Regression: /reports/cash-summary is a Finance report (403 for a Sales Manager). The dashboard waited for it, so a Sales Manager
// saw "Loading…" for ever.
describe('Sales Overview Dashboard', () => {
  it('shows the sales figures to a Sales Manager although the cash report is refused (403)', async () => {
    answer({ '/reports/cash-summary': forbidden, '/reports/debtors': () => ok(DEBTORS) });
    render(<OverviewDashboardTab />);
    expect(await screen.findByText('Outstanding Receivables')).toBeInTheDocument();
    expect(screen.getAllByText('$125.50').length).toBeGreaterThan(0);
    expect(screen.getByText('Acme Debtor')).toBeInTheDocument();
    expect(screen.getByText('Shown to Finance only')).toBeInTheDocument();
    expect(screen.getByText('The cash report is shown to Finance only.')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('a Finance Officer still sees the cash figures', async () => {
    answer({ '/reports/cash-summary': () => ok({ total_collected: 77, sale_type_split: [{ sale_type: 'cash', order_count: 3, total: 77 }] }), '/reports/debtors': () => ok(DEBTORS) });
    render(<OverviewDashboardTab />);
    expect((await screen.findAllByText('$77.00')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Shown to Finance only')).not.toBeInTheDocument();
  });

  it('a failing receivables request shows an error instead of loading for ever', async () => {
    answer({ '/reports/cash-summary': () => ok({ total_collected: 0, sale_type_split: [] }), '/reports/debtors': () => Promise.reject({ message: 'Network Error' }) });
    render(<OverviewDashboardTab />);
    expect(await screen.findByText(/Could not load the dashboard: Network Error/)).toBeInTheDocument();
  });

  it('hides the debtors of the automated tests (E2E, TST…) unless asked; the total and the count follow', async () => {
    const MIXED = { total_outstanding: 2825.5, debtors: [
      { name: 'E2E Tank Customer 1', balance: 1300 }, { name: 'TST Walk-in 7', balance: 1400 }, { name: 'Acme Debtor', balance: 125.5 }] };
    answer({ '/reports/cash-summary': () => ok({ total_collected: 0, sale_type_split: [] }), '/reports/debtors': () => ok(MIXED) });
    render(<OverviewDashboardTab />);
    expect(await screen.findByText('Acme Debtor')).toBeInTheDocument();
    expect(screen.queryByText('E2E Tank Customer 1')).not.toBeInTheDocument();
    expect(screen.queryByText('TST Walk-in 7')).not.toBeInTheDocument();
    expect(screen.getAllByText('$125.50').length).toBeGreaterThan(0);
    expect(screen.getByText('1 customers')).toBeInTheDocument();
    expect(screen.getByText('· 2 hidden')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Show test data/));
    expect(screen.getByText('E2E Tank Customer 1')).toBeInTheDocument();
    expect(screen.getByText('$2825.50')).toBeInTheDocument();
    expect(screen.getByText('3 customers')).toBeInTheDocument();
  });
});
