import { PublicKey } from '@solana/web3.js';

export const PROGRAM_ID = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y');
export const USDC_MINT = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ');
export const PROTOCOL_DAO = new PublicKey('4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph');
// Authority of every Rackrent market (public key): markets are listed from chain by it.
export const OPERATOR = new PublicKey('7PgqSqACoN2FT1kmobZqRLjvy8zp68su5hk4uS2keZoo');
export const FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';
export const PUBLIC_RPC = 'https://api.devnet.solana.com';
export const SWAP_FEE_BPS = 200;
export const MIN_DIRECT_SOL = 0.02;
export const SPONSOR_PER_HOUR = 12;

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const solscanAcct = (a: string) => `https://solscan.io/account/${a}?cluster=devnet`;
export const short = (s: string, n = 4) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}\u2026${s.slice(-n)}` : s);
