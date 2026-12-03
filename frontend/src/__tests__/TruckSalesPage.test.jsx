import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import TruckSalesPage from '../pages/driver/TruckSalesPage';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), interceptors: { request: { use() {} }, response: { use() {} } } } }));
import client from '../api/client';

const send = (data) => Promise.resolve({ data: { data } });
const TRUCK = { truck: { id: 1, plate_number: 'TRK-12', cargo_warehouse_id: 77, driver_name: 'Dahir', salesman_name: 'Sahra' }, stock: [{ product_id: 5, name: 'Bottled Water 1.5L', unit_price: 20, quantity: 22 }] };
const CUSTOMER = { id: 9, name: 'Hodan Shop', hno: '88', phone: '064' };
beforeEach(() => {
  client.get.mockReset(); client.post.mockReset();
  client.get.mockImplementation((url) => {
    const u = String(url);
    if (u === '/truck-sales/my-truck') return send(TRUCK);
    if (u.startsWith('/truck-sales/customers')) return send([CUSTOMER]);
    if (u === '/truck-sales/debtors') return send([{ id: 9, name: 'Hodan Shop', hno: '88', phone: '064', owed: 60 }]);
    if (u === '/truck-sales/my-collections') return send([{ id: 1, customer_name: 'Hodan Shop', receipt_number: 'HNO-TXN-1', book_number: 'B-7', amount: 25, approval_status: 'rejected', reject_reason: 'Money is not in the box' }, { id: 2, customer_name: 'Hodan Shop', receipt_number: 'HNO-TXN-2', amount: 10, approval_status: 'pending_manager' }]);
    if (u === '/truck-sales/today') return send({ invoices: 4, cash_sales: 300, credit_sales: 60, collected: 60, collected_cash: 25, to_hand_over: 325 });
    return send([]);
  });
  client.post.mockResolvedValue({ data: { data: { invoice_hno: 'HNO-INV-1', total_amount: 100, payments: [{ transaction_hno: 'HNO-TXN-1' }] } } });
});
const open = async () => { render(<TruckSalesPage />); await screen.findByText(/TRK-12/); };
const pickCustomer = async () => {
  fireEvent.change(screen.getByLabelText('Find a customer'), { target: { value: 'hodan' } });
  fireEvent.click(await screen.findByText(/Hodan Shop/));
};
const fillCartons = (qty) => {
  fireEvent.change(screen.getByLabelText('Product'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('Cartons'), { target: { value: qty } });
};

describe('Truck Sales page (Driver and Sales Rep)', () => {
  it('shows the truck, its crew and the cartons on it with the price', async () => {
    await open();
    expect(screen.getByText(/driver Dahir/)).toBeInTheDocument();
    expect(screen.getByText(/salesman Sahra/)).toBeInTheDocument();
    const stock = screen.getByLabelText('Cartons on the truck');
    expect(within(stock).getByText('Bottled Water 1.5L')).toBeInTheDocument();
    expect(within(stock).getByText(/22 · \$20\.00/)).toBeInTheDocument();
  });

  it('says so when no truck is assigned', async () => {
    client.get.mockImplementation(() => send({ truck: null, stock: [] }));
    render(<TruckSalesPage />);
    expect(await screen.findByText(/No truck is assigned to you/)).toBeInTheDocument();
  });

  it('sells for cash: the total follows the list price and the sale goes to the stock place of the truck', async () => {
    await open();
    await pickCustomer();
    fillCartons('5');
    expect(screen.getByLabelText('Total')).toHaveTextContent('$100.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/retail/sales', { customer_id: 9, department: 'bottled_water', warehouse_id: 77, payment_type: 'cash', cash_payment_method: 'cash', items: [{ product_id: 5, quantity: 5 }] }));
    expect(await screen.findByRole('status')).toHaveTextContent('Cash sale saved: HNO-INV-1');
  });

  it('sells on credit when Credit is chosen', async () => {
    await open();
    await pickCustomer();
    fillCartons('3');
    fireEvent.click(screen.getByLabelText('Credit'));
    fireEvent.click(screen.getByRole('button', { name: 'Save credit sale' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/retail/sales', expect.objectContaining({ payment_type: 'credit', items: [{ product_id: 5, quantity: 3 }] })));
  });

  it('registers a new customer on the spot and selects it', async () => {
    client.post.mockResolvedValueOnce({ data: { data: { id: 50, name: 'Walk-in', hno: 'HNO-C-9', phone: '07' } } });
    await open();
    fireEvent.click(screen.getByRole('button', { name: '+ New customer' }));
    fireEvent.change(screen.getByLabelText('New customer name'), { target: { value: 'Walk-in' } });
    fireEvent.change(screen.getByLabelText('New customer phone'), { target: { value: '07' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register customer' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/truck-sales/customers', { name: 'Walk-in', phone: '07' }));
    expect(await screen.findByText('Walk-in')).toBeInTheDocument();
    expect(screen.getByText(/HNO-C-9/)).toBeInTheDocument();
  });

  it('a line that was added by mistake can be removed, and the last line cannot', async () => {
    await open();
    await pickCustomer();
    expect(screen.queryByRole('button', { name: /Remove line/ })).toBeNull(); // one line: nothing to remove
    fillCartons('5');
    fireEvent.click(screen.getByRole('button', { name: '+ Add product' }));
    expect(screen.getAllByLabelText('Cartons')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove line 2' }));
    expect(screen.getAllByLabelText('Cartons')).toHaveLength(1);
    expect(screen.getByLabelText('Total')).toHaveTextContent('$100.00'); // the first line is untouched
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/retail/sales', expect.objectContaining({ items: [{ product_id: 5, quantity: 5 }] })));
  });

  it('removing the first of two lines keeps the second', async () => {
    await open();
    await pickCustomer();
    fillCartons('5');
    fireEvent.click(screen.getByRole('button', { name: '+ Add product' }));
    fireEvent.change(screen.getAllByLabelText('Cartons')[1], { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove line 1' }));
    expect(screen.getAllByLabelText('Cartons')).toHaveLength(1);
    expect(screen.getByLabelText('Cartons')).toHaveValue(2);
  });

  it('a discount on the whole sale: the total follows it, the limit is shown, and it is sent', async () => {
    client.get.mockImplementation((url) => { const u = String(url); if (u === '/truck-sales/my-truck') return send({ ...TRUCK, max_discount_pct: 10 }); return null; });
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/truck-sales/my-truck') return send({ ...TRUCK, max_discount_pct: 10 });
      if (u.startsWith('/truck-sales/customers')) return send([CUSTOMER]);
      return send([]);
    });
    await open();
    await pickCustomer();
    fillCartons('5'); // 5 x $20 = $100
    const field = screen.getByLabelText('Discount');
    expect(field).toHaveAttribute('placeholder', 'Up to $10.00 (10%)');
    fireEvent.change(field, { target: { value: '8' } });
    expect(screen.getByLabelText('Total')).toHaveTextContent('$92.00');
    expect(screen.getByText('List $100.00 − discount $8.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/retail/sales', expect.objectContaining({ discount: 8, items: [{ product_id: 5, quantity: 5 }] })));
  });

  it('a discount over the limit is refused on the screen and nothing is sent', async () => {
    await open();
    await pickCustomer();
    fillCartons('5');
    fireEvent.change(screen.getByLabelText('Discount'), { target: { value: '10.5' } });
    expect(screen.getByRole('alert')).toHaveTextContent('The discount can be at most $10.00 (10% of the sale).');
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    expect(await screen.findAllByText('The discount can be at most $10.00 (10% of the sale).')).not.toHaveLength(0);
    expect(client.post).not.toHaveBeenCalled();
  });

  it('without a discount the sale is sent as before (no discount field in the request)', async () => {
    await open();
    await pickCustomer();
    fillCartons('2');
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    await waitFor(() => expect(client.post).toHaveBeenCalled());
    expect(client.post.mock.calls[0][1]).not.toHaveProperty('discount');
  });

  it('shows the message of the server when the discount is refused', async () => {
    client.post.mockRejectedValueOnce({ response: { data: { error: 'A discount of more than 10% of the sale ($10.00) is not allowed from a truck' } } });
    await open();
    await pickCustomer();
    fillCartons('5');
    fireEvent.change(screen.getByLabelText('Discount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    expect(await screen.findByText(/more than 10% of the sale/)).toBeInTheDocument();
  });

  it('refuses to save a sale without a customer', async () => {
    await open();
    fillCartons('1');
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose or register the customer first');
    expect(client.post).not.toHaveBeenCalled();
  });

  it('collects what a customer owes in cash or mobile money, for bottled water', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Collect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Collect from Hodan Shop' }));
    expect(screen.getByLabelText('Amount from Hodan Shop')).toHaveValue(60);
    fireEvent.change(screen.getByLabelText('Amount from Hodan Shop'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'mobile_money' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/billing/payments', { customer_id: 9, amount: 25, method: 'mobile_money', department: 'bottled_water' }));
    expect(await screen.findByRole('status')).toHaveTextContent('receipt HNO-TXN-1');
  });

  it('sends the receipt book number and the date written on the customer\'s receipt', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Collect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Collect from Hodan Shop' }));
    fireEvent.change(screen.getByLabelText('Receipt book no.'), { target: { value: ' B-0412 ' } });
    fireEvent.change(screen.getByLabelText('Date on the receipt'), { target: { value: '2026-11-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/billing/payments', { customer_id: 9, amount: 60, method: 'cash', department: 'bottled_water', reference_number: 'B-0412', payment_date: '2026-11-20' }));
  });

  it('when the truck cannot be loaded it says why and offers Try again (not Loading for ever)', async () => {
    let fail = true;
    client.get.mockImplementation((url) => {
      if (String(url) === '/truck-sales/my-truck') return fail ? Promise.reject({ response: { data: { error: 'Server is waking up' } } }) : send(TRUCK);
      return send([]);
    });
    render(<TruckSalesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server is waking up');
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/TRK-12/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a customer without an HNO (Ice / Bottled Water) is shown with his CUST code', async () => {
    client.get.mockImplementation((url) => {
      const u = String(url);
      if (u === '/truck-sales/my-truck') return send(TRUCK);
      if (u === '/truck-sales/debtors') return send([{ id: 9, name: 'Hodan Shop', hno: null, code: 'CUST-0009', phone: '064', owed: 60 }]);
      return send([]);
    });
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Collect' }));
    expect(await screen.findByText(/CUST-0009/)).toBeInTheDocument();
  });

  it('Today shows what happened to the money collected: waiting, or rejected with the reason', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Today' }));
    const box = await screen.findByLabelText('My collections');
    expect(box).toHaveTextContent('Rejected: Money is not in the box');
    expect(box).toHaveTextContent('book B-7');
    expect(box).toHaveTextContent('Waiting for the Sales Manager');
  });

  it('Today shows the cash to hand over', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Today' }));
    expect(await screen.findByLabelText('Cash to hand over')).toHaveTextContent('$325.00');
    expect(screen.getByText(/4 invoice\(s\)/)).toBeInTheDocument();
  });

  it('shows the server message when a sale is refused', async () => {
    client.post.mockRejectedValueOnce({ response: { data: { error: 'Insufficient stock of Bottled Water in Truck TRK-12 (cartons): requested 500, available 22' } } });
    await open();
    await pickCustomer();
    fillCartons('500');
    fireEvent.click(screen.getByRole('button', { name: 'Save cash sale' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('requested 500, available 22');
  });
});
