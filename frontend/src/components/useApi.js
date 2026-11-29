import { useCallback, useEffect, useRef, useState } from 'react';
import client from '../api/client';

// Small data-fetching hook: GETs `url`, exposes { rows, loading, error, reload }.
// `deps` re-triggers the fetch (e.g. when a filter changes).
export function useApi(url, deps = []) {
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null); // the rest of the response (for example the total of a paged list)
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  // Only the newest request may write its result: when the filter changes quickly, a slower earlier answer must not
  // overwrite the newer one (the screen would show the old filter's list under the new filter's tab).
  const latest = useRef(0);
  // A reload() kept by an event handler from an earlier render must still fetch the CURRENT url: otherwise "Investigate"
  // followed at once by a filter change reloads the old filter's list over the new one.
  const urlRef = useRef(url);
  urlRef.current = url;

  const reload = useCallback(() => {
    const mine = ++latest.current;
    const current = urlRef.current;
    if (!current) { setRows(null); setLoading(false); return; }
    setLoading(true);
    client.get(current)
      .then((res) => { if (mine === latest.current) { setRows(res.data.data); setMeta(res.data); setError(null); } })
      .catch((err) => { if (mine === latest.current) setError(err.response?.data?.error || err.message); })
      .finally(() => { if (mine === latest.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { reload(); }, [reload]);

  return { rows, loading, error, reload, meta };
}
