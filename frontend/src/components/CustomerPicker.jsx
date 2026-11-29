import { useEffect, useRef, useState } from 'react';
import client from '../api/client';

// Type-ahead customer picker. The company has ~14,000 customers, so a drop-down with all of them is slow and unusable:
// the person types 2+ letters of the name, HNO or phone and picks one of at most 20 matches from the light list.
//   value    - the chosen customer id ('' = none)
//   onChange - (id as string, customer | null)
//   businessLine - 'bulk_water' | 'ice' | 'bottled_water': offer only the customers of that business (not classified ones too)
export default function CustomerPicker({ value, onChange, placeholder = 'Search by name, HNO or phone…', required = false, label = '', businessLine = '' }) {
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState(null);
  const [results, setResults] = useState(null); // null = nothing asked yet
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const latest = useRef(0);
  const typed = text.trim();

  // The parent cleared the value (e.g. the form was reset): forget the choice too.
  useEffect(() => { if (!value) { setChosen(null); } }, [value]);

  useEffect(() => {
    if (chosen || typed.length < 2) { setResults(null); setLoading(false); setError(null); return undefined; }
    const mine = ++latest.current;
    setLoading(true);
    const timer = setTimeout(() => {
      client.get(`/customers?lookup=1&limit=20&search=${encodeURIComponent(typed)}${businessLine ? `&business_line=${businessLine}` : ''}&status=active`) // an inactive customer is never offered
        .then((res) => { if (mine === latest.current) { setResults(res.data.data); setError(null); } })
        .catch((err) => { if (mine === latest.current) setError(err.response?.data?.error || err.message || 'Search failed'); })
        .finally(() => { if (mine === latest.current) setLoading(false); });
    }, 250);
    return () => clearTimeout(timer);
  }, [typed, chosen, businessLine]);

  function pick(c) { setChosen(c); setText(''); setResults(null); onChange(String(c.id), c); }
  function clear() { setChosen(null); setText(''); setResults(null); onChange('', null); }

  return (
    <div style={{ position: 'relative' }}>
      {chosen ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 38, padding: '0 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', background: 'var(--bg)' }}>
          <span>{chosen.name}{chosen.hno ? ` — ${chosen.hno}` : ''}</span>
          <button type="button" className="secondary" onClick={clear}>Change</button>
        </div>
      ) : (
        <input
          aria-label={label || 'Customer search'}
          autoComplete="off"
          placeholder={placeholder}
          required={required && !value}
          value={text}
          onChange={(e) => { setText(e.target.value); if (value) onChange('', null); }}
        />
      )}
      {!chosen && typed.length >= 2 && (
        <div className="quick-search__dropdown">
          {error ? <div className="quick-search__empty">Could not search: {String(error)}</div>
            : loading && !results ? <div className="quick-search__empty">Searching customers…</div>
              : results?.length ? results.map((c) => (
                <button key={c.id} type="button" className="quick-search__item" onClick={() => pick(c)}>
                  <span>{c.name}{c.hno ? ` — ${c.hno}` : ''}{c.phone ? ` · ${c.phone}` : ''}</span>
                </button>
              )) : results ? <div className="quick-search__empty">No customers found</div> : null}
        </div>
      )}
    </div>
  );
}
