import { HomeView } from '@/components/home-view';
import { getOrnn } from '@/lib/server/ornn';
import type { Gpu, OrnnResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const [h, b] = await Promise.all((['H100', 'B200'] as Gpu[]).map((g) => getOrnn(g).catch(() => null)));
  return <HomeView ornn={{ H100: h as OrnnResponse | null, B200: b as OrnnResponse | null }} />;
}
