import { getStats } from '@/lib/server/stats';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET() {
  const s = await getStats(20_000);
  return Response.json(s, { headers: { 'cache-control': 'no-store' } });
}
