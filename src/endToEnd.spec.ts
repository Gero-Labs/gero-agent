/**
 * Runs the real host relay and the real WalletLink against a fake worker that checks MACs the way
 * Gero does. Native messaging is simulated with in-memory streams in place of Chrome's stdin/stdout.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runHost } from './host.js';
import { encodeMessage, MessageDecoder } from './nativeMessaging.js';
import { deriveMacKey, readFrame, readRequestBody, sealFrame, toHex, verifyFrameMac } from './protocol.js';
import { LinkError, WalletLink } from './walletLink.js';

const PAIRING = '0a0b0c0d';
const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const KEY = deriveMacKey(SECRET, PAIRING);
const SESSION_A = 'a'.repeat(32);
const SESSION_B = 'b'.repeat(32);

/** Chrome's side of the native port plus a minimal Gero worker. */
function fakeWallet(toHost: PassThrough, fromHost: PassThrough) {
  let session = SESSION_A;
  let lastSeq = 0;
  let forgeNext = false;
  const seen: string[] = [];
  const decoder = new MessageDecoder();
  fromHost.on('data', (chunk: Buffer) => {
    for (const raw of decoder.push(chunk)) {
      const read = readFrame(raw);
      if (!read.ok || read.frame.s !== session || !verifyFrameMac(KEY, 'a2w', read.frame) || read.frame.n <= lastSeq) {
        seen.push('rejected');
        continue;
      }
      lastSeq = read.frame.n;
      const body = readRequestBody(read.frame.body);
      seen.push(body?.m ?? '?');
      const answer = body?.m === 'wallet_status' ? { ok: true, result: { wallet: { locked: false } } } : { ok: false, code: 'SCOPE_DENIED' };
      const frame = sealFrame(forgeNext ? new Uint8Array(32) : KEY, 'w2a', PAIRING, session, read.frame.n, answer);
      forgeNext = false;
      toHost.write(encodeMessage(frame));
    }
  });
  return {
    seen,
    hello(next = session) {
      session = next;
      lastSeq = 0;
      toHost.write(encodeMessage({ v: 1, t: 'hello', s: session }));
    },
    forge() { forgeNext = true; },
  };
}

describe('host relay and wallet link', () => {
  let dir: string;
  let toHost: PassThrough;
  let fromHost: PassThrough;
  let stopHost: () => void;
  let link: WalletLink;
  let wallet: ReturnType<typeof fakeWallet>;
  const pairing = () => ({ pairingId: PAIRING, keyHex: toHex(KEY) });

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'gero-agent-'));
    process.env.GERO_AGENT_HOME = dir;
    toHost = new PassThrough();
    fromHost = new PassThrough();
    wallet = fakeWallet(toHost, fromHost);
    const host = await runHost({ stdin: toHost, stdout: fromHost, socket: join(dir, 'agent.sock') });
    stopHost = host.stop;
    link = new WalletLink({ socket: join(dir, 'agent.sock'), pairing, helloWaitMs: 500, answerWaitMs: 1_000 });
  });

  afterEach(() => {
    link.close();
    stopHost();
    rmSync(dir, { recursive: true, force: true });
    delete process.env.GERO_AGENT_HOME;
  });

  it('replays the HELLO to a late client and gets a verified answer', async () => {
    wallet.hello();
    await new Promise(resolve => setTimeout(resolve, 20));
    await expect(link.call('wallet_status')).resolves.toEqual({ ok: true, result: { wallet: { locked: false } } });
    await expect(link.call('list_transactions', { limit: 5 })).resolves.toEqual({ ok: false, code: 'SCOPE_DENIED' });
    expect(wallet.seen).toEqual(['wallet_status', 'list_transactions']);
  });

  it('refuses an answer with a bad MAC', async () => {
    wallet.hello();
    wallet.forge();
    await expect(link.call('wallet_status')).rejects.toMatchObject({ code: 'BAD_ANSWER' });
  });

  it('starts sequence numbers again in a new session', async () => {
    wallet.hello();
    await link.call('wallet_status');
    await link.call('wallet_status');
    wallet.hello(SESSION_B);
    await new Promise(resolve => setTimeout(resolve, 20));
    await expect(link.call('wallet_status')).resolves.toMatchObject({ ok: true });
    expect(wallet.seen).toEqual(['wallet_status', 'wallet_status', 'wallet_status']);
  });

  it('says so when Gero has not started a session', async () => {
    await expect(link.call('wallet_status')).rejects.toMatchObject({ code: 'NO_SESSION' });
  });

  it('says so when no host is running', async () => {
    stopHost();
    const lonely = new WalletLink({ socket: join(dir, 'agent.sock'), pairing, helloWaitMs: 200 });
    await expect(lonely.call('wallet_status')).rejects.toBeInstanceOf(LinkError);
    await expect(lonely.call('wallet_status')).rejects.toMatchObject({ code: 'UNREACHABLE' });
  });

  it('says so when not paired', async () => {
    const unpaired = new WalletLink({ socket: join(dir, 'agent.sock'), pairing: () => null });
    await expect(unpaired.call('wallet_status')).rejects.toMatchObject({ code: 'NOT_PAIRED' });
  });

  it('refuses a second host on the same socket', async () => {
    await expect(runHost({ stdin: new PassThrough(), stdout: new PassThrough(), socket: join(dir, 'agent.sock') })).rejects.toThrow(/already running/);
  });
});
