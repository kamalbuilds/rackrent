import { getOrnn } from '@/lib/server/ornn';
import type { Gpu } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const gpu = new URL(req.url).searchParams.get('gpu') === 'B200' ? 'B200' : 'H100';
  try {
    return Response.json(await getOrnn(gpu as Gpu), { headers: { 'cache-control': 'public, s-maxage=60, stale-while-revalidate=60' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
