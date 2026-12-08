import type { PmAmmClient } from '@pm-amm/sdk';
import { OPERATOR, PROGRAM_ID, USDC_MINT } from '../constants';
import type { RegMarket } from '../types';

// Markets the keeper opened after this build are read from chain: every account whose authority is the operator,
// with gpu and strike from the on-chain name and the dated day from endTs.
const NAME = /^(H100|B200) [A-Z][a-z]{2} (\d{1,2}|\d{4} avg) > \$(\d+\.\d\d)\/hr( \(Ornn\))?$/;

export function marketFromChain(pda: string, name: string, endTs: number, marketId: number, seedBps: number): RegMarket | null {
  const m = NAME.exec(name);
  if (!m) return null;
  // trading closes at 05:00Z after the last dated day (EST)
  const last = new Date((endTs - 5 * 3600 - 1) * 1000);
  const month = m[2].endsWith('avg');
  const days = month ? Array.from({ length: last.getUTCDate() }, (_, i) => last.toISOString().slice(0, 8) + String(i + 1).padStart(2, '0')) : [last.toISOString().slice(0, 10)];
  return { name, pda, marketId, gpu: m[1] as RegMarket['gpu'], kind: month ? 'month' : 'daily', dates: days, strike: Number(m[3]), endTs, seedBps };
}

const g = globalThis as unknown as { __rrFound?: { at: number; markets: RegMarket[] }; __rrFinding?: Promise<void> };
export const discovered = (): RegMarket[] => g.__rrFound?.markets ?? [];

// 30 s cache. A failed listing keeps the previous one and is retried on the next request.
export async function discover(client: PmAmmClient): Promise<void> {
  if (g.__rrFound && Date.now() - g.__rrFound.at < 30_000) return;
  g.__rrFinding ??= (async () => {
    const coder = client.program.coder.accounts;
    const found = await client.program.provider.connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: coder.memcmp('market') as { offset: number; bytes: string } }, { memcmp: { offset: 8, bytes: OPERATOR.toBase58() } }] });
    const markets = found.flatMap(({ pubkey, account }) => {
      const a = coder.decode('market', account.data);
      if (!a.collateralMint.equals(USDC_MINT)) return [];
      const name = Buffer.from(a.name).toString('utf8').replace(/\0+$/, '');
      return marketFromChain(pubkey.toBase58(), name, Number(a.endTs), Number(a.marketId), a.initialPriceBps) ?? [];
    });
    g.__rrFound = { at: Date.now(), markets };
  })().catch((e: Error) => { console.error('market listing failed', e.message); }).finally(() => { g.__rrFinding = undefined; });
  await g.__rrFinding;
}
