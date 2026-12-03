import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import TruckSalesPage from '../pages/driver/TruckSalesPage';
import NotificationsBell from '../components/NotificationsBell';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const TODAY = new Date().toISOString().slice(0, 10);
const MINE = [
  { id: 1, customer_name: 'Hodan Shop', receipt_number: 'HNO-TXN-1', amount: 25, payment_date: TODAY, approval_status: 'rejected', reject_reason: 'khlad' },
  { id: 2, customer_name: 'Abshir', receipt_number: 'HNO-TXN-2', amount: 10, payment_date: TODAY, approval_status: 'approved' },
  { id: 3, customer_name: 'Old', receipt_number: 'HNO-TXN-3', amount: 5, payment_date: '2020-01-01', approval_status: 'rejected', reject_reason: 'old' },
  { id: 4, customer_name: 'Waiting', receipt_number: 'HNO-TXN-4', amount: 5, payment_date: TODAY, approval_status: 'pending_manager' }
];
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('user', JSON.stringify({ id: 7, fullName: 'Dhubane', role: 'Driver' }));
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/truck-sales/my-truck') return send({ truck: { id: 1, plate_number: 'TRK-12', driver_name: 'Dhubane' }, stock: [] });
    if (u === '/truck-sales/my-collections') return send(MINE);
    return send({});
  });
});
const page = () => render(<AuthProvider><MemoryRouter><NotificationsBell /><TruckSalesPage /></MemoryRouter></AuthProvider>);

describe('The crew is told what happened to the money they handed in', () => {
  it('shows a red banner for a rejected one with the reason and a green one for an approved one, not old or waiting ones', async () => {
    page();
    const rejected = await screen.findByRole('alert');
    expect(rejected).toHaveTextContent('1 rejected');
    expect(rejected).toHaveTextContent('Hodan Shop');
    expect(rejected).toHaveTextContent('khlad');
    expect(screen.getByRole('status')).toHaveTextContent('1 approved');
    expect(screen.queryByText(/Old/)).not.toBeInTheDocument();
  });

  it('the bell counts them and "I have seen it" clears the banner and the bell', async () => {
    page();
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Notifications')).toHaveTextContent('2');
    fireEvent.click(screen.getByRole('button', { name: 'I have seen it' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Notifications')).not.toHaveTextContent('2');
  });
});
