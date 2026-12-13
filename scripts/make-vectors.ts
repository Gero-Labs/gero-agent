/** Writes protocol.vectors.json from this repo's protocol.ts. The wallet's spec checks the same file. */
import { writeFileSync } from 'node:fs';
import { deriveMacKey, pairingCode, sealFrame, toHex } from '../src/protocol.js';

const secret = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const pairingId = '0a0b0c0d';
const session = '0123456789abcdef0123456789abcdef';
const key = deriveMacKey(secret, pairingId);
const vectors = {
  note: 'Shared by gerowallet (src/chrome/agentBridge/__fixtures__) and gero-agent (src). Change both or neither.',
  secretHex: toHex(secret),
  pairingId,
  code: pairingCode(pairingId, secret),
  keyHex: toHex(key),
  session,
  frames: [
    { dir: 'a2w', n: 1, body: { m: 'wallet_status' }, frame: sealFrame(key, 'a2w', pairingId, session, 1, { m: 'wallet_status' }) },
    { dir: 'a2w', n: 2, body: { m: 'list_transactions', a: { limit: 5, cursor: '10' } }, frame: sealFrame(key, 'a2w', pairingId, session, 2, { m: 'list_transactions', a: { limit: 5, cursor: '10' } }) },
    { dir: 'w2a', n: 2, body: { ok: false, code: 'SCOPE_DENIED' }, frame: sealFrame(key, 'w2a', pairingId, session, 2, { ok: false, code: 'SCOPE_DENIED' }) },
    { dir: 'w2a', n: 1, body: { ok: true, result: { wallet: { allowed: true, locked: false, name: 'Ünïcode ✓' } } }, frame: sealFrame(key, 'w2a', pairingId, session, 1, { ok: true, result: { wallet: { allowed: true, locked: false, name: 'Ünïcode ✓' } } }) },
  ],
};
writeFileSync(new URL('../src/protocol.vectors.json', import.meta.url), `${JSON.stringify(vectors, null, 2)}\n`);
