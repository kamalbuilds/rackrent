import type { Metadata, Viewport } from 'next';
import { Big_Shoulders, Hanken_Grotesk, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { getState } from '@/lib/server/chain';
import { Providers } from '@/components/providers';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';

const display = Big_Shoulders({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-shoulders', display: 'swap' });
const sans = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-hanken', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jbmono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Rackrent: the H100 and B200 rent curve', template: '%s | Rackrent' },
  description: "Polymarket's compute ladders settle monthly; Rackrent settles tomorrow's Ornn print, on Solana, with a hash of the source in every settlement.",
};
export const viewport: Viewport = { themeColor: '#17150f', width: 'device-width', initialScale: 1 };
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // A slow or rate-limited RPC must not block the page: the client polls /api/state when this is null.
  const initial = await Promise.race([getState().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <div className="rack-rail l" aria-hidden />
        <div className="rack-rail r" aria-hidden />
        <Providers initial={initial}>
          <Header />
          <main>{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
