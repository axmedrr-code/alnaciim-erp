// Opening balances E2E: an Excel list (Customer Number = phone, Customer Name, Balance) of ONE salesperson is imported: the customers are registered (HNO by the system) and each
// balance becomes one opening-balance invoice (invoice number, accounting entry), that is a debt but not a sale. A payment against it gets its own transaction number.
const XLSX = require('xlsx');
const { start } = require('./harness');

(async () => {
  const { api, upload, q, U, rep, finish } = await start('cbl', [['sales', 'Sales Manager'], ['r1', 'Sales Rep'], ['r2', 'Sales Rep'], ['cash', 'Cashier'], ['fin', 'Finance Officer']]);
  const stamp = Date.now();
  const nm = (s) => `TST CBL ${s} ${stamp}`;
  const book = (rows, head = ['Customer Number', 'Customer Name', 'Balance']) => ({ name: 'list.xlsx', buffer: XLSX.write((() => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...rows]), 'List'); return wb; })(), { type: 'buffer', bookType: 'xlsx' }) });
  const imp = (who, repId, rows, head) => upload(who, '/imports/customer-balances/import', repId ? { sales_rep_id: repId } : {}, book(rows, head));
  const cust = async (name, repId) => (await q('select * from customers where name = $1 and sales_rep_id = $2', [name, repId]))[0];
  const opening = async (cid) => (await q('select * from sales_orders where customer_id = $1 and is_opening', [cid]));
  await api('admin', 'PUT', `/users/${U.r1.id}`, { is_active: true }); await api('admin', 'PUT', `/users/${U.r2.id}`, { is_active: true });
  const rows1 = [['0611111' + String(stamp).slice(-3), nm('A'), 100], ['Lama qorin', nm('B'), '50.5'], ['0622222', nm('C'), -20], ['0633333', nm('a'), 10], ['0644444', nm('E'), 'abc'], ['7545552 / 7796826', nm('F'), 1812]];

  // ---------- who may, and what is needed
  let r = await imp('cash', U.r1.id, rows1); rep('A Cashier cannot import balances (403)', r.s === 403, `[${r.s}]`);
  r = await imp('sales', null, rows1); rep('The salesperson is required (400)', r.s === 400, `[${r.s}]`);
  r = await imp('sales', U.cash.id, rows1); rep('Only a Sales Rep can be the salesperson (400)', r.s === 400, `[${r.s}]`);
  r = await imp('sales', U.r1.id, [['1', 'x', 5]], ['Foo', 'Bar', 'Baz']); rep('A file without the Name and Balance columns is refused (400)', r.s === 400, `[${r.s}] ${r.e}`);

  // ---------- the first list
  r = await imp('sales', U.r1.id, rows1);
  rep('The list is imported: 4 customers, 3 opening invoices of 1962.50 (A 100, B 50.5, F 1812), the negative one saved without an invoice', r.s === 201 && r.d.customers_new === 4 && r.d.invoices === 3 && r.d.invoice_total === 1962.5 && r.d.credits === 1, `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  rep('...the rows with a problem are reported: negative balance, the same name twice, the balance not a number', r.d.errors.length === 3 && r.d.errors.some((e) => /negative/.test(e.reason)) && r.d.errors.some((e) => /twice in the file/.test(e.reason)) && r.d.errors.some((e) => /not a number/.test(e.reason)), JSON.stringify(r.d.errors));
  const A = await cust(nm('A'), U.r1.id), B = await cust(nm('B'), U.r1.id), F = await cust(nm('F'), U.r1.id);
  rep('The customer has no HNO (Ice / Bottled Water customers have none), a code, and is his customer, retail', A && A.hno === null && /^CUST-/.test(A.code) && A.sales_rep_id === U.r1.id && A.type === 'retail' && A.phone.startsWith('0611111'), JSON.stringify(A));
  rep('"Lama qorin" is no phone; two numbers in one cell are kept as they are', B.phone === null && F.phone === '7545552 / 7796826');
  const oa = await opening(A.id);
  rep('The balance is one opening invoice: its own invoice number, WAITING (pending, unpaid), 100, no items', oa.length === 1 && /^HNO-INV-/.test(oa[0].invoice_hno) && oa[0].status === 'pending' && oa[0].opening_confirmed_at === null && oa[0].payment_status === 'unpaid' && Number(oa[0].total_amount) === 100 && Number((await q('select count(*) n from sales_order_items where sales_order_id = $1', [oa[0].id]))[0].n) === 0);
  const jeOf = async (orderId) => q(`select je.id from journal_entries je where je.reference_type = 'sales_order' and je.reference_id = $1`, [orderId]);
  rep('Finance is not touched: no accounting entry at all', (await jeOf(oa[0].id)).length === 0);
  r = await api('sales', 'GET', `/customers/${A.id}/statement`); rep('Not confirmed yet: the statement shows no debt', r.s === 200 && r.d.closing_balance === 0 && r.d.statement.length === 0, `[${r.s}] ${JSON.stringify(r.d && r.d.closing_balance)}`);
  r = await api('sales', 'GET', '/reports/debtors'); rep('...and the Debtors report does not list the customer', r.s === 200 && !JSON.stringify(r.d).includes(nm('A')), `[${r.s}]`);
  r = await api('cash', 'POST', '/billing/payments', { customer_id: A.id, amount: 10, method: 'cash', department: 'bottled_water' }); rep('...and the Cashier cannot collect it yet (400)', r.s === 400, `[${r.s}] ${r.e}`);
  r = await api('sales', 'GET', '/imports/customer-balances/pending'); const mine = (r.d || []).find((x) => x.sales_rep_id === U.r1.id);
  rep('The Sales Manager sees what waits for his confirmation: 3 invoices of 1962.50 for the first salesperson', r.s === 200 && mine && mine.invoices === 3 && mine.total === 1962.5, `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('cash', 'POST', '/imports/customer-balances/confirm', { sales_rep_id: U.r1.id }); rep('A Cashier cannot confirm (403)', r.s === 403, `[${r.s}]`);
  r = await api('sales', 'POST', '/imports/customer-balances/confirm', {}); rep('The salesperson is required to confirm (400)', r.s === 400, `[${r.s}]`);
  r = await api('sales', 'POST', '/imports/customer-balances/confirm', { sales_rep_id: U.r1.id }); rep('The Sales Manager confirms the 3 invoices (1962.50)', r.s === 200 && r.d.invoices === 3 && r.d.total === 1962.5, `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  const oc = (await opening(A.id))[0]; rep('...they are delivered, with who confirmed and when', oc.status === 'delivered' && oc.opening_confirmed_at !== null && oc.opening_confirmed_by === U.sales.id);
  r = await api('sales', 'POST', '/imports/customer-balances/confirm', { sales_rep_id: U.r1.id }); rep('Confirming again does nothing (0)', r.s === 200 && r.d.invoices === 0);
  rep('Confirming did not touch Finance either', (await jeOf(oa[0].id)).length === 0);
  r = await api('sales', 'GET', `/customers/${A.id}/statement`); rep('Now the statement of the customer shows the debt 100', r.s === 200 && r.d.closing_balance === 100 && r.d.statement.length === 1, `[${r.s}] ${JSON.stringify(r.d && r.d.closing_balance)}`);
  r = await api('sales', 'GET', '/reports/debtors'); rep('...and the Debtors report lists the customer', r.s === 200 && JSON.stringify(r.d).includes(nm('A')), `[${r.s}]`);
  r = await api('sales', 'GET', '/reports/sales-by-customer'); rep('...but the sales report does not count it as a sale', r.s === 200 && !JSON.stringify(r.d).includes(nm('A')), `[${r.s}]`);
  r = await api('cash', 'GET', `/billing/customers/search?q=${encodeURIComponent(nm('A'))}`); const found = r.s === 200 && (r.d || []).find((c) => c.id === A.id);
  rep('The Cashier finds the customer with a balance of 100 (Bottled Water)', found && Number(found.outstanding_balance) === 100 && found.department_balances.some((d) => d.key === 'bottled_water' && d.balance === 100), `[${r.s}] ${JSON.stringify(found)}`);

  // ---------- again: nothing is doubled
  r = await imp('sales', U.r1.id, rows1.slice(0, 2));
  rep('The same list again: the customers are found (no new ones), no second opening invoice, reported', r.s === 201 && r.d.customers_new === 0 && r.d.customers_found === 2 && r.d.invoices === 0 && r.d.errors.length === 2 && /already has an opening balance/.test(r.d.errors[0].reason), `[${r.s}] ${JSON.stringify(r.d)}`);
  rep('...still one invoice of 100', (await opening(A.id)).length === 1);

  // ---------- the other place of the company: the second salesperson, the same name and phone
  r = await imp('sales', U.r2.id, [['0611111' + String(stamp).slice(-3), nm('A'), 30]]);
  const A2 = await cust(nm('A'), U.r2.id);
  rep('The same name for the second salesperson is another customer (other place) with its own code and invoice', r.s === 201 && r.d.customers_new === 1 && A2 && A2.id !== A.id && A2.code !== A.code && (await opening(A2.id)).length === 1, `[${r.s}] ${JSON.stringify(r.d)}`);

  // ---------- one workbook with a sheet per salesperson: each gets the sheet that has his name
  const two = () => { const wb = XLSX.utils.book_new(); const H = ['Customer Number', 'Customer Name', 'Balance'];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, ['0655', nm('S1'), 11]]), 'cbl r1'); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, ['0656', nm('S2'), 22]]), 'cbl r2');
    return { name: 'two.xlsx', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) }; };
  r = await upload('sales', '/imports/customer-balances/import', { sales_rep_id: U.r2.id }, two());
  rep('The sheet of the salesperson is read (the second sheet for the second salesperson)', r.s === 201 && r.d.total === 1 && !!(await cust(nm('S2'), U.r2.id)) && !(await cust(nm('S1'), U.r2.id)), `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await upload('sales', '/imports/customer-balances/import', { sales_rep_id: U.r1.id }, two());
  rep('...and the first for the first', r.s === 201 && !!(await cust(nm('S1'), U.r1.id)) && !(await cust(nm('S2'), U.r1.id)), `[${r.s}] ${JSON.stringify(r.d)}`);

  // ---------- the Cashier collects: a payment (receipt) number, and still no accounting entry
  r = await api('cash', 'POST', '/billing/payments', { customer_id: A.id, amount: 40, method: 'cash', department: 'bottled_water', reference_number: 'BK-0412', payment_date: '2026-11-20' });
  rep('The Cashier collects 40 in cash: a payment number of its own', r.s === 201 && r.d.applied === 40 && r.d.payments.length === 1 && /^HNO-TXN-/.test(r.d.payments[0].transaction_hno || ''), `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  const pay = r.d.payments[0];
  rep('...with the receipt book number and the date written on the customer\'s receipt', pay.reference_number === 'BK-0412' && String(pay.payment_date).slice(0, 10) === '2026-11-20', JSON.stringify([pay.reference_number, pay.payment_date]));
  r = await api('fin', 'GET', `/billing/customers/${A.id}/profile`); rep('...and the customer\'s payment history shows the book number', r.s === 200 && (r.d.payment_history || []).some((p) => p.reference_number === 'BK-0412' && /^HNO-TXN-/.test(p.receipt_number)), `[${r.s}]`);
  rep('...it is applied to the opening invoice, which is partly paid', Number(pay.amount) === 40 && pay.sales_order_id === oa[0].id && (await opening(A.id))[0].payment_status === 'partial');
  rep('...and the payment has no accounting entry (Finance posts the opening balances itself)', Number((await q(`select count(*) n from journal_entries where reference_type = 'payment' and reference_id = $1`, [pay.id]))[0].n) === 0);
  r = await api('sales', 'GET', `/customers/${A.id}/statement`); rep('The debt is 60', r.s === 200 && r.d.closing_balance === 60, JSON.stringify(r.d && r.d.closing_balance));
  r = await api('cash', 'POST', '/billing/payments', { customer_id: A.id, amount: 500, method: 'cash', department: 'bottled_water' }); rep('Collecting more than is owed applies only 60 (the rest is not applied)', r.s === 201 && r.d.applied === 60 && r.d.unapplied === 440, `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await api('sales', 'GET', `/customers/${A.id}/statement`); rep('...and the debt is 0', r.s === 200 && r.d.closing_balance === 0, JSON.stringify(r.d && r.d.closing_balance));
  const second = await opening(A2.id); r = await api('fin', 'POST', `/sales/orders/${second[0].id}/payments`, { amount: 10, method: 'cash' });
  rep('The second salesperson\'s invoice (not confirmed) cannot be paid (409)', r.s === 409, `[${r.s}] ${r.e}`);
  const aud = (await q(`select new_value::text t from audit_logs where entity_type = 'bulk_import' order by id desc limit 1`))[0];
  rep('The imports are audited', aud && aud.t.includes('customer_balances'), aud && aud.t);

  // leave nothing waiting behind: other suites (and the next run) must not see this run's unconfirmed opening invoices
  await q(`update sales_orders set status = 'cancelled' where is_opening and status = 'pending' and customer_id in (select id from customers where name like 'TST CBL %')`);
  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
