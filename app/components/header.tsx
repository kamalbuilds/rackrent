'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { WalletButton } from './wallet-button';

export function RackMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden>
      <rect x="1" y="2" width="20" height="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="1" y="9" width="20" height="5" fill="currentColor" />
      <rect x="1" y="16" width="20" height="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="17" cy="11.5" r="1.3" fill="#e4572e" />
      <circle cx="4.5" cy="4.5" r="0.9" fill="currentColor" /><circle cx="4.5" cy="18.5" r="0.9" fill="currentColor" />
    </svg>
  );
}

const NAV = [{ href: '/', label: 'Curve' }, { href: '/settled', label: 'Settled' }, { href: '/stats', label: 'Stats' }];

export function Header() {
  const path = usePathname();
  const cur = (h: string) => (h === '/' ? path === '/' || path.startsWith('/m/') : path.startsWith(h));
  return (
    <header className="faceplate">
      <div className="wrap">
        <Link href="/" className="wordmark" aria-label="Rackrent home"><RackMark /> Rackrent</Link>
        <nav className="nav" aria-label="Primary">
          {NAV.map((n) => <Link key={n.href} href={n.href} aria-current={cur(n.href) ? 'page' : undefined}>{n.label}</Link>)}
        </nav>
        <div style={{ flex: 1 }} />
        <span className="net"><span className="led live" /> Devnet</span>
        <WalletButton />
      </div>
    </header>
  );
}
