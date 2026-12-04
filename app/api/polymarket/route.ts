import { getPolyLadder } from '@/lib/server/polymarket';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const ym = new URL(req.url).searchParams.get('ym') ?? '';
  if (!/^\d{4}-\d{2}$/.test(ym)) return Response.json({ error: 'ym must be YYYY-MM' }, { status: 400 });
  try {
    return Response.json(await getPolyLadder(ym), { headers: { 'cache-control': 'public, s-maxage=60, stale-while-revalidate=60' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
