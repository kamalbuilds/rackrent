'use strict';
// Reads a market's resolution (the Memo carried by its resolve transaction) back from chain.
const c = require('./chain.cjs');

const MEMO_RE = /^rackrent v1 (\S+) (\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))? v=([\d.]+) k=([\d.]+) (YES|NO)( fallback)? sha256=([0-9a-f]{64})$/;
function parseMemo(text) {
  const m = MEMO_RE.exec(text);
  if (!m) return null;
  return { gpu: m[1], from: m[2], to: m[3] || m[2], value: Number(m[4]), strike: Number(m[5]), outcome: m[6].toLowerCase(), fallback: !!m[7], sha256: m[8] };
}

// Newest-first signatures of the market account; the resolve tx is the one carrying a rackrent Memo.
async function findResolution(conn, pda) {
  const sigs = await conn.getSignaturesForAddress(new c.PublicKey(pda), { limit: 25 }, 'confirmed');
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    if (!tx) continue;
    const ix = tx.transaction.message.instructions.find((i) => i.programId.toBase58() === c.MEMO_PROGRAM.toBase58());
    if (!ix) continue;
    const text = ix.parsed;
    const parsed = parseMemo(text);
    if (parsed) return { signature: s.signature, memo: text, blockTime: s.blockTime, parsed };
  }
  return null;
}
module.exports = { parseMemo, findResolution, MEMO_RE };
