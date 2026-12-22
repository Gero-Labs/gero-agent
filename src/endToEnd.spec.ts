/**
 * Runs the real bridge on a real loopback port against a fake Gero worker that dials it the way the
 * extension does (`gerowallet src/chrome/agentBridge/link.ts`): Origin header, handshake, MAC'd
 * frames.
 */
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { BridgeError, GERO_EXTENSION_ID, GeroBridge } from './bridge.js';
import { deriveMacKey, handshakeMac, readChallenge, readFrame, readRequestBody, sealFrame, toHex, verifyFrameMac } from './protocol.js';

const PAIRING = '0a0b0c0d';
const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const KEY = deriveMacKey(SECRET, PAIRING);
const ORIGIN = `chrome-extension://${GERO_EXTENSION_ID}`;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

interface FakeWorker {
  socket: WebSocket;
  seen: string[];
  proven: Promise<boolean>;
}

/** Gero's worker: dials, proves the key, checks the bridge's proof, answers wallet_status. */
function fakeWorker(port: number, options: { key?: Uint8Array; origin?: string; outdated?: boolean } = {}): FakeWorker {
  const key = options.key ?? KEY;
  const session = 'a'.repeat(32);
  const nonceW = 'c'.repeat(64);
  const seen: string[] = [];
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { origin: options.origin ?? ORIGIN });
  let nonceB = '';
  let lastSeq = 0;
  let phase: 'challenge' | 'ready' | 'frames' = 'challenge';
  const proven = new Promise<boolean>((resolve) => {
    socket.on('error', () => resolve(false));
    socket.on('close', () => resolve(false));
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString());
      if (phase === 'challenge') {
        const challenge = readChallenge(message);
        if (!challenge) return socket.close();
        nonceB = challenge.nonce;
        phase = 'ready';
        socket.send(JSON.stringify({ v: 1, t: 'hello', s: session, nonce: nonceW, mac: handshakeMac(key, 'w', PAIRING, nonceB, session, nonceW) }));
        return;
      }
      if (phase === 'ready') {
        if (message.mac !== handshakeMac(key, 'b', PAIRING, nonceB, session, nonceW)) return socket.close();
        phase = 'frames';
        resolve(true);
        if (options.outdated) {
          socket.send(JSON.stringify({ v: 1, t: 'outdated', min: '9.9.9' }));
          socket.close();
        }
        return;
      }
      const read = readFrame(message);
      if (!read.ok || read.frame.s !== session || !verifyFrameMac(key, 'a2w', read.frame) || read.frame.n <= lastSeq) {
        seen.push('rejected');
        return;
      }
      lastSeq = read.frame.n;
      const body = readRequestBody(read.frame.body);
      seen.push(body?.m ?? '?');
      const answer = body?.m === 'wallet_status' ? { ok: true, result: { wallet: null } } : { ok: false, code: 'SCOPE_DENIED' };
      socket.send(JSON.stringify(sealFrame(key, 'w2a', PAIRING, session, read.frame.n, answer)));
    });
  });
  return { socket, seen, proven };
}

describe('bridge end to end', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()?.();
  });

  async function bridgeOn(waitMs = 2_000) {
    const port = await freePort();
    const bridge = new GeroBridge({ pairing: { pairingId: PAIRING, port, keyHex: toHex(KEY) }, version: '0.2.0', waitMs, answerMs: 2_000, handshakeMs: 1_000 });
    await bridge.start();
    cleanup.push(() => bridge.close());
    return { bridge, port };
  }

  it('answers through a worker that proved the pairing', async () => {
    const { bridge, port } = await bridgeOn();
    const worker = fakeWorker(port);
    cleanup.push(() => worker.socket.close());
    expect(await worker.proven).toBe(true);
    expect(await bridge.call('wallet_status')).toEqual({ ok: true, result: { wallet: null } });
    expect(await bridge.call('get_balance')).toEqual({ ok: false, code: 'SCOPE_DENIED' });
    expect(worker.seen).toEqual(['wallet_status', 'get_balance']);
  });

  it('holds a call until Gero dials in', async () => {
    const { bridge, port } = await bridgeOn();
    const answer = bridge.call('wallet_status');
    const worker = fakeWorker(port);
    cleanup.push(() => worker.socket.close());
    expect(await answer).toEqual({ ok: true, result: { wallet: null } });
  });

  it('refuses another origin and a worker without the key', async () => {
    const { bridge, port } = await bridgeOn(300);
    const stranger = fakeWorker(port, { origin: 'https://evil.example' });
    expect(await stranger.proven).toBe(false);
    const wrongKey = fakeWorker(port, { key: deriveMacKey(new Uint8Array(16), PAIRING) });
    expect(await wrongKey.proven).toBe(false);
    await expect(bridge.call('wallet_status')).rejects.toMatchObject({ code: 'GERO_UNREACHABLE' });
  });

  it('reports a busy port and an outdated bridge', async () => {
    const { port } = await bridgeOn();
    const second = new GeroBridge({ pairing: { pairingId: PAIRING, port, keyHex: toHex(KEY) }, version: '0.2.0', waitMs: 300 });
    await second.start();
    cleanup.push(() => second.close());
    await expect(second.call('wallet_status')).rejects.toMatchObject({ code: 'PORT_IN_USE' });

    const { bridge, port: other } = await bridgeOn(300);
    const worker = fakeWorker(other, { outdated: true });
    await worker.proven;
    await new Promise(resolve => setTimeout(resolve, 50));
    await expect(bridge.call('wallet_status')).rejects.toMatchObject({ code: 'BRIDGE_OUTDATED' });
  });

  it('starts listening once a busy port is free again', async () => {
    const { bridge: first, port } = await bridgeOn();
    const second = new GeroBridge({ pairing: { pairingId: PAIRING, port, keyHex: toHex(KEY) }, version: '0.2.0', waitMs: 2_000, answerMs: 2_000, relistenMs: 50 });
    await second.start();
    cleanup.push(() => second.close());
    await expect(second.call('wallet_status')).rejects.toMatchObject({ code: 'PORT_IN_USE' });

    // The old copy ends (an AI app that restarted): the new one takes the port without a restart.
    first.close();
    await new Promise(resolve => setTimeout(resolve, 200));
    const worker = fakeWorker(port);
    cleanup.push(() => worker.socket.close());
    expect(await worker.proven).toBe(true);
    expect(await second.call('wallet_status')).toEqual({ ok: true, result: { wallet: null } });
  });

  it('names a port this computer refuses, at once and not as Gero being unreachable', async () => {
    const port = await freePort();
    const lines: string[] = [];
    // Windows reserves blocks of the port range (Hyper-V, WSL, Docker): the listen fails with EACCES.
    const refuse = () => {
      const server = createHttpServer();
      server.listen = (() => {
        queueMicrotask(() => server.emit('error', Object.assign(new Error('listen EACCES'), { code: 'EACCES' })));
        return server;
      }) as typeof server.listen;
      return server;
    };
    const bridge = new GeroBridge({ pairing: { pairingId: PAIRING, port, keyHex: toHex(KEY) }, version: '0.2.0', waitMs: 5_000, relistenMs: 10_000, createServer: refuse, log: line => lines.push(line) });
    await bridge.start();
    cleanup.push(() => bridge.close());

    const started = Date.now();
    const error = await bridge.call('wallet_status').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({ code: 'PORT_BLOCKED' });
    expect((error as BridgeError).message).toContain(String(port));
    expect((error as BridgeError).message).toMatch(/pair again/i);
    // Not after the 5 s it would wait for Gero to dial in.
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(lines.join('\n')).toContain('EACCES');
  });

  it('takes a refused port once the computer lets it', async () => {
    const port = await freePort();
    let refusals = 2;
    const sometimes = () => {
      const server = createHttpServer();
      if (refusals-- > 0) {
        server.listen = (() => {
          queueMicrotask(() => server.emit('error', Object.assign(new Error('listen EACCES'), { code: 'EACCES' })));
          return server;
        }) as typeof server.listen;
      }
      return server;
    };
    const bridge = new GeroBridge({ pairing: { pairingId: PAIRING, port, keyHex: toHex(KEY) }, version: '0.2.0', waitMs: 2_000, answerMs: 2_000, relistenMs: 10_000, createServer: sometimes });
    await bridge.start();
    cleanup.push(() => bridge.close());
    await expect(bridge.call('wallet_status')).rejects.toMatchObject({ code: 'PORT_BLOCKED' });

    // The next call looks again, as it does for a busy port.
    const answer = bridge.call('wallet_status');
    await new Promise(resolve => setTimeout(resolve, 100));
    const worker = fakeWorker(port);
    cleanup.push(() => worker.socket.close());
    expect(await worker.proven).toBe(true);
    expect(await answer).toEqual({ ok: true, result: { wallet: null } });
  });

  it('is not paired without a pairing', async () => {
    const bridge = new GeroBridge({ pairing: null, version: '0.2.0' });
    await bridge.start();
    await expect(bridge.call('wallet_status')).rejects.toBeInstanceOf(BridgeError);
    await expect(bridge.call('wallet_status')).rejects.toMatchObject({ code: 'NOT_PAIRED' });
  });
});
