import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import CustomersTab from '../pages/sales/CustomersTab';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const CUSTOMERS = [
  { id: 1, hno: '10', code: 'C1', name: 'Grand Hotel Baraf', type: 'retail', status: 'active', credit_limit: 0, business_line: 'ice' },
  { id: 2, hno: '11', code: 'C2', name: 'Hodan Shop', type: 'retail', status: 'active', credit_limit: 0, business_line: null }
];
beforeEach(() => {
  client.get.mockReset(); client.put.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => Promise.resolve({ data: { data: String(url).startsWith('/customers') ? CUSTOMERS : [], total: String(url).startsWith('/customers') ? 60 : undefined } }));
  client.put.mockResolvedValue({ data: { data: {} } });
  client.post.mockResolvedValue({ data: { data: {} } });
});
const renderAs = (role) => { localStorage.setItem('user', JSON.stringify({ id: 1, fullName: 'T', role })); return render(<AuthProvider><CustomersTab /></AuthProvider>); };

describe('Customers tab: business line', () => {
  it('a Sales Manager sees each customer\'s business line and can change it', async () => {
    renderAs('Sales Manager');
    const ice = await screen.findByLabelText('Business line of Grand Hotel Baraf');
    expect(ice).toHaveValue('ice');
    expect([...ice.options].map((o) => o.value)).toEqual(['', 'bulk_water', 'ice', 'bottled_water', 'both']); // Bulk Water (tank / drum) is a business line too
    const shop = screen.getByLabelText('Business line of Hodan Shop');
    expect(shop).toHaveValue(''); // not classified yet
    fireEvent.change(shop, { target: { value: 'bottled_water' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/customers/2', { business_line: 'bottled_water' }));
    fireEvent.change(ice, { target: { value: '' } });
    await waitFor(() => expect(client.put).toHaveBeenCalledWith('/customers/1', { business_line: null })); // cleared
  });

  it('a new customer can be saved with a business line', async () => {
    renderAs('Sales Manager');
    fireEvent.click(await screen.findByRole('button', { name: '+ New Customer' }));
    const form = document.querySelector('form.stacked-form');
    fireEvent.change(form.querySelector('label:nth-of-type(1) input'), { target: { value: 'NC1' } });
    fireEvent.change(form.querySelector('label:nth-of-type(2) input'), { target: { value: 'New Ice Shop' } });
    const line = screen.getByText('Business line', { selector: 'label' }).querySelector('select');
    fireEvent.change(line, { target: { value: 'ice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.post).toHaveBeenCalled());
    expect(client.post.mock.calls[0][1]).toMatchObject({ name: 'New Ice Shop', business_line: 'ice' });
  });

  it('other roles only see the business line, they cannot change it', async () => {
    renderAs('Finance Officer');
    await screen.findByText('Grand Hotel Baraf');
    expect(screen.queryByLabelText('Business line of Grand Hotel Baraf')).not.toBeInTheDocument();
    expect(screen.getAllByText('Ice').length).toBeGreaterThan(0);
  });

  it('the list is paged and searched on the server, not loaded whole', async () => {
    renderAs('Sales Manager');
    await screen.findByLabelText('Business line of Grand Hotel Baraf');
    expect(client.get).toHaveBeenCalledWith('/customers?limit=25&offset=0');
    expect(screen.getByText(/Showing 1–25 of 60/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/customers?limit=25&offset=25'));
    expect(await screen.findByText(/Showing 26–50 of 60/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Showing 51–60 of 60/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: '1412' } });
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/customers?limit=25&offset=0&search=1412')); // a search starts again from the first page
  });
});
