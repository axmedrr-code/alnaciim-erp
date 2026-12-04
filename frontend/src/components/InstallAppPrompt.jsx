import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

// Offers "install as an app" once the browser allows it (Android/desktop Chrome, Edge: beforeinstallprompt).
// iPhone Safari has no install prompt, so it explains Share -> Add to Home Screen instead.
// Hidden when already running as the installed app; "Not now" hides it for 7 days on this device.
const KEY = 'installPromptDismissedAt';
const WEEK = 7 * 24 * 60 * 60 * 1000;

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
export function isIosSafari(ua = navigator.userAgent) {
  return /iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}
function dismissedRecently() {
  try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < WEEK; } catch (_) { return false; }
}

export default function InstallAppPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(() => isStandalone() || dismissedRecently());

  useEffect(() => {
    if (hidden) return undefined;
    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); };
    const onInstalled = () => { setDeferred(null); setHidden(true); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (isIosSafari()) setIos(true);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, [hidden]);

  if (hidden || (!deferred && !ios)) return null;

  const dismiss = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch (_) {} setHidden(true); };
  const install = async () => {
    deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    setDeferred(null);
    if (choice?.outcome === 'accepted') setHidden(true);
  };

  return (
    <div role="region" aria-label="Install app" style={{
      position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 2000, margin: '0 auto', maxWidth: 480,
      background: 'var(--surface, #fff)', color: 'var(--text, #0f172a)', border: '1px solid var(--border-light, #e2e8f0)',
      borderRadius: 14, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.18)', padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center'
    }}>
      <img src="/icons/icon-192.png" alt="" width="40" height="40" style={{ borderRadius: 10, flex: 'none' }} />
      <div style={{ flex: 1, fontSize: 13, lineHeight: 1.35 }}>
        <strong style={{ display: 'block', fontSize: 14 }}>Al-Naciim app</strong>
        {deferred
          ? 'Ku rakib taleefanka si aad uga furto sidii app. · Install it on this phone.'
          : <>Riix <strong>Share</strong> kadibna <strong>Add to Home Screen</strong>. · Tap Share, then Add to Home Screen.</>}
      </div>
      {deferred && <button className="btn" type="button" onClick={install} style={{ flex: 'none' }}><Download size={15} /> Install</button>}
      <button type="button" onClick={dismiss} aria-label="Not now" style={{ flex: 'none', background: 'none', border: 0, padding: 6, color: 'inherit', cursor: 'pointer' }}><X size={18} /></button>
    </div>
  );
}
