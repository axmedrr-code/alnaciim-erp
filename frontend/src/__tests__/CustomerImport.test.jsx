import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import CustomerImport from '../pages/sales/CustomerImport';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const CREW = [{ id: 7, full_name: 'Dhubane', role_name: 'Sales Rep' }, { id: 8, full_name: 'Qaylo', role_name: 'Sales Rep' }, { id: 9, full_name: 'Deeqa Driver', role_name: 'Driver' }];
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => (String(url) === '/trucks/crew' ? send(CREW) : send([])));
  client.post.mockResolvedValue({ data: { data: { total: 3, imported: 2, updated: 1, skipped: 0, belongs_to_other_salesperson: 0, sales_rep: 'Dhubane', errors: [] } } });
});
const file = () => new File(['x'], 'dhubane.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const open = async () => { render(<CustomerImport onDone={vi.fn()} />); await screen.findByRole('option', { name: 'Dhubane' }); };

describe('Import customers from Excel, for one salesperson', () => {
  it('offers the Sales Reps only (not the drivers)', async () => {
    await open();
    expect([...screen.getByLabelText('Salesperson').querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Select…', 'Dhubane', 'Qaylo']);
  });

  it('needs the salesperson and the file', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the salesperson');
    fireEvent.change(screen.getByLabelText('Salesperson'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the Excel file');
    expect(client.post).not.toHaveBeenCalled();
  });

  it('sends the file with the salesperson and shows the result', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Salesperson'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Excel file'), { target: { files: [file()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(client.post).toHaveBeenCalled());
    const [url, form] = client.post.mock.calls[0];
    expect(url).toBe('/imports/customers/import');
    expect(form.get('sales_rep_id')).toBe('7');
    expect(form.get('file').name).toBe('dhubane.xlsx');
    expect(await screen.findByRole('status', { name: 'Import result' })).toHaveTextContent('3 row(s) for Dhubane: 2 new, 1 updated, 0 not imported');
  });

  it('lists the rows that were not imported, with the reason and what to do (an HNO of another salesperson)', async () => {
    client.post.mockResolvedValue({ data: { data: { total: 2, imported: 1, updated: 0, skipped: 1, belongs_to_other_salesperson: 1, sales_rep: 'Qaylo',
      errors: [{ row: 3, hno: '1234', name: 'Company X', reason: 'This HNO already belongs to another salesperson (Dhubane)', fix: 'A company with two places has one HNO for each place' }] } } });
    await open();
    fireEvent.change(screen.getByLabelText('Salesperson'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Excel file'), { target: { files: [file()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const result = await screen.findByRole('status', { name: 'Import result' });
    expect(result).toHaveTextContent('1 already belong to another salesperson');
    const table = within(result).getByRole('table', { name: 'Rows not imported' });
    expect(within(table).getByText('Company X')).toBeInTheDocument();
    expect(within(table).getByText(/belongs to another salesperson \(Dhubane\)/)).toBeInTheDocument();
  });

  it('shows the message of the server when the file is refused', async () => {
    client.post.mockRejectedValueOnce({ response: { data: { error: 'The file has no data rows' } } });
    await open();
    fireEvent.change(screen.getByLabelText('Salesperson'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Excel file'), { target: { files: [file()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file has no data rows');
  });

  it('the old list (phone, name, balance) goes to the balances import and its result shows the opening invoices', async () => {
    client.post.mockResolvedValue({ data: { data: { total: 3, customers_new: 2, customers_found: 1, invoices: 2, invoice_total: 150.5, credits: 1, sales_rep: 'Dhubane', errors_count: 1,
      errors: [{ row: 4, hno: null, name: 'Mid', reason: 'The balance is negative (-20): the customer was saved, but no opening invoice was made', fix: 'A customer credit is entered by hand' }] } } });
    await open();
    fireEvent.change(screen.getByLabelText('List type'), { target: { value: 'balances' } });
    expect(screen.getByText(/each balance becomes one opening-balance invoice/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Salesperson'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Excel file'), { target: { files: [file()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const result = await screen.findByRole('status', { name: 'Import result' });
    expect(client.post.mock.calls[0][0]).toBe('/imports/customer-balances/import');
    expect(client.post.mock.calls[0][1].get('sales_rep_id')).toBe('7');
    expect(result).toHaveTextContent('2 new customers');
    expect(result).toHaveTextContent('2 opening invoices waiting for confirmation (total 150.50)');
    expect(within(result).getByText(/balance is negative/)).toBeInTheDocument();
  });

  it('shows the imported balances that wait for confirmation and the Sales Manager confirms them (then they are debts the Cashier can collect)', async () => {
    client.get.mockImplementation((url) => {
      if (String(url) === '/trucks/crew') return send(CREW);
      if (String(url) === '/imports/customer-balances/pending') return send([{ sales_rep_id: 7, sales_rep: 'Dhubane', invoices: 818, total: 63929.52 }]);
      return send([]);
    });
    client.post.mockResolvedValue({ data: { data: { invoices: 818, total: 63929.52 } } });
    await open();
    const box = await screen.findByLabelText('Waiting for confirmation');
    expect(box).toHaveTextContent('Dhubane: 818 balances, $63929.52');
    expect(box).toHaveTextContent('the Cashier cannot collect them until you confirm');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Dhubane' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/imports/customer-balances/confirm', { sales_rep_id: 7 }));
    expect(await screen.findByRole('status', { name: 'Confirmed' })).toHaveTextContent('818 balances of Dhubane confirmed (63929.52). The Cashier can collect them now.');
  });
});
