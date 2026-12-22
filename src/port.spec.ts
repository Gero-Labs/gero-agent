/**
 * Whether this computer lets a program listen on a pairing's port. Windows reserves blocks of the
 * port range Gero draws from (Hyper-V, WSL, Docker): a listen there fails with EACCES, which no
 * test can make the operating system do on demand, so that one case uses a server that refuses.
 */
import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { listenErrorCode, probePort } from './port.js';

/** A server whose listen the operating system refuses with `code`. */
function refusingServer(code: string): Server {
  const server = createServer();
  server.listen = (() => {
    queueMicrotask(() => server.emit('error', Object.assign(new Error(`listen ${code}`), { code })));
    return server;
  }) as typeof server.listen;
  return server;
}

describe('probePort', () => {
  const open: Server[] = [];
  afterEach(() => {
    while (open.length) open.pop()?.close();
  });

  async function taken(): Promise<number> {
    const server = createServer();
    open.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return typeof address === 'object' && address ? address.port : 0;
  }

  it('finds a port nobody uses free, and leaves it free', async () => {
    const port = await taken();
    open.pop()?.close();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await probePort(port)).toBe('free');
    expect(await probePort(port)).toBe('free');
  });

  it('finds a port another program listens on in use', async () => {
    expect(await probePort(await taken())).toBe('in-use');
  });

  it('finds a port the computer refuses blocked', async () => {
    expect(await probePort(50_880, () => refusingServer('EACCES'))).toBe('blocked');
  });
});

describe('listenErrorCode', () => {
  it('tells a busy port from one the computer refuses', () => {
    expect(listenErrorCode('EADDRINUSE')).toBe('PORT_IN_USE');
    expect(listenErrorCode('EACCES')).toBe('PORT_BLOCKED');
    expect(listenErrorCode(undefined)).toBe('PORT_BLOCKED');
  });
});
