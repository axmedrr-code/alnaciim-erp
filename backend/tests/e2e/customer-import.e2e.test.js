// Customer import E2E: an Excel list of customers is imported for ONE salesperson (his customers). A company with two places has one HNO for each place, so the two
// places can be in the lists of two salespersons; an HNO that already belongs to another salesperson is never taken over.
const XLSX = require('xlsx');
const { start } = require('./harness');

(async () => {
  const { api, upload, q, U, rep, finish } = await start('cim', [['sales', 'Sales Manager'], ['r1', 'Sales Rep'], ['r2', 'Sales Rep'], ['cash', 'Cashier']]);
  const stamp = Date.now();
  const H = (n) => String(7000000 + (stamp % 900000) * 10 + n); // HNOs of this run
  const phone = `06${String(stamp).slice(-8)}`;
  const book = (rows) => ({ name: 'customers.xlsx', buffer: XLSX.write(XLSX.utils.book_new_with(rows), { type: 'buffer', bookType: 'xlsx' }) });
  XLSX.utils.book_new_with = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['HNO', 'Name', 'Customer Phone', 'Guarantor Name', 'Tel', 'Status'], ...rows]), 'Customers'); return wb; };
  const owner = async (hno) => (await q('select c.sales_rep_id, c.name, c.phone, c.business_line from customers c where c.hno = $1', [hno]))[0];
  const imp = (who, repId, rows) => upload(who, '/imports/customers/import', repId ? { sales_rep_id: repId } : {}, book(rows));
  await api('admin', 'PUT', `/users/${U.r1.id}`, { is_active: true }); await api('admin', 'PUT', `/users/${U.r2.id}`, { is_active: true });

  // ---------- who may import, and for whom
  let r = await imp('cash', U.r1.id, [[H(1), `TST CIM Hargeysa ${stamp}`, phone, '', '', 'Active']]); rep('A Cashier cannot import customers (403)', r.s === 403, `[${r.s}]`);
  r = await imp('sales', U.cash.id, [[H(1), `TST CIM Hargeysa ${stamp}`, phone, '', '', 'Active']]); rep('The customers can only be given to a Sales Rep (400)', r.s === 400 && /Sales Rep/.test(r.e || ''), `[${r.s}] ${r.e}`);
  r = await imp('sales', 99999999, [[H(1), 'x', '', '', '', 'Active']]); rep('An unknown salesperson is refused (400)', r.s === 400, `[${r.s}]`);
  await api('admin', 'PUT', `/users/${U.r2.id}`, { is_active: false });
  r = await imp('sales', U.r2.id, [[H(1), 'x', '', '', '', 'Active']]); rep('An inactive Sales Rep is refused (400)', r.s === 400, `[${r.s}]`);
  await api('admin', 'PUT', `/users/${U.r2.id}`, { is_active: true });
  rep('...and nothing was imported by the refusals', !(await owner(H(1))));

  // ---------- list of the first salesperson
  r = await imp('sales', U.r1.id, [[H(1), `TST CIM Company ${stamp} - Hargeysa`, phone, 'Guarantor', '0611', 'Active'], [H(2), `TST CIM Other ${stamp}`, '', '', '', 'Active']]);
  rep('The first list is imported for the first salesperson: 2 new', r.s === 201 && r.d.imported === 2 && r.d.skipped === 0 && r.d.sales_rep === 'E2E cim r1', `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  let c = await owner(H(1)); rep('...each customer belongs to him (and is offered in both retail departments: business line not set)', c.sales_rep_id === U.r1.id && c.business_line === null);

  // ---------- list of the second salesperson: the same company at its other place, and an HNO that is already taken
  r = await imp('sales', U.r2.id, [[H(3), `TST CIM Company ${stamp} - Burco`, phone, '', '', 'Active'], [H(1), `TST CIM Company ${stamp} - Hargeysa again`, phone, '', '', 'Active']]);
  rep('The other place of the company (its own HNO, the same phone) is imported for the second salesperson', r.s === 201 && r.d.imported === 1, `[${r.s}] ${r.e} ${JSON.stringify(r.d)}`);
  rep('An HNO that already belongs to the first salesperson is NOT taken over: reported with the reason', r.d.skipped === 1 && r.d.belongs_to_other_salesperson === 1 && /another salesperson/.test(r.d.errors[0].reason) && r.d.errors[0].reason.includes('E2E cim r1'), JSON.stringify(r.d.errors));
  c = await owner(H(1)); rep('...it still belongs to the first, with its name unchanged', c.sales_rep_id === U.r1.id && c.name === `TST CIM Company ${stamp} - Hargeysa`);
  const c3 = await owner(H(3)); rep('The two places are two customers with the same phone, one for each salesperson', c3.sales_rep_id === U.r2.id && c3.phone === phone && c.phone === phone);

  // ---------- re-import of a list: update in place
  r = await imp('sales', U.r1.id, [[H(1), `TST CIM Company ${stamp} - Hargeysa (new name)`, phone, '', '', 'Active'], [H(2), `TST CIM Other ${stamp}`, '', '', '', 'Active']]);
  rep('Importing the list again updates the customers (2 updated, none new)', r.s === 201 && r.d.updated === 2 && r.d.imported === 0 && r.d.skipped === 0, `[${r.s}] ${JSON.stringify(r.d)}`);
  rep('...the name was changed and the owner is the same', (await owner(H(1))).name.endsWith('(new name)') && (await owner(H(1))).sales_rep_id === U.r1.id);

  // ---------- a customer nobody had is taken by the list; an import without a salesperson keeps the owner
  await q(`insert into customers (code, hno, name, type, status) values ($1,$2,$3,'retail','active')`, [`TST-CIM-${stamp}`.slice(0, 20), H(4), `TST CIM Nobody ${stamp}`]);
  r = await imp('sales', U.r2.id, [[H(4), `TST CIM Nobody ${stamp}`, '', '', '', 'Active']]); rep('A customer that belonged to nobody is taken by the list', r.s === 201 && r.d.updated === 1 && (await owner(H(4))).sales_rep_id === U.r2.id, `[${r.s}] ${JSON.stringify(r.d)}`);
  r = await imp('sales', null, [[H(1), `TST CIM Company ${stamp} - Hargeysa (renamed)`, phone, '', '', 'Active']]); rep('An import without a salesperson works as before and keeps the owner', r.s === 201 && r.d.updated === 1 && (await owner(H(1))).sales_rep_id === U.r1.id && (await owner(H(1))).name.endsWith('(renamed)'), `[${r.s}] ${JSON.stringify(r.d)}`);
  const aud = (await q(`select new_value::text t from audit_logs where entity_type = 'bulk_import' order by id desc limit 1`))[0];
  rep('The import is audited with the salesperson', aud && aud.t.includes('sales_rep'), aud && aud.t);

  await finish();
})().catch((e) => { console.log('ERR', String(e.stack || e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>')); process.exit(1); });
