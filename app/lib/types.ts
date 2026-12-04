export type Gpu = 'H100' | 'B200';
export type Kind = 'daily' | 'avg' | 'month';

export interface RegMarket {
  name: string; pda: string; marketId: number; gpu: Gpu; kind: Kind; dates: string[];
  strike: number; endTs: number; seedBps: number; seedSource?: string; deposit?: number; createSig?: string; replay?: boolean;
}
export interface RegLeg { name: string; pda: string; lo: number | null; hi: number | null; bps: number; polymarketBps: number }
export interface RegGroup {
  name: string; pda: string; groupId: number; gpu: Gpu; ym: string; endTs: number; dates: string[];
  deposit?: number; legs: RegLeg[]; createSig?: string;
}
export interface SettledEntry {
  pda: string; name: string; gpu: Gpu; kind: Kind; dates: string[]; strike: number; value: number;
  used?: unknown; outcome: 'yes' | 'no' | string; sig: string; memo: string; sha256: string; snapshot: string;
  fetchedAt: string | number; endTs: number; source?: string; sourcePage?: string; revisedLater?: number | string | boolean;
  replay?: boolean; fromChain?: boolean; fallback?: boolean;
}

export interface Live {
  found: boolean; price: number | null; lEff: number; lZero: number; reserveYes: number; reserveNo: number;
  lastAccrualTs: number; totalLpShares: number; resolved: boolean; winningSide: number; authority: string;
}
export interface LiveMarket extends RegMarket, Live {}
export interface LiveLeg extends RegLeg, Live { groupPda: string }
export interface LiveGroup extends Omit<RegGroup, 'legs'> { legs: LiveLeg[]; found: boolean; resolved: boolean; winningLeg: number }

export interface PolyLadder { ym: string; slug: string; strikes: { k: number; p: number }[] }
export interface StateResponse {
  now: number;
  markets: LiveMarket[];
  groups: LiveGroup[];
  settled: SettledEntry[];
  polymarket: Record<string, PolyLadder>;
  errors: string[];
}
export interface OrnnPoint { date: string; value: number }
export interface OrnnResponse { gpu: Gpu; fetchedAt: number; data: OrnnPoint[]; sourcePage: string }
