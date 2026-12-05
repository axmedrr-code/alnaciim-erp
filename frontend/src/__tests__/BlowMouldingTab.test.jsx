import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { BlowDailyLogTab, BlowDeductionsTab, BlowBottlesTab, previewCharge } from '../pages/production/BlowMouldingTab';
import client from '../api/client';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));

const WORKERS = [{ id: 1, code: 'BLW-01', full_name: 'Cali Blower', station: 'blow', is_active: true }, { id: 2, code: 'FIL-01', full_name: 'Filler Person', station: 'filling', is_active: true }];
const PRODUCTS = [{ id: 11, name: 'PET Preform 12g', unit_cost: '0.05' }, { id: 12, name: 'Empty bottle 500ml', unit_cost: '0' }];
const WHS = [{ id: 1, name: 'Raw Material Store', type: 'raw_material', is_active: true }, { id: 3, name: 'Empty Bottle Store', type: 'raw_material', is_active: true }, { id: 2, name: 'FG', type: 'finished_goods', is_active: true }];
const LOGS = [{ id: 7, log_date: '2026-12-04', worker_name: 'Cali Blower', worker_code: 'BLW-01', good_qty: '11000', damaged_qty: '400', loss_pct: '3.51', allowance_qty: '20', chargeable_qty: '380', charge_amount: '19.00', damage_reason: 'mould too hot', status: 'recorded' }];

function as(role) { localStorage.setItem('user', JSON.stringify({ id: 9, fullName: 'X', role })); }
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset(); client.put.mockReset();
  client.get.mockImplementation((url) => {
    if (url === '/production/blow/rules') return Promise.resolve({ data: { data: { station: 'blow', free_allowance: '20' } } });
    if (url === '/production/blow/workers') return Promise.resolve({ data: { data: WORKERS } });
    if (url === '/production/blow/bottles') return Promise.resolve({ data: { data: [{ id: 12, sku: 'EB-500', name: 'Empty bottle 500ml', unit: 'pcs', stock_qty: '2400', stores: [{ warehouse: 'Empty Bottle Store', quantity: '2400' }], unit_cost: '0.0600', good_qty: '2400', damaged_qty: '60', preforms: ['PET Preform 12g'], used_in: ['Bottled Water 500ml'], last_log_date: '2026-12-05' }, { id: 13, sku: 'EB-1500', name: 'Empty bottle 1.5L', unit: 'pcs', stock_qty: '0', stores: [], unit_cost: '0', good_qty: '0', damaged_qty: '0', preforms: [], used_in: [], last_log_date: '2026-12-01' }] } });
    if (url.startsWith('/production/blow/logs')) return Promise.resolve({ data: { data: LOGS } });
    if (url.startsWith('/products')) return Promise.resolve({ data: { data: PRODUCTS } });
    if (url === '/warehouses') return Promise.resolve({ data: { data: WHS } });
    if (url.startsWith('/production/blow/deductions')) return Promise.resolve({ data: { data: { month: '2026-12', workers: [{ worker_id: 1, worker_code: 'BLW-01', worker_name: 'Cali Blower', days: 3, good_qty: '30000', damaged_qty: '450', loss_pct: '1.48', days_over_allowance: 1, chargeable_qty: '380', approved_amount: '19.00', pending_amount: '0', waived_amount: '0' }] } } });
    return Promise.resolve({ data: { data: [] } });
  });
});

describe('charge rule', () => {
  it('charges only what is above the allowance, at the preform cost', () => {
    expect(previewCharge(400, 20, 0.05)).toEqual({ chargeable: 380, amount: 19 });
    expect(previewCharge(20, 20, 0.05)).toEqual({ chargeable: 0, amount: 0 });
    expect(previewCharge(15, 20, 0.05)).toEqual({ chargeable: 0, amount: 0 });
  });
});

describe('Blow moulding daily log', () => {
  it('shows the live charge, offers only blow workers and raw stores, and posts the log', async () => {
    as('Production Manager');
    render(<AuthProvider><BlowDailyLogTab /></AuthProvider>);
    const worker = await screen.findByLabelText('Worker');
    expect(worker).toHaveTextContent('Cali Blower');
    expect(worker).not.toHaveTextContent('Filler Person');
    await waitFor(() => expect(screen.getByLabelText('Empty bottles kept in')).toHaveTextContent('Empty Bottle Store'));
    expect(screen.getByLabelText('Empty bottles kept in')).not.toHaveTextContent('FG');
    fireEvent.change(worker, { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Preform used'), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('Empty bottle produced'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Preforms taken from'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Empty bottles kept in'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Good empty bottles (pcs)'), { target: { value: '11000' } });
    fireEvent.change(screen.getByLabelText('Damaged / lost (pcs)'), { target: { value: '400' } });
    expect(screen.getByRole('status')).toHaveTextContent('380 pcs × $0.05 = $19.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save log' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('reason for the damaged bottles');
    expect(client.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Reason for the damage'), { target: { value: 'mould too hot' } });
    client.post.mockResolvedValue({ data: { data: { chargeable_qty: '380', charge_amount: '19.00' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Save log' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/production/blow/logs', expect.objectContaining({ worker_id: 1, preform_product_id: 11, bottle_product_id: 12, raw_warehouse_id: 1, bottle_warehouse_id: 3, good_qty: 11000, damaged_qty: 400, damage_reason: 'mould too hot' })));
    expect(await screen.findByText(/380 pcs above normal \(\$19.00\) wait for a Production Manager/)).toBeInTheDocument();
  });

  it('within the allowance it says nothing is charged', async () => {
    as('Production Manager');
    render(<AuthProvider><BlowDailyLogTab /></AuthProvider>);
    fireEvent.change(await screen.findByLabelText('Damaged / lost (pcs)'), { target: { value: '18' } });
    expect(screen.getByRole('status')).toHaveTextContent('Within the normal 20 pcs: nothing is charged');
  });

  it('a manager decides a pending charge with a required note', async () => {
    as('Production Manager');
    render(<AuthProvider><BlowDailyLogTab /></AuthProvider>);
    expect(await screen.findByText(/1 charge waiting for a decision/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Decide…' }));
    const panel = screen.getByRole('dialog', { name: 'Decide charge' });
    expect(panel).toHaveTextContent('chargeable 380 pcs = $19.00');
    fireEvent.click(screen.getByRole('button', { name: /Approve charge/ }));
    expect(await screen.findByText('Write a note of at least 3 characters.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note (required)'), { target: { value: 'rejects bin counted' } });
    client.post.mockResolvedValue({ data: { data: {} } });
    fireEvent.click(screen.getByRole('button', { name: /Approve charge/ }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/production/blow/logs/7/decision', { decision: 'approve', note: 'rejects bin counted' }));
  });

  it('read-only roles see the logs but no form or actions', async () => {
    as('Technician');
    render(<AuthProvider><BlowDailyLogTab /></AuthProvider>);
    expect(await screen.findByText('Cali Blower (BLW-01)')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Blow moulding daily log' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decide…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });
});

describe('Salary deductions', () => {
  it('lists the approved amount to deduct per worker', async () => {
    as('Production Manager');
    render(<AuthProvider><BlowDeductionsTab /></AuthProvider>);
    expect(await screen.findByText('Cali Blower (BLW-01)')).toBeInTheDocument();
    expect(screen.getByText(/To deduct from salaries:/)).toHaveTextContent('$19.00');
  });
});

describe('test-data filter', () => {
  it('recognises worker codes created by the automated tests', async () => {
    const { isTestWorker } = await import('../pages/production/BlowMouldingTab');
    expect(isTestWorker('TST-W1-123')).toBe(true);
    expect(isTestWorker('PWUI-BLW-1')).toBe(true);
    expect(isTestWorker('BLW-01')).toBe(false);
  });
});

describe('Blow moulding: a whole day for several workers at once', () => {
  const TWO = [...WORKERS, { id: 3, code: 'BLW-02', full_name: 'Axmed Blower', station: 'blow', is_active: true }];
  const openMany = async () => {
    as('Production Manager');
    const base = client.get.getMockImplementation();
    client.get.mockImplementation((url) => (url === '/production/blow/workers' ? Promise.resolve({ data: { data: TWO } }) : base(url)));
    render(<AuthProvider><BlowDailyLogTab /></AuthProvider>);
    await screen.findByLabelText('Worker');
    fireEvent.change(screen.getByLabelText('Preform used'), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('Empty bottle produced'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Preforms taken from'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Empty bottles kept in'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Several workers at once' }));
    await screen.findByRole('table', { name: 'Workers of the day' });
  };

  it('lists every blow worker, and saves only the rows that were filled, in one request', async () => {
    client.post.mockResolvedValue({ data: { data: [{ id: 1 }, { id: 2 }] } });
    await openMany();
    expect(screen.queryByLabelText('Good bottles of Filler Person')).not.toBeInTheDocument(); // not a blow worker
    fireEvent.change(screen.getByLabelText('Good bottles of Cali Blower'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Damaged bottles of Cali Blower'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Reason for Cali Blower'), { target: { value: 'mould hot' } });
    fireEvent.change(screen.getByLabelText('Good bottles of Axmed Blower'), { target: { value: '800' } });
    fireEvent.click(screen.getByRole('button', { name: /Save 2 logs/ }));
    await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1));
    const [url, body] = client.post.mock.calls[0];
    expect(url).toBe('/production/blow/logs/bulk');
    expect(body.rows).toEqual([
      { worker_id: 1, good_qty: 1000, damaged_qty: 50, damage_reason: 'mould hot' },
      { worker_id: 3, good_qty: 800, damaged_qty: 0, damage_reason: undefined }
    ]);
    expect(body.preform_product_id).toBe(11); expect(body.bottle_warehouse_id).toBe(3);
  });

  it('asks for the reason of a damaged row, naming the worker, before sending anything', async () => {
    await openMany();
    fireEvent.change(screen.getByLabelText('Good bottles of Cali Blower'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Damaged bottles of Cali Blower'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /Save 1 log/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cali Blower: give the reason');
    expect(client.post).not.toHaveBeenCalled();
  });

  it('shows the charge of each worker live', async () => {
    await openMany();
    fireEvent.change(screen.getByLabelText('Damaged bottles of Cali Blower'), { target: { value: '400' } });
    expect(screen.getByRole('table', { name: 'Workers of the day' })).toHaveTextContent('$19.00');
  });
});

describe('Empty bottles list', () => {
  it('lists each size with its stock, store, cost, source preform and the recipes that use it', async () => {
    as('Production Manager');
    render(<AuthProvider><BlowBottlesTab /></AuthProvider>);
    expect(await screen.findByText('Empty bottle 500ml')).toBeInTheDocument();
    expect(screen.getByText('Empty bottle 1.5L')).toBeInTheDocument();
    expect(screen.getByText(/Empty Bottle Store: 2,?400/)).toBeInTheDocument();
    expect(screen.getByText('PET Preform 12g')).toBeInTheDocument();
    expect(screen.getByText('Bottled Water 500ml')).toBeInTheDocument();
    expect(screen.getByText('$0.0600')).toBeInTheDocument();
    expect(screen.getByText('not used yet')).toBeInTheDocument();
  });
});
