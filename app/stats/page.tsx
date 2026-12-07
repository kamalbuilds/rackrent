import type { Metadata } from 'next';
import { StatsView } from '@/components/stats-view';
import { getStats } from '@/lib/server/stats';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export const metadata: Metadata = { title: 'Stats', description: 'Outside wallets, trades, mUSDC volume and creator fees on Rackrent markets, read from chain.' };

export default async function Page() {
  return <StatsView initial={await getStats()} />;
}
