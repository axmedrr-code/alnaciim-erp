import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import RequisitionsPage from '../pages/procurement/RequisitionsPage';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const LIST = [{ id: 5, pr_number: 'PR-5', title: 'Printer ink', department_name: 'Sales', requester_name: 'Sam', priority: 'normal', required_date: null, estimated_total: 40, status: 'dept_approved' }];
const SUMMARY = [
  { department_id: 2, department_name: 'Sales', status: 'submitted', n: 2, total: '80' },
  { department_id: 2, department_name: 'Sales', status: 'sourcing', n: 1, total: '40' },
  { department_id: 1, department_name: 'Production', status: 'dept_approved', n: 3, total: '300' }
];
const STAGES = [
  { key: 'submitted', label: 'Submitted', state: 'done', by: 'Sam', at: '2026-11-28T08:00:00Z' },
  { key: 'dept', label: 'Department Head', state: 'done', by: 'Hawa', at: '2026-11-28T09:00:00Z' },
  { key: 'ops', label: 'Operation Manager', state: 'current', note: 'Waiting for the Operation Manager' },
  { key: 'sourcing', label: 'Sourcing', state: 'todo' }, { key: 'po', label: 'Purchase order', state: 'todo' },
  { key: 'received', label: 'Goods received', state: 'todo' }, { key: 'paid', label: 'Paid', state: 'todo' }
];
const DETAIL = { ...LIST[0], version: 1, justification: 'Out of ink', lines: [], approvals: [], attachments: [], progress: { stages: STAGES, ended: null }, actions: {} };

beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u.includes('/summary')) return send(SUMMARY);
    if (u.endsWith('/requisitions/5')) return send(DETAIL);
    if (u.includes('/requisitions')) return send(LIST);
    return send([]);
  });
});
const renderAs = (role) => { localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role })); return render(<AuthProvider><RequisitionsPage /></AuthProvider>); };

// Finance, Operation and the logistics roles follow every department's requests: an overview per department and a progress tracker.
describe('Purchase requisitions: overview and progress tracker', () => {
  it.each(['Finance Officer', 'Route Supervisor', 'Supervisor', 'Data Entry Operator', 'Operation Manager'])('%s gets the overview by department', async (role) => {
    renderAs(role);
    fireEvent.click(await screen.findByRole('button', { name: 'Overview by department' }));
    const table = await screen.findByRole('table', { name: 'Requests by department' });
    const sales = within(table).getByText('Sales').closest('tr');
    expect(within(sales).getAllByText('2').length).toBeGreaterThan(0); // waiting for the Department Head
    expect(within(sales).getByText('$120.00')).toBeInTheDocument(); // estimated value of the department
    expect(within(table).getByText('Production')).toBeInTheDocument();
  });

  it('a role without the wider view does not get the overview', async () => {
    renderAs('Technician');
    await screen.findByRole('button', { name: 'My requests' });
    expect(screen.queryByRole('button', { name: 'Overview by department' })).not.toBeInTheDocument();
  });

  it('a request shows its progress: who did what, and where it waits now', async () => {
    renderAs('Finance Officer');
    fireEvent.click(await screen.findByRole('button', { name: 'Everything I can see' }));
    fireEvent.click(await screen.findByText('PR-5'));
    const tracker = await screen.findByRole('list', { name: 'Request progress' });
    const items = within(tracker).getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(items.map((i) => i.getAttribute('data-state'))).toEqual(['done', 'done', 'current', 'todo', 'todo', 'todo', 'todo']);
    expect(within(tracker).getByText('Waiting for the Operation Manager')).toBeInTheDocument();
    expect(within(tracker).getByText(/Hawa/)).toBeInTheDocument();
  });
});
