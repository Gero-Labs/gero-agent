/**
 * `gero-agent host`: started by Chrome when Gero opens its native port (`io.gerowallet.agent`).
 *
 * A relay with no key. It reads Chrome's messages on stdin and writes Gero's answers to the one
 * `mcp` process connected on the local socket, and the other way round. It keeps the worker's
 * latest HELLO so an `mcp` that connects later still learns the session. Frames are checked only
 * for shape and size; the wallet checks every MAC. When Chrome closes the port, stdin ends and the
 * host exits.
 */
import { existsSync, rmSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import { encodeLine, encodeMessage, LineDecoder, MAX_FROM_CHROME_BYTES, MessageDecoder } from './nativeMessaging.js';
import { ensureAgentDir, socketPath } from './paths.js';
import { isSessionId } from './protocol.js';

export interface HostOptions {
  stdin: Readable;
  stdout: Writable;
  socket: string;
  /** Called once the relay has stopped (Chrome closed the port or a fatal error). */
  onExit?: (code: number) => void;
}

function isHello(value: unknown): value is { v: number; t: 'hello'; s: string } {
  const hello = value as { t?: unknown; s?: unknown } | null;
  return !!hello && typeof hello === 'object' && hello.t === 'hello' && isSessionId(hello.s);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Removes a socket file left by a host that died, never one a live host is using. */
async function clearStaleSocket(path: string): Promise<void> {
  if (process.platform === 'win32' || !existsSync(path)) return;
  const live = await new Promise<boolean>((resolve) => {
    const probe = connect(path);
    probe.once('connect', () => { probe.destroy(); resolve(true); });
    probe.once('error', () => resolve(false));
  });
  if (live) throw new Error('another gero-agent host is already running');
  rmSync(path, { force: true });
}

export async function runHost(options: HostOptions): Promise<{ server: Server; stop: () => void }> {
  if (process.platform !== 'win32') ensureAgentDir();
  await clearStaleSocket(options.socket);

  let lastHello: unknown = null;
  let client: Socket | null = null;
  let stopped = false;
  const fromChrome = new MessageDecoder();

  const server = createServer((socket) => {
    // The newest mcp wins: a restarted AI client must not be locked out by its old process.
    client?.destroy();
    client = socket;
    socket.setEncoding('utf8');
    const lines = new LineDecoder(MAX_FROM_CHROME_BYTES);
    if (lastHello) socket.write(encodeLine(lastHello));
    socket.on('data', (chunk) => {
      let messages: unknown[];
      try {
        messages = lines.push(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const message of messages) {
        if (!isObject(message)) continue;
        try {
          options.stdout.write(encodeMessage(message));
        } catch {
          socket.destroy();
        }
      }
    });
    socket.on('close', () => {
      if (client === socket) client = null;
    });
    socket.on('error', () => socket.destroy());
  });

  function stop(code = 0): void {
    if (stopped) return;
    stopped = true;
    client?.destroy();
    server.close();
    if (process.platform !== 'win32') rmSync(options.socket, { force: true });
    options.onExit?.(code);
  }

  options.stdin.on('data', (chunk: Buffer) => {
    let messages: unknown[];
    try {
      messages = fromChrome.push(chunk);
    } catch {
      stop(1);
      return;
    }
    for (const message of messages) {
      if (isHello(message)) lastHello = message;
      if (client && isObject(message)) client.write(encodeLine(message));
    }
  });
  options.stdin.on('end', () => stop(0));
  options.stdin.on('error', () => stop(1));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    // Only this user may open the socket (the folder is 0700 as well).
    const previous = process.platform === 'win32' ? null : process.umask(0o177);
    server.listen(options.socket, () => {
      if (previous !== null) process.umask(previous);
      resolve();
    });
  });
  return { server, stop: () => stop(0) };
}

/** Entry point when Chrome starts us. */
export async function hostMain(): Promise<void> {
  await runHost({
    stdin: process.stdin,
    stdout: process.stdout,
    socket: socketPath(),
    onExit: (code) => process.exit(code),
  });
}
