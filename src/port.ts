/**
 * Whether this computer lets a program listen on a pairing's port.
 *
 * Gero draws the port from 49152 to 65535. Windows reserves blocks of that range (Hyper-V, WSL,
 * Docker, `netsh interface ipv4 show excludedportrange protocol=tcp`): a listen there fails with
 * EACCES for every program, until the next restart moves the blocks. That is not "another copy is
 * running" (EADDRINUSE) and not "Gero is not there": the person has to pair again for another port.
 */
import { createServer, type Server } from 'node:net';

export type ListenErrorCode = 'PORT_IN_USE' | 'PORT_BLOCKED';

/** What a failed listen means: the port is taken, or this computer refuses it. */
export function listenErrorCode(errno: string | undefined): ListenErrorCode {
  return errno === 'EADDRINUSE' ? 'PORT_IN_USE' : 'PORT_BLOCKED';
}

/** What to tell the person about a port this computer refuses. */
export function portBlockedHint(port: number, errno?: string): string {
  const refused = errno ? ` (${errno})` : '';
  return `This computer does not let a program listen on port ${port}${refused}. `
    + 'Windows reserves some ports for Hyper-V, WSL and Docker. In Gero, remove this assistant '
    + '(Settings → Advanced → AI assistant access) and pair again: a new pairing gets another port.';
}

export type PortState = 'free' | 'in-use' | 'blocked';

/** Listens on `127.0.0.1:<port>` for a moment and lets go. */
export function probePort(port: number, make: () => Server = createServer): Promise<PortState> {
  return new Promise((resolve) => {
    const server = make();
    server.once('error', (error: NodeJS.ErrnoException) => {
      resolve(listenErrorCode(error.code) === 'PORT_IN_USE' ? 'in-use' : 'blocked');
    });
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve('free'));
    });
  });
}
