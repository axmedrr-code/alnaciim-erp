import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import MaterialIssuesTab, { isTestRequisition, isTestWarehouse } from '../pages/procurement/MaterialIssuesTab';
import client from '../api/client';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));

const REQS = [
  { id: 1, pr_number: 'PR-2026-00500', title: 'Preforms for line 2', status: 'po_issued', requester_name: 'Amina Ali' },
  { id: 2, pr_number: 'PR-2026-00442', title: 'Sourcing test', status: 'po_issued', requester_name: 'E2E proc phase2 req' },
  { id: 3, pr_number: 'PR-2026-00501', title: 'Draft one', status: 'draft', requester_name: 'Amina Ali' }
];
const WHS = [
  { id: 10, code: 'WH-RM-01', name: 'Raw Material Store', is_active: true },
  { id: 11, code: 'WH-FG-01', name: 'Finished Goods Warehouse', is_active: true },
  { id: 12, code: 'TST-RM-X', name: 'E2E Raw Store', is_active: true },
  { id: 13, code: 'WH-OLD', name: 'Old Store', is_active: false }
];
const ISSUABLE = { requisition: { id: 1 }, lines: [{ requisition_line_id: 7, item_name: 'PET Preform 12g', unit: 'pcs', product_id: 55, requested: 1000, accepted: 800, issued: 0, available_to_issue: 800 }] };
const LEVELS = [
  { product_id: 55, product_name: 'PET Preform 12g', warehouse_id: 10, quantity: 800, unit: 'pcs' },
  { product_id: 55, product_name: 'PET Preform 12g', warehouse_id: 12, quantity: 50, unit: 'pcs' },
  { product_id: 55, product_name: 'PET Preform 12g', warehouse_id: 13, quantity: 5, unit: 'pcs' },
  { product_id: 55, product_name: 'PET Preform 12g', warehouse_id: 11, quantity: 0, unit: 'pcs' }
];

beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    if (url === '/procurement/requisitions') return Promise.resolve({ data: { data: REQS } });
    if (url === '/warehouses') return Promise.resolve({ data: { data: WHS } });
    if (url === '/procurement/issues/issuable/1') return Promise.resolve({ data: { data: ISSUABLE } });
    if (url.startsWith('/inventory/stock-levels?product_id=55')) return Promise.resolve({ data: { data: LEVELS } });
    return Promise.resolve({ data: { data: [] } });
  });
  localStorage.setItem('user', JSON.stringify({ id: 9, fullName: 'Inv', role: 'Inventory Manager' }));
});


describe('Material issue form', () => {
  it('hides automated-test requisitions and offers only active stores that hold the items, with quantities', async () => {
    render(<AuthProvider><MaterialIssuesTab /></AuthProvider>);
    const [req, wh] = await waitFor(() => { const c = screen.getAllByRole('combobox'); expect(c.length).toBe(2); return c; });
    await within(req).findByRole('option', { name: /PR-2026-00500/ });
    expect(within(req).queryByRole('option', { name: /Sourcing test/ })).toBeNull();
    expect(within(req).queryByRole('option', { name: /Draft one/ })).toBeNull();
    expect(wh).toBeDisabled();

    fireEvent.change(req, { target: { value: '1' } });
    await waitFor(() => expect(wh).not.toBeDisabled());
    const names = within(wh).getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(['Select warehouse…', 'Raw Material Store — PET Preform 12g 800 pcs']);
    expect(wh).toHaveValue('10'); // the only store with the items is preselected
  });

  it('shows test stores again when the test-data filter is switched off', async () => {
    render(<AuthProvider><MaterialIssuesTab /></AuthProvider>);
    fireEvent.click(await screen.findByLabelText('Hide automated-test data'));
    const [req, wh] = screen.getAllByRole('combobox');
    await within(req).findByRole('option', { name: /Sourcing test/ });
    fireEvent.change(req, { target: { value: '1' } });
    await waitFor(() => expect(within(wh).getAllByRole('option').map((o) => o.textContent)).toContain('E2E Raw Store — PET Preform 12g 50 pcs'));
    expect(within(wh).queryByRole('option', { name: /Old Store/ })).toBeNull(); // inactive never offered
    expect(within(wh).queryByRole('option', { name: /Finished Goods/ })).toBeNull(); // no stock
  });

  it('explains when no store holds the items', async () => {
    client.get.mockImplementation((url) => {
      if (url === '/procurement/requisitions') return Promise.resolve({ data: { data: REQS } });
      if (url === '/warehouses') return Promise.resolve({ data: { data: WHS } });
      if (url === '/procurement/issues/issuable/1') return Promise.resolve({ data: { data: ISSUABLE } });
      return Promise.resolve({ data: { data: [] } });
    });
    render(<AuthProvider><MaterialIssuesTab /></AuthProvider>);
    const [req] = await waitFor(() => { const c = screen.getAllByRole('combobox'); expect(c.length).toBe(2); return c; });
    await within(req).findByRole('option', { name: /PR-2026-00500/ });
    fireEvent.change(req, { target: { value: '1' } });
    expect(await screen.findByText(/Receive the goods \(GRN\) first/)).toBeInTheDocument();
  });
});

describe('test-data rules', () => {
  it('recognises automated-test rows and leaves real and UAT rows alone', () => {
    expect(isTestRequisition({ requester_name: 'E2E Procurement Officer (proc)' })).toBe(true);
    expect(isTestRequisition({ requester_name: 'UAT Head of Delivery' })).toBe(false);
    expect(isTestWarehouse({ code: 'TST-POS-W', name: 'E2E POS Store' })).toBe(true);
    expect(isTestWarehouse({ code: 'X', name: 'Truck TST-TCR-A-1 (cartons)' })).toBe(true);
    expect(isTestWarehouse({ code: 'WH-RM-01', name: 'Raw Material Store' })).toBe(false);
    expect(isTestWarehouse({ code: 'UAT-TRK-1', name: 'Truck UAT-TRK-1 (cartons)' })).toBe(false);
  });
});
