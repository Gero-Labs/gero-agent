/**
 * Where gero-agent keeps its files. Everything lives in one folder only this OS user can open
 * (0700): the socket `host` and `mcp` meet on, the native-messaging launcher, and the pairing file
 * when the OS keychain is not available.
 */
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

export const HOST_NAME = 'io.gerowallet.agent';

export function agentDir(): string {
  return process.env.GERO_AGENT_HOME ?? join(homedir(), '.gero-agent');
}

/** Creates the folder if needed and makes it private to this user. */
export function ensureAgentDir(): string {
  const dir = agentDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(dir, 0o700);
  return dir;
}

/** The local socket between `host` (started by Chrome) and `mcp` (started by the AI client). */
export function socketPath(): string {
  if (process.platform === 'win32') {
    const user = userInfo().username.replace(/[^A-Za-z0-9_-]/g, '_');
    return `\\\\.\\pipe\\gero-agent-${user}`;
  }
  return join(agentDir(), 'agent.sock');
}
