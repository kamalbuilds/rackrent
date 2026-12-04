import type { Metadata } from 'next';
import { SettledPage } from '@/components/settled-view';
import { getSettledView } from '@/lib/server/stats';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Settled', description: 'Every resolved Rackrent market with its Ornn value, memo, sha256 and snapshot.' };

export default async function Page() {
  return <SettledPage v={await getSettledView()} />;
}
