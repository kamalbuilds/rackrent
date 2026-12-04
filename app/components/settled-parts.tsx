'use client';
import { useEffect, useState } from 'react';
import { countdown } from '@/lib/format';

export function CopyButton({ text, label = 'Copy', primary = false }: { text: string; label?: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-ghost'}`}
      onClick={() => { navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }); }}
      aria-live="polite"
    >
      {done ? 'Copied' : label}
    </button>
  );
}

// Seconds until `target`, ticking once a second after mount (server render uses the server clock).
export function Countdown({ target, now, size = 64 }: { target: number; now: number; size?: number }) {
  const [t, setT] = useState(now);
  useEffect(() => {
    const id = setInterval(() => setT(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const left = target - t;
  return <span className="fig" style={{ fontSize: size }} suppressHydrationWarning>{left > 0 ? countdown(left) : 'Closed'}</span>;
}
