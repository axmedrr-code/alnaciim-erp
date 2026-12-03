import { useEffect, useState } from 'react';
import { useApi } from '../../components/useApi';
import { useCollectionNews } from '../../components/useCollectionNews';
import client from '../../api/client';

const money = (v) => `$${Number(v || 0).toFixed(2)}`;
const errText = (e, fallback) => e.response?.data?.error || fallback;
const TABS = [['sell', 'Sell'], ['collect', 'Collect'], ['today', 'Today']];

// Truck Sales: the crew of a truck (the Driver and the Sales Rep) sell the cartons of bottled water on their truck, as Cash or Credit,
// register the customer on the spot, and collect what customers owe for cartons sold from this truck. Made for a phone.
// Shown when a screen could not be loaded: the reason and a button to try again (never "Loading…" for ever).
function LoadFailed({ error, onRetry }) {
  return (
    <div className="error-box" role="alert">
      <div>Could not load: {String(error)}</div>
      <button type="button" className="btn secondary" style={{ marginTop: 8 }} onClick={onRetry}>Try again</button>
    </div>
  );
}

export default function TruckSalesPage() {
  const [tab, setTab] = useState('sell');
  const [tick, setTick] = useState(0);
  const { rows: info, error, reload } = useApi('/truck-sales/my-truck', [tick]);
  const truck = info?.truck;
  const refresh = () => setTick((t) => t + 1);

  return (
    <div style={{ maxWidth: 520, margin: '0 auto' }}>
      <div className="page-header"><h1>Truck Sales</h1></div>
      {!info && error ? <LoadFailed error={error} onRetry={reload} /> : !info ? <p className="muted">Loading…</p> : !truck ? (
        <p className="muted">No truck is assigned to you. Ask the Route Supervisor to assign you to a truck.</p>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            Truck <strong>{truck.plate_number}</strong>{truck.driver_name ? ` · driver ${truck.driver_name}` : ''}{truck.salesman_name ? ` · salesman ${truck.salesman_name}` : ''}
          </p>
          <NewsBanner tick={tick} />
          <div className="tabs" role="tablist">
            {TABS.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}
          </div>
          {tab === 'sell' && <SellTab truck={truck} stock={info.stock} maxDiscountPct={info.max_discount_pct} onSold={refresh} />}
          {tab === 'collect' && <CollectTab tick={tick} onCollected={refresh} />}
          {tab === 'today' && <TodayTab tick={tick} />}
        </>
      )}
    </div>
  );
}

// What the Sales Manager and the Cashier decided about the crew's money, until the crew member says he has seen it.
function NewsBanner() {
  const { rejected, approved, markSeen } = useCollectionNews();
  if (!rejected.length && !approved.length) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      {rejected.length > 0 && (
        <div className="error-box" role="alert">
          <strong>{rejected.length} rejected: the customer owes it again</strong>
          {rejected.map((c) => <div key={c.id}>{c.customer_name} · {c.receipt_number} · {money(c.amount)} — {c.reject_reason || 'no reason given'}</div>)}
        </div>
      )}
      {approved.length > 0 && (
        <div className="success-box" role="status" style={{ marginTop: rejected.length ? 8 : 0 }}>
          <strong>{approved.length} approved</strong>
          {approved.map((c) => <div key={c.id}>{c.customer_name} · {c.receipt_number} · {money(c.amount)}</div>)}
        </div>
      )}
      <button type="button" className="btn secondary" style={{ marginTop: 8 }} onClick={markSeen}>I have seen it</button>
    </div>
  );
}

function SellTab({ truck, stock, onSold, maxDiscountPct = 10 }) {
  const [discount, setDiscount] = useState('');
  const [customer, setCustomer] = useState(null);
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [registering, setRegistering] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [lines, setLines] = useState([{ product_id: '', quantity: '' }]);
  const [paymentType, setPaymentType] = useState('cash');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDebounced(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const { rows: found, loading } = useApi(!customer && debounced.length >= 2 ? `/truck-sales/customers?q=${encodeURIComponent(debounced)}` : null, [debounced, customer]);

  const priceOf = (id) => Number(stock.find((s) => s.product_id === Number(id))?.unit_price || 0);
  const total = lines.reduce((n, l) => n + priceOf(l.product_id) * Number(l.quantity || 0), 0);
  // a discount on the whole sale, up to a share of it (the server checks it again)
  const discountGiven = Math.max(0, Number(discount) || 0);
  const discountMax = Math.round(total * maxDiscountPct) / 100;
  const discountOver = discountGiven > discountMax + 1e-9;
  const payable = Math.max(0, total - discountGiven);
  const update = (i, patch) => setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  async function register(e) {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      const { data } = await client.post('/truck-sales/customers', { name: newName, phone: newPhone });
      setCustomer(data.data); setRegistering(false); setNewName(''); setNewPhone('');
    } catch (err) { setError(errText(err, 'Could not register the customer')); } finally { setBusy(false); }
  }
  async function save(e) {
    e.preventDefault(); setError(null); setDone(null);
    if (!customer) { setError('Choose or register the customer first.'); return; }
    if (discountOver) { setError(`The discount can be at most ${money(discountMax)} (${maxDiscountPct}% of the sale).`); return; }
    setBusy(true);
    try {
      const { data } = await client.post('/retail/sales', {
        customer_id: customer.id, department: 'bottled_water', warehouse_id: truck.cargo_warehouse_id, payment_type: paymentType, cash_payment_method: 'cash',
        items: lines.map((l) => ({ product_id: Number(l.product_id), quantity: Number(l.quantity) })),
        ...(discountGiven > 0 ? { discount: discountGiven } : {})
      });
      setDone(`${paymentType === 'cash' ? 'Cash' : 'Credit'} sale saved: ${data.data.invoice_hno || data.data.order_number} · ${money(data.data.total_amount)} · ${customer.name}`);
      setCustomer(null); setText(''); setLines([{ product_id: '', quantity: '' }]); setDiscount(''); onSold();
    } catch (err) { setError(errText(err, 'Could not save the sale')); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={save}>
      <section className="card" aria-label="Cartons on the truck">
        <h3 style={{ marginTop: 0 }}>On the truck</h3>
        {!stock.length ? <p className="muted">No cartons on the truck. The Storekeeper must load it first.</p> : stock.map((s) => (
          <div key={s.product_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}><span>{s.name}</span><strong>{s.quantity} · {money(s.unit_price)}</strong></div>))}
      </section>
      {done && <div className="success-box" role="status">{done}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}

      <section className="card" aria-label="Customer">
        <h3 style={{ marginTop: 0 }}>Customer</h3>
        {customer ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span><strong>{customer.name}</strong><span className="muted"> · {customer.hno || customer.code}{customer.phone ? ` · ${customer.phone}` : ''}</span></span>
            <button type="button" className="secondary" onClick={() => setCustomer(null)}>Change</button>
          </div>
        ) : registering ? (
          <div>
            <input aria-label="New customer name" placeholder="Customer name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <input aria-label="New customer phone" placeholder="Phone (optional)" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} style={{ marginTop: 6 }} />
            <p className="muted" style={{ fontSize: 12 }}>A new customer buys for cash until the Sales Manager sets a credit limit.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" disabled={busy} onClick={register}>Register customer</button>
              <button type="button" className="secondary" onClick={() => setRegistering(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div>
            <input aria-label="Find a customer" placeholder="Search your customers by name, HNO or phone…" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" style={{ width: '100%', boxSizing: 'border-box' }} />
            {debounced.length >= 2 && (
              <div style={{ marginTop: 6 }}>
                {loading && !found ? <div className="muted">Searching…</div> : found?.length ? found.map((c) => (
                  <button type="button" key={c.id} className="btn secondary" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 4 }} onClick={() => setCustomer(c)}>
                    {c.name} <span className="muted">· {c.hno || c.code}{c.phone ? ` · ${c.phone}` : ''}</span>
                  </button>)) : <div className="muted">No customer of yours found. Try the name or the phone number, or register a new customer.</div>}
              </div>
            )}
            <button type="button" className="secondary" style={{ marginTop: 8 }} onClick={() => setRegistering(true)}>+ New customer</button>
          </div>
        )}
      </section>

      <section className="card" aria-label="Cartons to sell">
        <h3 style={{ marginTop: 0 }}>Cartons</h3>
        {lines.map((l, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, maxWidth: '100%' }}>
            <select aria-label="Product" required value={l.product_id} onChange={(e) => update(i, { product_id: e.target.value })} style={{ flex: 2, minWidth: 0 }}>
              <option value="">Product…</option>
              {stock.map((s) => <option key={s.product_id} value={s.product_id}>{s.name} ({s.quantity} left)</option>)}
            </select>
            <input aria-label="Cartons" required type="number" min="1" step="1" placeholder="Qty" value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} style={{ flex: 1, minWidth: 0 }} />
            {lines.length > 1 && (
              <button type="button" className="secondary" aria-label={`Remove line ${i + 1}`} title="Remove this line" style={{ flex: '0 0 auto' }} onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))}>×</button>
            )}
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setLines((p) => [...p, { product_id: '', quantity: '' }])}>+ Add product</button>
        <label style={{ display: 'block', marginTop: 12 }}>Discount ($)
          <input aria-label="Discount" type="number" min="0" step="0.01" inputMode="decimal" placeholder={`Up to ${money(discountMax)} (${maxDiscountPct}%)`} value={discount} onChange={(e) => setDiscount(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} />
        </label>
        {discountOver && <div className="error-box" role="alert" style={{ marginTop: 6 }}>The discount can be at most {money(discountMax)} ({maxDiscountPct}% of the sale).</div>}
        {discountGiven > 0 && !discountOver && <div className="muted" style={{ marginTop: 6 }}>List {money(total)} − discount {money(discountGiven)}</div>}
        <div style={{ margin: '12px 0 8px', fontSize: 22, fontWeight: 700 }} aria-label="Total">{money(payable)}</div>
        <div role="radiogroup" aria-label="Payment type" style={{ display: 'flex', gap: 16, marginBottom: 12 }}>
          <label style={{ fontWeight: 400 }}><input type="radio" name="pt" checked={paymentType === 'cash'} onChange={() => setPaymentType('cash')} /> Cash</label>
          <label style={{ fontWeight: 400 }}><input type="radio" name="pt" checked={paymentType === 'credit'} onChange={() => setPaymentType('credit')} /> Credit</label>
        </div>
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : paymentType === 'cash' ? 'Save cash sale' : 'Save credit sale'}</button>
      </section>
    </form>
  );
}

function CollectTab({ tick, onCollected }) {
  const [version, setVersion] = useState(0);
  const { rows: debtors, error, reload } = useApi('/truck-sales/debtors', [tick, version]);
  const [open, setOpen] = useState(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [book, setBook] = useState('');
  const [receiptDate, setReceiptDate] = useState('');
  const [message, setMessage] = useState(null);
  const [fail, setFail] = useState(null);
  const [busy, setBusy] = useState(false);

  async function collect(e, customer) {
    e.preventDefault(); setFail(null); setMessage(null); setBusy(true);
    try {
      const { data } = await client.post('/billing/payments', { customer_id: customer.id, amount: Number(amount), method, department: 'bottled_water', ...(book.trim() ? { reference_number: book.trim() } : {}), ...(receiptDate ? { payment_date: receiptDate } : {}) });
      const receipts = (data.data.payments || []).map((p) => p.transaction_hno).join(', ');
      setMessage(`Collected ${money(amount)} from ${customer.name}${receipts ? ` · receipt ${receipts}` : ''}`);
      setOpen(null); setAmount(''); setBook(''); setReceiptDate(''); setVersion((v) => v + 1); onCollected();
    } catch (err) { setFail(errText(err, 'Could not save the collection')); } finally { setBusy(false); }
  }

  return (
    <div>
      {message && <div className="success-box" role="status">{message}</div>}
      {fail && <div className="error-box" role="alert">{fail}</div>}
      {!debtors && error && <LoadFailed error={error} onRetry={reload} />}
      <section className="card" aria-label="Customers who owe">
        <h3 style={{ marginTop: 0 }}>Who owes for this truck</h3>
        {!debtors ? (error ? null : <p className="muted">Loading…</p>) : !debtors.length ? <p className="muted">Nobody owes for cartons sold from this truck.</p> : debtors.map((d) => (
          <div key={d.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span><strong>{d.name}</strong><span className="muted"> · {d.hno || d.code}{d.phone ? ` · ${d.phone}` : ''}</span></span>
              <strong style={{ color: 'var(--danger, #b91c1c)' }}>{money(d.owed)}</strong>
            </div>
            {open === d.id ? (
              <form onSubmit={(e) => collect(e, d)} style={{ marginTop: 8 }}>
                <input aria-label={`Amount from ${d.name}`} required type="number" min="0.01" max={d.owed} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <select aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value)} style={{ marginTop: 6 }}>
                  <option value="cash">Cash</option><option value="mobile_money">Mobile money</option>
                </select>
                <input aria-label="Receipt book no." placeholder="Receipt book no. (from the customer's book)" value={book} maxLength={60} onChange={(e) => setBook(e.target.value)} style={{ marginTop: 6 }} />
                <label className="muted" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>Date on the receipt (empty = today)
                  <input aria-label="Date on the receipt" type="date" value={receiptDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setReceiptDate(e.target.value)} />
                </label>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Receive'}</button>
                  <button type="button" className="secondary" onClick={() => setOpen(null)}>Cancel</button>
                </div>
              </form>
            ) : <button type="button" className="btn secondary" style={{ marginTop: 6 }} onClick={() => { setOpen(d.id); setAmount(String(d.owed)); setMessage(null); setFail(null); }}>Collect from {d.name}</button>}
          </div>))}
      </section>
    </div>
  );
}

const STATUS_TEXT = { pending_manager: 'Waiting for the Sales Manager', pending_cashier: 'Waiting for the Cashier', approved: 'Approved', rejected: 'Rejected' };

function TodayTab({ tick }) {
  const { rows: t, error, reload } = useApi('/truck-sales/today', [tick]);
  const { rows: mine } = useApi('/truck-sales/my-collections', [tick]);
  if (error && !t) return <LoadFailed error={error} onRetry={reload} />;
  if (!t) return <p className="muted">Loading…</p>;
  return (
    <section className="card" aria-label="Today">
      <h3 style={{ marginTop: 0 }}>Today · {t.invoices} invoice(s)</h3>
      <Row label="Cash sales" value={t.cash_sales} />
      <Row label="Credit sales (owed)" value={t.credit_sales} />
      <Row label="Collected from customers" value={t.collected} />
      <div style={{ borderTop: '2px solid var(--border)', marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontSize: 20, fontWeight: 700 }}>
        <span>Cash to hand over</span><span aria-label="Cash to hand over">{money(t.to_hand_over)}</span>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>Cash sales plus the cash you collected. Credit sales and mobile money are not cash in hand.</p>
      {mine && mine.length > 0 && (
        <section className="card" aria-label="My collections" style={{ marginTop: 12 }}>
          <h3 style={{ marginTop: 0 }}>My collections</h3>
          {mine.map((c) => (
            <div key={c.id} style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>{c.customer_name} <span className="muted">· {c.is_sale ? 'cash sale ' : ''}{c.receipt_number}{c.book_number ? ` · book ${c.book_number}` : ''}</span></span>
                <strong>{money(c.amount)}</strong>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>{STATUS_TEXT[c.approval_status] || c.approval_status}{c.approval_status === 'rejected' && c.reject_reason ? `: ${c.reject_reason}` : ''}</div>
            </div>))}
        </section>
      )}
    </section>
  );
}
const Row = ({ label, value }) => <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}><span>{label}</span><strong>{money(value)}</strong></div>;
