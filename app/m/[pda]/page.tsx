import { MarketView } from '@/components/market-view';
import { readRegistry } from '@/lib/server/registry';
import { discover } from '@/lib/server/discover';
import { serverClient } from '@/lib/server/chain';
import { getOrnn } from '@/lib/server/ornn';
import type { Gpu } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ pda: string }> }) {
  const { pda } = await params;
  await discover(serverClient());
  const r = readRegistry();
  const m = r.markets.find((x) => x.pda === pda);
  const g = r.groups.find((x) => x.pda === pda || x.legs.some((l) => l.pda === pda));
  return { title: m?.name ?? (g ? g.name : 'Market') };
}

export default async function Page({ params }: { params: Promise<{ pda: string }> }) {
  const { pda } = await params;
  await discover(serverClient());
  const r = readRegistry();
  const gpu: Gpu = r.markets.find((x) => x.pda === pda)?.gpu ?? r.groups.find((x) => x.pda === pda || x.legs.some((l) => l.pda === pda))?.gpu ?? 'H100';
  const ornn = await getOrnn(gpu).catch(() => null);
  return <MarketView pda={pda} ornn={ornn} />;
}
