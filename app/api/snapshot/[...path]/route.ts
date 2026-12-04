import fs from 'node:fs';
import path from 'node:path';

export const dynamic = 'force-dynamic';

// Serves raw keeper snapshots, nothing outside snapshots/.
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const root = path.resolve(/*turbopackIgnore: true*/ process.cwd(), 'snapshots');
  const file = path.resolve(root, ...parts);
  if (!file.startsWith(root + path.sep) || !/\.jsonl?$/.test(file)) return new Response('not found', { status: 404 });
  try {
    const body = fs.readFileSync(file);
    return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'EISDIR') return new Response('not found', { status: 404 });
    throw e;
  }
}
