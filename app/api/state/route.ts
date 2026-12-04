import { getState } from '@/lib/server/chain';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return Response.json(await getState(), { headers: { 'cache-control': 'public, s-maxage=5, stale-while-revalidate=5' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
