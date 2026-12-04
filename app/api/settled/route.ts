import { getSettledView } from '@/lib/server/stats';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getSettledView(), { headers: { 'cache-control': 'no-store' } });
}
