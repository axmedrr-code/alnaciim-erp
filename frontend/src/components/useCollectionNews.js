import { useEffect, useState } from 'react';
import { useApi } from './useApi';
import { useAuth } from '../context/AuthContext';

// What happened to the money a truck crew member handed in (approved or rejected) and he has not yet acknowledged.
// "Seen" is remembered on this device per user; the banner on Truck Sales and the bell share it through an event.
const EVENT = 'collection-news-seen';
const keyOf = (uid) => `collection-seen-${uid}`;
const readSeen = (uid) => { try { return JSON.parse(localStorage.getItem(keyOf(uid)) || '[]'); } catch { return []; } };
const writeSeen = (uid, list) => { try { localStorage.setItem(keyOf(uid), JSON.stringify(list.slice(-300))); } catch { /* private mode: it just shows again */ } };
const RECENT_DAYS = 7;

export function useCollectionNews() {
  const user = useAuth()?.user; // tolerant: a screen rendered without the provider simply has no news
  const crew = user?.role === 'Driver' || user?.role === 'Sales Rep';
  const { rows } = useApi(crew ? '/truck-sales/my-collections' : null);
  const [seen, setSeen] = useState(() => readSeen(user?.id));
  useEffect(() => {
    const sync = () => setSeen(readSeen(user?.id));
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [user?.id]);

  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
  const news = (rows || []).filter((r) => (r.approval_status === 'approved' || r.approval_status === 'rejected')
    && String(r.payment_date || '9999').slice(0, 10) >= since && !seen.includes(`${r.id}:${r.approval_status}`));
  const rejected = news.filter((r) => r.approval_status === 'rejected');
  const approved = news.filter((r) => r.approval_status === 'approved');
  const markSeen = () => { writeSeen(user?.id, [...seen, ...news.map((r) => `${r.id}:${r.approval_status}`)]); window.dispatchEvent(new Event(EVENT)); };
  return { rejected, approved, markSeen };
}
