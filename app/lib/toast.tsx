'use client';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export interface ToastItem { id: number; tone: 'ok' | 'err' | 'info'; title: string; body?: string; href?: string; hrefLabel?: string }
const Ctx = createContext<(t: Omit<ToastItem, 'id'>) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { ...t, id }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), t.tone === 'err' ? 12_000 : 9_000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <div className="toast-title">{t.title}</div>
            {t.body && <div className="toast-body">{t.body}</div>}
            {t.href && <a className="toast-link" href={t.href} target="_blank" rel="noreferrer">{t.hrefLabel ?? 'Solscan'} &#8599;</a>}
            <button className="toast-x" aria-label="Dismiss" onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>&times;</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
