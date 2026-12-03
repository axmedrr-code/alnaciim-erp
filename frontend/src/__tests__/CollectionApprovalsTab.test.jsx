import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import CollectionApprovalsTab from '../pages/sales/CollectionApprovalsTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const ROW = (id, extra = {}) => ({ id, receipt_number: `HNO-TXN-${id}`, amount: 25, method: 'cash', book_number: `B-${id}`, payment_date: '2026-12-02', approval_status: 'pending_manager', collector_name: 'Maxamud Qaylo', customer_name: 'Hodan Shop', ...extra });
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/billing/payment-approvals?stage=manager') return send([ROW(1), ROW(2, { amount: 40 })]);
    if (u === '/billing/payment-approvals?stage=cashier') return send([ROW(3, { approval_status: 'pending_cashier', method: 'mobile_money' })]);
    if (u === '/billing/payment-approvals?stage=done') return send([ROW(9, { approval_status: 'rejected', reject_reason: 'Not paid' })]);
    if (u === '/billing/payment-destinations') return send({ cash: true, bank_accounts: [{ id: 4, name: 'Sahal wallet', bank_name: 'Sahal' }] });
    return send([]);
  });
  client.post.mockResolvedValue({ data: { data: { confirmed: 1, approved: 1, rejected: 1, total: 25 } } });
});
const renderAs = (role) => { localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role })); return render(<AuthProvider><CollectionApprovalsTab /></AuthProvider>); };

describe('Truck collections: the Sales Manager confirms, the Cashier approves', () => {
  it('the Sales Manager sees the collections by collector, with the book number, and confirms the selected ones', async () => {
    renderAs('Sales Manager');
    const table = await screen.findByRole('table', { name: 'Collections of Maxamud Qaylo' });
    expect(table).toHaveTextContent('B-1');
    expect(screen.queryByLabelText('Where is the money')).not.toBeInTheDocument(); // not his step
    fireEvent.click(screen.getByLabelText('Select HNO-TXN-1'));
    fireEvent.click(screen.getByLabelText('Select HNO-TXN-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm selected' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/billing/payment-approvals/confirm', { ids: [1, 2] }));
    expect(await screen.findByRole('status')).toHaveTextContent('wait for the Cashier');
  });

  it('the Cashier chooses where the money is and approves', async () => {
    renderAs('Cashier');
    await screen.findByLabelText('Select HNO-TXN-3');
    expect(screen.queryByRole('button', { name: 'Confirm selected' })).not.toBeInTheDocument(); // not her step
    fireEvent.click(screen.getByLabelText('Select HNO-TXN-3'));
    fireEvent.change(screen.getByLabelText('Where is the money'), { target: { value: 'bank:4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/billing/payment-approvals/approve', { ids: [3], destination: 'bank', bank_account_id: 4 }));
  });

  it('cash in hand is the default place, and a rejection needs the reason', async () => {
    renderAs('Cashier');
    fireEvent.click(await screen.findByLabelText('Select HNO-TXN-3'));
    expect(screen.getByRole('button', { name: 'Reject selected' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for rejecting'), { target: { value: 'Money is not in the box' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject selected' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/billing/payment-approvals/reject', { ids: [3], reason: 'Money is not in the box' }));
  });

  it('the history shows the rejected ones with the reason', async () => {
    renderAs('Sales Manager');
    expect(await screen.findByText(/Rejected: Not paid/)).toBeInTheDocument();
  });
});
