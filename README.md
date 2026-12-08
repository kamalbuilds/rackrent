# Rackrent

Polymarket's compute ladders settle monthly; Rackrent settles tomorrow's Ornn print, on Solana, with a hash of the source in every settlement.

Daily H100 and B200 GPU-hour strike markets, priced by the PREDICT pm-AMM and settled from the public Ornn compute price index.

Live at https://rackrent.vercel.app on Solana devnet. Source: https://github.com/kamalbuilds/rackrent

The home page is the product: Ornn's 90-day rent history runs into a forward curve read straight off the live markets. Each dot is the rent the pool implies for an expiry, and Polymarket's implied monthly rent sits beside it as a hollow dot, so the gap between venues is visible at a glance.

## What is live

Rolling daily boards for H100 (five days ahead) and B200 (three days ahead), plus the H100 December average. The site lists markets and resolutions straight from chain, so a board the keeper opens or settles shows up by itself. The keeper opens each new board every morning, keeps every open pool deep enough that a 10 mUSDC buy moves the price about 3 cents or less, and resolves every market from its Ornn print: /settled lists each resolution with its memo, the sha256 of the Ornn response in which the settled value was first seen, and a verifier command. Three replay markets (an e2e run on the already published Dec 3 value) sit there too.

The December average market carries a hedge sizer: type your GPU-hours for the month, say whether you pay or earn rent, and the ticket fills in the YES or NO shares, their cost and their payout from an on-chain quote.

A first-time wallet is funded by the app itself: one tap creates a burner and the sponsor wallet sends it 25 test mUSDC and a little SOL, so the first trade lands inside a minute with no external faucet.

## Who it is for

- Traders who read the daily Ornn print get a 24/7 strike ladder for the next print, on Solana.
- Node operators on io.net, Nosana and Render Network earn rent in dollars per GPU-hour. A NO position on "Dec avg > $3.00" pays when rent falls.
- Neocloud and GPU broker staff who quote H100 rent every day can trade tomorrow's print.

## What runs on chain

- **pm-AMM program** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` on devnet, mUSDC collateral, through `@pm-amm/sdk`.
- Every market is a binary pool opened by `initializeMarket` + `depositLiquidity` with the close time on 05:00Z (midnight ET) of the dated day, seeded at the price the same Gaussian random walk gives: `p = Phi((S - K) / (sigma * sqrt(h)))`. The pm-AMM invariant `Phi((y - x) / (L0 * sqrt(T - t)))` is the same model, so a forward read off a strike ladder matches how the pools move.
- Settlement is mechanical. The keeper fetches the Ornn index, stores the raw response under `snapshots/`, and sends one transaction holding a Memo instruction (gpu, date, value, strike, outcome, sha256 of the response) and the `resolveMarket` instruction. No resolution exists without its evidence.
- `node scripts/verify.cjs <marketPda>` recomputes the outcome from the committed snapshot and compares it with the memo on chain.

## Data sources

| Use | Source |
|---|---|
| Settlement and seeding | https://data.ornn.com/api/public-index/gpu/H100%20SXM/index-history and https://data.ornn.com/api/public-index/gpu/B200/index-history |
| Cross-venue gap | https://gamma-api.polymarket.com (H100 monthly average ladders) |

Daily rule: YES if the Ornn value dated that day is strictly above the strike, taken as first published. Weekly and monthly markets use the arithmetic mean of the dated values rounded to the cent, with Polymarket's finalized-value rule for months.

## Run it

```bash
pnpm install
cp .env.example .env.local        # OPERATOR_KEYPAIR=/path/to/keypair.json, RPC_URL, SPONSOR_KEYPAIR
node lib/settle.cjs               # settlement and seed math self-check
pnpm seed                         # opens the catalogue on devnet (idempotent by name)
pnpm keeper                       # one keeper tick; --loop 600 to run continuously, --boards opens the next daily boards
pnpm e2e                          # devnet proof: create, trade, resolve with memo evidence, claim
pnpm build && pnpm start          # the app: /, /m/[pda], /settled, /stats
```

A visitor opens the app, gets a funded burner wallet in one tap (any Wallet Standard wallet installed in the browser also appears in the wallet menu), buys YES or NO on a strike, and watches the curve move. Transactions are fee-sponsored, so a wallet with no SOL still trades.

## Evidence

The devnet proof (`pnpm e2e`) creates markets from the live Ornn value, buys YES from a second wallet, reads the price move, resolves through the production keeper with the memo and sha256, and claims:

- YES case (strike below the print): resolve tx `5tn8SSfLvuu9BNuDfcZy4Fov9WHzTSYCr4q2Ux71nmHAs6jM9PH7XpF2YezBVHDD9HSfHJizzkh2ApnmDhCkqjqq`, claim tx `4pRfD3MQGH7ron3qQtkCawY15pQSCahavLzvQGge4wrFWS79Arwc8MQuGmgX8QXwbaiS5hdiHYKsZq5dfJAsw46H` paid 6.228560 mUSDC for 6.228560 YES tokens.
- NO case (strike equal to the print, strictly-above rule): resolve tx `3sLqsjvsGqK1tygHa25J75UDfoXWszHWPPoUg15Fr4ECuPDCiMCqop7iv3C9F7f6rrjsSaweTmAAh9XzV5nidBnQ`, claim tx `PdpMnV69kVNQpAWpMVNdxtTDkQkv8QDAneNeiLjcZhspb8eEK8SPbd9H1FZ3LZWW2QknwHFUqX3MpxUwTrpGp9o` paid 0.
- Quotes come from a simulated swap, so they match what the program pays on markets untouched for hours: on a market idle for 3.8 hours the SDK formula quoted 4,331,828 tokens while the program paid 2,764,208. `E2E_ONLY_STALE=1 pnpm e2e` asserts the formula-based slippage bound reverts on chain and the simulated quote lands within 0.1%.
- Each swap moves the pool price and credits the market creator exactly half of the 2% fee. `BREAK_SETTLE=1 pnpm e2e` inverts the settlement function and the run exits red before any resolve transaction is sent.

Open the Solscan links with `?cluster=devnet`.

## Layout

```
app/          Next.js: /, /m/[pda], /settled, /stats, api routes (state, ornn, polymarket, sponsor, fund)
lib/          settle.cjs (pure settle and seed math), catalogue.cjs, depth.cjs (pool depth), chain.cjs (devnet plumbing)
keeper/       keeper.cjs: ingest the Ornn index, resolve with memo evidence, open the daily boards (keeper/loop.cjs runs it under launchd: tick every 10 minutes, commit and publish new snapshots)
scripts/      seed.cjs, e2e.cjs, verify.cjs, impact.cjs (price move of a 10 mUSDC buy on every open market)
snapshots/    raw Ornn responses and first-seen times
markets.json  registry written by seed and keeper
```
