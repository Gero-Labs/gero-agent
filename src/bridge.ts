/**
 * The bridge's side of the connection to Gero.
 *
 * Gero's background worker cannot listen, so it dials us: this listens on `127.0.0.1:<pairing port>`
 * (loopback only), accepts a WebSocket only from Gero's extension origin, and serves nothing until
 * the worker proved the pairing key over our nonce and we proved it back (`protocol.ts`). One
 * proven connection at a time, and one handshake at a time: a new connection that proves the key
 * replaces the old one (a restarted worker can leave a half-open socket behind), one that does not
 * prove changes nothing.
 *
 * A tool call with no proven connection waits up to `WAIT_FOR_GERO_MS`, then fails with
 * `GERO_UNREACHABLE`. Gero looks at the port at least every 20 s while its worker runs, and a
 * stopped worker is woken by a 30 s alarm, so the wait covers one such look with room to start.
 *
 * A busy port is tried again every few seconds: an AI app that restarts can start the new bridge
 * before the old one has let go of the port. A port this computer refuses (`port.ts`) is tried
 * again the same way, and a call says so at once: waiting for Gero would end in the wrong advice.
 *
 * Never log a frame, a key or an answer.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { type WebSocket, WebSocketServer } from 'ws';
import { listenErrorCode, portBlockedHint } from './port.js';
import {
  AGENT_MAX_FRAME_CHARS,
  AGENT_PROTOCOL_VERSION,
  type AgentResponseBody,
  fromHex,
  handshakeMac,
  isSessionId,
  readFrame,
  sealFrame,
  toHex,
  verifyFrameMac,
  verifyHandshakeMac,
} from './protocol.js';
import type { StoredPairing } from './pairingStore.js';

/** Gero's Chrome Web Store id. Other builds (beta, unpacked) are added with `GERO_EXTENSION_IDS`. */
export const GERO_EXTENSION_ID = 'bgpipimickeadkjlklgciifhnalhdjhe';
const EXTENSION_ID = /^[a-p]{32}$/;

export const WAIT_FOR_GERO_MS = 45_000;
const RELISTEN_MS = 3_000;
const HANDSHAKE_MS = 10_000;
const ANSWER_MS = 15_000;

export type BridgeErrorCode = 'NOT_PAIRED' | 'PORT_IN_USE' | 'PORT_BLOCKED' | 'GERO_UNREACHABLE' | 'BRIDGE_OUTDATED' | 'TIMEOUT' | 'DISCONNECTED' | 'BAD_ANSWER';

export class BridgeError extends Error {
  constructor(readonly code: BridgeErrorCode, message: string) {
    super(message);
  }
}

export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const ids = [GERO_EXTENSION_ID, ...(env.GERO_EXTENSION_IDS ?? '').split(',').map(id => id.trim()).filter(id => EXTENSION_ID.test(id))];
  return new Set(ids.map(id => `chrome-extension://${id}`));
}

interface Pending {
  resolve: (body: AgentResponseBody) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Proven {
  socket: WebSocket;
  session: string;
  seq: number;
}

export interface BridgeOptions {
  pairing: StoredPairing | null;
  version: string;
  origins?: Set<string>;
  waitMs?: number;
  answerMs?: number;
  handshakeMs?: number;
  relistenMs?: number;
  /** The HTTP server to listen with (tests: one whose listen the operating system refuses). */
  createServer?: typeof createServer;
  log?: (line: string) => void;
}

export class GeroBridge {
  private http: Server | null = null;
  private listenError: BridgeErrorCode | null = null;
  private listenErrno: string | undefined;
  private relisten: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private proven: Proven | null = null;
  private handshaking = 0;
  private outdatedMin: string | null = null;
  private readonly pending = new Map<number, Pending>();
  private waiters: Array<() => void> = [];

  constructor(private readonly options: BridgeOptions) {}

  /**
   * Starts listening. Never throws: a busy port is reported on each call instead, and tried again
   * in the background until it is free.
   */
  async start(): Promise<void> {
    const pairing = this.options.pairing;
    if (!pairing) return;
    await this.listen(pairing);
    if (this.http || this.closed) return;
    this.relisten = setInterval(() => {
      void this.listen(pairing).then(() => {
        if ((this.http || this.closed) && this.relisten) {
          clearInterval(this.relisten);
          this.relisten = null;
        }
      });
    }, this.options.relistenMs ?? RELISTEN_MS);
    // Never the reason the process stays alive.
    this.relisten.unref();
  }

  private async listen(pairing: StoredPairing): Promise<void> {
    if (this.http || this.closed) return;
    const origins = this.options.origins ?? allowedOrigins();
    const http = (this.options.createServer ?? createServer)((_req, res) => {
      res.writeHead(426).end();
    });
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: AGENT_MAX_FRAME_CHARS * 4 + 4096,
      perMessageDeflate: false,
    });
    http.on('upgrade', (req: IncomingMessage, socket, head) => {
      // OX Agent: [javascript-authorization-security] only Gero's extension origin, from loopback,
      // one handshake at a time; the handshake then proves the pairing key.
      const origin = req.headers.origin ?? '';
      const loopback = req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::ffff:127.0.0.1';
      if (!loopback || !origins.has(origin) || this.handshaking > 0) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, ws => this.accept(ws, pairing));
    });
    await new Promise<void>((resolve) => {
      http.once('error', (error: NodeJS.ErrnoException) => {
        const code = listenErrorCode(error.code);
        this.listenErrno = error.code;
        // Said once, not on every retry.
        if (this.listenError !== code) this.options.log?.(`gero-bridge: cannot listen on 127.0.0.1:${pairing.port} (${error.code ?? 'error'})`);
        this.listenError = code;
        resolve();
      });
      http.listen(pairing.port, '127.0.0.1', () => {
        if (this.closed) {
          http.close();
        } else {
          if (this.listenError) this.options.log?.(`gero-bridge: listening on 127.0.0.1:${pairing.port}`);
          this.http = http;
          this.listenError = null;
        }
        resolve();
      });
    });
  }

  close(): void {
    this.closed = true;
    if (this.relisten) clearInterval(this.relisten);
    this.relisten = null;
    this.proven?.socket.close();
    this.http?.close();
    this.http = null;
  }

  connected(): boolean {
    return this.proven !== null;
  }

  async call(method: string, args?: Record<string, unknown>): Promise<AgentResponseBody> {
    const pairing = this.options.pairing;
    if (!pairing) throw new BridgeError('NOT_PAIRED', 'This bridge is not paired. Run `npx -y @gerowallet/agent-bridge pair` with a code from Gero.');
    // The port may have been freed since the last look (an old copy of the bridge that just ended).
    if (this.listenError === 'PORT_IN_USE' || this.listenError === 'PORT_BLOCKED') await this.listen(pairing);
    if (this.listenError === 'PORT_BLOCKED') throw new BridgeError('PORT_BLOCKED', portBlockedHint(pairing.port, this.listenErrno));
    if (this.listenError === 'PORT_IN_USE') {
      throw new BridgeError('PORT_IN_USE', `Another program is using port ${pairing.port}, or another copy of the Gero bridge is running with this pairing (a second window or AI app). Close it and ask again, or pair that app separately in Gero.`);
    }
    if (this.outdatedMin) {
      throw new BridgeError('BRIDGE_OUTDATED', `Gero needs bridge ${this.outdatedMin} or newer (this is ${this.options.version}). Update the AI app's Gero entry to @gerowallet/agent-bridge@latest and restart the AI app.`);
    }
    const proven = await this.waitForGero();
    const key = fromHex(pairing.keyHex);
    const n = ++proven.seq;
    const frame = sealFrame(key, 'a2w', pairing.pairingId, proven.session, n, args === undefined ? { m: method } : { m: method, a: args });
    key.fill(0);
    return new Promise<AgentResponseBody>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(n);
        reject(new BridgeError('TIMEOUT', 'Gero did not answer in time.'));
      }, this.options.answerMs ?? ANSWER_MS);
      this.pending.set(n, { resolve, reject, timer });
      proven.socket.send(JSON.stringify(frame));
    });
  }

  private waitForGero(): Promise<Proven> {
    if (this.proven) return Promise.resolve(this.proven);
    return new Promise<Proven>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter(w => w !== done);
        reject(new BridgeError('GERO_UNREACHABLE', this.outdatedMin
          ? `Gero needs a newer bridge (${this.outdatedMin} or later).`
          : 'Gero did not connect. Open Chrome with Gero, turn on AI assistant access (Settings → Advanced), and check this pairing is still listed there.'));
      }, this.options.waitMs ?? WAIT_FOR_GERO_MS);
      const done = () => {
        clearTimeout(timer);
        if (this.proven) resolve(this.proven);
        else reject(new BridgeError('GERO_UNREACHABLE', 'Gero disconnected.'));
      };
      this.waiters.push(done);
    });
  }

  private accept(socket: WebSocket, pairing: StoredPairing): void {
    const nonceB = toHex(randomBytes(32));
    let phase: 'hello' | 'ready' = 'hello';
    let session = '';
    this.handshaking += 1;
    let counted = true;
    const endHandshake = () => {
      if (counted) this.handshaking -= 1;
      counted = false;
    };
    const deadline = setTimeout(() => socket.close(), this.options.handshakeMs ?? HANDSHAKE_MS);

    socket.send(JSON.stringify({ v: AGENT_PROTOCOL_VERSION, t: 'challenge', p: pairing.pairingId, nonce: nonceB, bv: this.options.version }));

    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        socket.close();
        return;
      }
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        socket.close();
        return;
      }
      if (phase === 'hello') {
        const hello = message as { v?: unknown; t?: unknown; s?: unknown; nonce?: unknown; mac?: unknown } | null;
        const key = fromHex(pairing.keyHex);
        try {
          const ok = !!hello && hello.v === AGENT_PROTOCOL_VERSION && hello.t === 'hello' && isSessionId(hello.s)
            && typeof hello.nonce === 'string' && /^[0-9a-f]{64}$/.test(hello.nonce) && typeof hello.mac === 'string'
            && verifyHandshakeMac(key, 'w', pairing.pairingId, nonceB, hello.s, hello.nonce, hello.mac);
          if (!ok) {
            socket.close();
            return;
          }
          session = hello.s as string;
          socket.send(JSON.stringify({ v: AGENT_PROTOCOL_VERSION, t: 'ready', mac: handshakeMac(key, 'b', pairing.pairingId, nonceB, session, hello.nonce as string) }));
        } finally {
          key.fill(0);
        }
        clearTimeout(deadline);
        endHandshake();
        phase = 'ready';
        const previous = this.proven;
        this.proven = { socket, session, seq: 0 };
        if (previous) {
          this.failPending('Gero reconnected.');
          previous.socket.close();
        }
        this.outdatedMin = null;
        const waiters = this.waiters;
        this.waiters = [];
        for (const waiter of waiters) waiter();
        return;
      }
      this.receive(pairing, session, message);
    });

    socket.on('close', () => {
      clearTimeout(deadline);
      endHandshake();
      if (this.proven?.socket !== socket) return;
      this.proven = null;
      this.failPending('The connection to Gero closed.');
    });
    socket.on('error', () => socket.close());
  }

  private failPending(message: string): void {
    for (const [n, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new BridgeError('DISCONNECTED', message));
      this.pending.delete(n);
    }
  }

  private receive(pairing: StoredPairing, session: string, message: unknown): void {
    const control = message as { t?: unknown; min?: unknown } | null;
    if (control && typeof control === 'object' && 't' in control) {
      if (control.t === 'outdated') {
        this.outdatedMin = typeof control.min === 'string' && /^\d+\.\d+\.\d+$/.test(control.min) ? control.min : 'a newer version';
      }
      // `ping` keeps Gero's worker alive; it needs no answer.
      return;
    }
    const read = readFrame(message);
    if (!read.ok) return;
    const frame = read.frame;
    const pending = this.pending.get(frame.n);
    if (!pending || frame.s !== session || frame.p !== pairing.pairingId) return;
    const key = fromHex(pairing.keyHex);
    const genuine = verifyFrameMac(key, 'w2a', frame);
    key.fill(0);
    this.pending.delete(frame.n);
    clearTimeout(pending.timer);
    if (!genuine) {
      pending.reject(new BridgeError('BAD_ANSWER', 'An answer did not come from Gero (bad signature).'));
      return;
    }
    try {
      pending.resolve(JSON.parse(frame.body) as AgentResponseBody);
    } catch {
      pending.reject(new BridgeError('BAD_ANSWER', 'Gero sent an unreadable answer.'));
    }
  }
}
