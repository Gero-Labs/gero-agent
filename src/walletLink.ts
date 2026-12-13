/**
 * The `mcp` side of the connection: talks to the host over the local socket, signs each request
 * with the pairing key and checks each answer's MAC before believing it.
 *
 * A HELLO starts a session (the worker sends one on every new native connection); sequence numbers
 * start again at 1 in each. Requests still waiting when the session changes or the socket closes
 * fail, and the next call connects again.
 */
import { connect, type Socket } from 'node:net';
import { encodeLine, LineDecoder, MAX_FROM_CHROME_BYTES } from './nativeMessaging.js';
import { type AgentResponseBody, fromHex, isSessionId, readFrame, sealFrame, verifyFrameMac } from './protocol.js';
import type { StoredPairing } from './keystore.js';

export class LinkError extends Error {
  constructor(readonly code: 'NOT_PAIRED' | 'UNREACHABLE' | 'NO_SESSION' | 'TIMEOUT' | 'DISCONNECTED' | 'BAD_ANSWER', message: string) {
    super(message);
  }
}

export interface WalletLinkOptions {
  socket: string;
  pairing: () => StoredPairing | null;
  helloWaitMs?: number;
  answerWaitMs?: number;
}

interface Pending {
  resolve: (body: AgentResponseBody) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class WalletLink {
  private socket: Socket | null = null;
  private session: string | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private helloWaiters: Array<() => void> = [];

  constructor(private readonly options: WalletLinkOptions) {}

  async call(method: string, args?: Record<string, unknown>): Promise<AgentResponseBody> {
    const pairing = this.options.pairing();
    if (!pairing) throw new LinkError('NOT_PAIRED', 'gero-agent is not paired. Run `gero-agent pair` with the code from Gero.');
    await this.ensureSession();
    const session = this.session;
    const socket = this.socket;
    if (!session || !socket) throw new LinkError('NO_SESSION', 'Gero did not start a session.');
    const key = fromHex(pairing.keyHex);
    const n = ++this.seq;
    const frame = sealFrame(key, 'a2w', pairing.pairingId, session, n, args === undefined ? { m: method } : { m: method, a: args });
    key.fill(0);
    return new Promise<AgentResponseBody>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(n);
        reject(new LinkError('TIMEOUT', 'Gero did not answer in time.'));
      }, this.options.answerWaitMs ?? 15_000);
      this.pending.set(n, { resolve, reject, timer });
      socket.write(encodeLine(frame));
    });
  }

  close(): void {
    this.socket?.destroy();
  }

  private async ensureSession(): Promise<void> {
    if (this.socket && this.session) return;
    if (!this.socket) await this.open();
    if (this.session) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.helloWaiters = this.helloWaiters.filter(w => w !== done);
        reject(new LinkError('NO_SESSION', 'Gero is reachable but has not started a session. Check that AI assistant access is on.'));
      }, this.options.helloWaitMs ?? 3_000);
      const done = () => { clearTimeout(timer); resolve(); };
      this.helloWaiters.push(done);
    });
  }

  private open(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const socket = connect(this.options.socket);
      const lines = new LineDecoder(MAX_FROM_CHROME_BYTES);
      socket.setEncoding('utf8');
      socket.once('connect', () => {
        this.socket = socket;
        resolve();
      });
      socket.once('error', () => {
        if (this.socket !== socket) {
          reject(new LinkError('UNREACHABLE', 'Gero is not reachable. Open Chrome with Gero, turn on AI assistant access in Settings → Advanced, and unlock the wallet.'));
        }
      });
      socket.on('data', (chunk) => {
        let messages: unknown[];
        try {
          messages = lines.push(chunk);
        } catch {
          socket.destroy();
          return;
        }
        for (const message of messages) this.receive(message);
      });
      socket.on('close', () => {
        if (this.socket !== socket) return;
        this.socket = null;
        this.endSession(new LinkError('DISCONNECTED', 'The connection to Gero closed.'));
      });
    });
  }

  private endSession(error: Error): void {
    this.session = null;
    this.seq = 0;
    for (const [n, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(n);
    }
  }

  private receive(message: unknown): void {
    const hello = message as { t?: unknown; s?: unknown } | null;
    if (hello && typeof hello === 'object' && hello.t === 'hello') {
      if (!isSessionId(hello.s)) return;
      this.endSession(new LinkError('DISCONNECTED', 'Gero started a new session.'));
      this.session = hello.s;
      const waiters = this.helloWaiters;
      this.helloWaiters = [];
      for (const waiter of waiters) waiter();
      return;
    }
    const read = readFrame(message);
    if (!read.ok) return;
    const frame = read.frame;
    const pending = this.pending.get(frame.n);
    const pairing = this.options.pairing();
    if (!pending || !pairing || frame.s !== this.session || frame.p !== pairing.pairingId) return;
    const key = fromHex(pairing.keyHex);
    const genuine = verifyFrameMac(key, 'w2a', frame);
    key.fill(0);
    this.pending.delete(frame.n);
    clearTimeout(pending.timer);
    if (!genuine) {
      pending.reject(new LinkError('BAD_ANSWER', 'An answer did not come from Gero (bad signature). Pair again if this repeats.'));
      return;
    }
    try {
      pending.resolve(JSON.parse(frame.body) as AgentResponseBody);
    } catch {
      pending.reject(new LinkError('BAD_ANSWER', 'Gero sent an unreadable answer.'));
    }
  }
}
