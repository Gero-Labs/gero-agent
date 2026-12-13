/**
 * The pairing: its id and the MAC key derived from the code (never the code itself).
 *
 * Kept in the OS keychain (macOS Keychain, Windows Credential Manager, the Secret Service on Linux).
 * Where none answers, in `pairing.json` inside the private agent folder, file mode 0600, with a
 * warning: any process running as this user can read it, as it could drive Chrome anyway.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Entry } from '@napi-rs/keyring';
import { agentDir, ensureAgentDir } from './paths.js';
import { isPairingId } from './protocol.js';

const SERVICE = 'gero-agent';
const ACCOUNT = 'pairing';

export interface StoredPairing {
  pairingId: string;
  keyHex: string;
}

export type PairingLocation = 'keychain' | 'file';

function parse(text: string | null | undefined): StoredPairing | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<StoredPairing>;
    if (isPairingId(value.pairingId) && typeof value.keyHex === 'string' && /^[0-9a-f]{64}$/.test(value.keyHex)) {
      return { pairingId: value.pairingId, keyHex: value.keyHex };
    }
  } catch {
    // unreadable: treated as not paired
  }
  return null;
}

function filePath(): string {
  return join(agentDir(), 'pairing.json');
}

function entry(): Entry {
  return new Entry(SERVICE, ACCOUNT);
}

export function loadPairing(): StoredPairing | null {
  try {
    const fromKeychain = parse(entry().getPassword());
    if (fromKeychain) return fromKeychain;
  } catch {
    // no keychain here: fall through to the file
  }
  return existsSync(filePath()) ? parse(readFileSync(filePath(), 'utf8')) : null;
}

export function savePairing(pairing: StoredPairing): PairingLocation {
  const text = JSON.stringify(pairing);
  try {
    entry().setPassword(text);
    rmSync(filePath(), { force: true });
    return 'keychain';
  } catch {
    ensureAgentDir();
    writeFileSync(filePath(), text, { mode: 0o600 });
    return 'file';
  }
}

export function clearPairing(): void {
  try {
    entry().deletePassword();
  } catch {
    // nothing stored there
  }
  rmSync(filePath(), { force: true });
}
