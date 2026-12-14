/**
 * Pairings on this computer: one file per pairing, `<id>.json`, holding the pairing id, the port
 * the bridge listens on and the MAC key derived from the code (never the code itself).
 *
 * The folder is `~/.config/gero-bridge` (or `GERO_BRIDGE_HOME`), mode 0700; each file is 0600. Any
 * process running as this user can read it, as it could drive Chrome anyway: same-user malware is
 * out of scope (spec, section 8).
 *
 * The Claude Desktop extension passes the code in `GERO_PAIRING_CODE` instead (Claude Desktop keeps
 * it in the OS keychain); then nothing is written here.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { deriveMacKey, isAgentPort, isPairingId, parsePairingCode, toHex } from './protocol.js';

export interface StoredPairing {
  pairingId: string;
  port: number;
  keyHex: string;
}

export function pairingDir(): string {
  return process.env.GERO_BRIDGE_HOME ?? join(homedir(), '.config', 'gero-bridge');
}

function ensureDir(): string {
  const dir = pairingDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(dir, 0o700);
  return dir;
}

function parse(text: string): StoredPairing | null {
  try {
    const value = JSON.parse(text) as Partial<StoredPairing>;
    if (isPairingId(value.pairingId) && isAgentPort(value.port) && typeof value.keyHex === 'string' && /^[0-9a-f]{64}$/.test(value.keyHex)) {
      return { pairingId: value.pairingId, port: value.port, keyHex: value.keyHex };
    }
  } catch {
    // unreadable: not a pairing
  }
  return null;
}

/** Reads a code into what the bridge keeps; the secret is wiped once the key is derived. */
export function pairingFromCode(code: string): StoredPairing | null {
  const parsed = parsePairingCode(code);
  if (!parsed) return null;
  const key = deriveMacKey(parsed.secret, parsed.pairingId);
  parsed.secret.fill(0);
  const pairing = { pairingId: parsed.pairingId, port: parsed.port, keyHex: toHex(key) };
  key.fill(0);
  return pairing;
}

export function savePairing(pairing: StoredPairing): string {
  const file = join(ensureDir(), `${pairing.pairingId}.json`);
  writeFileSync(file, JSON.stringify(pairing), { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(file, 0o600);
  return file;
}

/** Newest first. */
export function listPairings(): StoredPairing[] {
  const dir = pairingDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(name => /^[0-9a-f]{8}\.json$/.test(name))
    .map(name => ({ file: join(dir, name), pairing: parse(readFileSync(join(dir, name), 'utf8')) }))
    .filter((entry): entry is { file: string; pairing: StoredPairing } => entry.pairing !== null && `${entry.pairing.pairingId}.json` === entry.file.slice(-13))
    .sort((a, b) => statSync(b.file).mtimeMs - statSync(a.file).mtimeMs)
    .map(entry => entry.pairing);
}

export function removePairing(pairingId: string): boolean {
  if (!isPairingId(pairingId)) return false;
  const file = join(pairingDir(), `${pairingId}.json`);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

/**
 * The pairing this bridge serves: the code in `GERO_PAIRING_CODE`, else the one named by
 * `GERO_PAIRING_ID`, else the newest stored one.
 */
export function activePairing(env: NodeJS.ProcessEnv = process.env): StoredPairing | null {
  if (env.GERO_PAIRING_CODE) return pairingFromCode(env.GERO_PAIRING_CODE);
  const all = listPairings();
  if (env.GERO_PAIRING_ID) return all.find(p => p.pairingId === env.GERO_PAIRING_ID?.toLowerCase()) ?? null;
  return all[0] ?? null;
}
