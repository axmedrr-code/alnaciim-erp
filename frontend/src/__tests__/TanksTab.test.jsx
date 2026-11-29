import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import TanksTab from '../pages/sales/TanksTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const CUSTOMER = { id: 7, name: 'Berbera Construction', type: 'tanker', hno: '77', phone: '063111' };
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.post.mockResolvedValue({ data: { data: {} } });
  client.get.mockImplementation((url) => Promise.resolve({ data: { data: String(url).startsWith('/customers') ? [CUSTOMER] : [] } }));
  localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role: 'Sales Manager' }));
});
const urls = () => client.get.mock.calls.map((c) => c[0]);

// ~14,000 customers: the tank screen must never load them all into a drop-down. It searches as the person types.
describe('Customer Tanks: customer search', () => {
  it('does not load any customers until the person types, and then asks for at most 20', async () => {
    render(<AuthProvider><TanksTab /></AuthProvider>);
    await screen.findByRole('button', { name: '+ New Tank' });
    expect(urls().some((u) => u.startsWith('/customers'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Filter by customer'), { target: { value: 'ber' } });
    expect(await screen.findByText(/Berbera Construction — 77/)).toBeInTheDocument();
    const search = urls().find((u) => u.startsWith('/customers'));
    expect(search).toBe('/customers?lookup=1&limit=20&search=ber&business_line=bulk_water&status=active');
  });

  it('one letter does not search', async () => {
    render(<AuthProvider><TanksTab /></AuthProvider>);
    fireEvent.change(screen.getByLabelText('Filter by customer'), { target: { value: 'b' } });
    await new Promise((r) => setTimeout(r, 400));
    expect(urls().some((u) => u.startsWith('/customers'))).toBe(false);
  });

  it('picking a customer filters the tanks and the new-tank form saves that customer', async () => {
    render(<AuthProvider><TanksTab /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '+ New Tank' }));
    fireEvent.change(screen.getByLabelText('Tank customer'), { target: { value: 'berb' } });
    fireEvent.click(await screen.findByText(/Berbera Construction — 77/));
    fireEvent.change(screen.getByLabelText(/Tank Code/), { target: { value: 'T-1' } });
    fireEvent.change(screen.getByLabelText(/Capacity/), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Tank/ }));
    await vi.waitFor(() => expect(client.post).toHaveBeenCalled());
    expect(client.post.mock.calls[0][0]).toBe('/tanks');
    expect(client.post.mock.calls[0][1].customer_id).toBe(7);
  });
});
