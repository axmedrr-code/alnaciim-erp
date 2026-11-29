import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import OrdersTab from '../pages/sales/OrdersTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const CUSTOMER = { id: 7, name: 'Berbera Construction', type: 'tanker', hno: '77', phone: '063111' };
const ORDER = { id: 5, order_number: 'SO-5', invoice_hno: 'INV-5', customer_id: 7, customer_name: 'Berbera Construction', customer_phone: '+252 63 111', order_date: '2026-11-28', sale_type: 'credit', total_amount: 10, status: 'pending', payment_status: 'unpaid', delivery_fee: 0 };

beforeEach(() => {
  client.get.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u.startsWith('/customers')) return Promise.resolve({ data: { data: [CUSTOMER] } });
    if (u === '/sales/orders') return Promise.resolve({ data: { data: [ORDER] } });
    return Promise.resolve({ data: { data: [] } });
  });
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Sales Manager' }));
});
const urls = () => client.get.mock.calls.map((c) => c[0]);

// ~14,000 customers: the order screen must not load them all. The new-order form searches as the person types, and the
// WhatsApp share takes the phone from the order row itself.
describe('Orders tab: customer search', () => {
  it('loads no customer list with the page', async () => {
    render(<AuthProvider><OrdersTab /></AuthProvider>);
    expect(await screen.findByText('SO-5')).toBeInTheDocument();
    expect(urls().some((u) => u.startsWith('/customers'))).toBe(false);
  });

  it('the WhatsApp share uses the phone that came with the order', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<AuthProvider><OrdersTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'WhatsApp' }));
    expect(open.mock.calls[0][0]).toContain('https://wa.me/25263111?');
    open.mockRestore();
  });

  it('the new-order form finds a customer by typing, and a tanker customer gets the delivery-fee field', async () => {
    render(<AuthProvider><OrdersTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /New Order/ }));
    expect(screen.queryByText(/Tanker Delivery Fee/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Order customer'), { target: { value: 'berb' } });
    fireEvent.click(await screen.findByText(/Berbera Construction — 77/));
    expect(client.get).toHaveBeenCalledWith('/customers?lookup=1&limit=20&search=berb&business_line=bulk_water&status=active');
    expect(await screen.findByText(/Tanker Delivery Fee/)).toBeInTheDocument();
  });
});
