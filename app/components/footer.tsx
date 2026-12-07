import { PROGRAM_ID, USDC_MINT, short, solscanAcct } from '@/lib/constants';

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap" style={{ padding: '32px 20px', display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <div>
          <div className="wordmark" style={{ color: 'var(--color-paper)' }}>Rackrent</div>
          <p style={{ margin: '10px 0 0', maxWidth: 320, fontSize: 13 }}>What a GPU-hour rents for. Daily strike markets on Solana, settled from the Ornn compute index with the sha256 of the source in every settlement.</p>
        </div>
        <div className="num" style={{ fontSize: 12, lineHeight: 1.9 }}>
          <div className="label" style={{ color: '#9a9482' }}>On chain, devnet</div>
          <div>pm-AMM program <a href={solscanAcct(PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">{short(PROGRAM_ID.toBase58(), 5)}</a></div>
          <div>mUSDC mint <a href={solscanAcct(USDC_MINT.toBase58())} target="_blank" rel="noreferrer">{short(USDC_MINT.toBase58(), 5)}</a></div>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.9 }}>
          <div className="label" style={{ color: '#9a9482' }}>Sources</div>
          <div><a href="https://data.ornn.com/markets/h100-sxm" target="_blank" rel="noreferrer">Ornn H100 SXM index</a></div>
          <div><a href="https://data.ornn.com/markets/b200" target="_blank" rel="noreferrer">Ornn B200 index</a></div>
          <div><a href="https://polymarket.com/event/h100-average-rental-price-in-december-2026" target="_blank" rel="noreferrer">Polymarket H100 December</a></div>
        </div>
      </div>
    </footer>
  );
}
