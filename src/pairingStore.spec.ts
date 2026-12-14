import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import vectors from './protocol.vectors.json' with { type: 'json' };
import { activePairing, listPairings, pairingFromCode, removePairing, savePairing } from './pairingStore.js';

describe('pairing store', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gero-bridge-'));
    process.env.GERO_BRIDGE_HOME = join(home, 'bridge');
  });
  afterEach(() => {
    delete process.env.GERO_BRIDGE_HOME;
    rmSync(home, { recursive: true, force: true });
  });

  it('keeps the derived key and port, never the code, in a private file', () => {
    const pairing = pairingFromCode(vectors.code)!;
    expect(pairing).toEqual({ pairingId: vectors.pairingId, port: vectors.port, keyHex: vectors.keyHex });
    const file = savePairing(pairing);
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(join(home, 'bridge')).mode & 0o777).toBe(0o700);
    }
    expect(listPairings()).toEqual([pairing]);
    expect(activePairing({})).toEqual(pairing);
    expect(activePairing({ GERO_PAIRING_ID: 'ffffffff' })).toBeNull();
    expect(removePairing(pairing.pairingId)).toBe(true);
    expect(listPairings()).toEqual([]);
  });

  it('takes the code from the environment without writing it', () => {
    expect(activePairing({ GERO_PAIRING_CODE: vectors.code })?.pairingId).toBe(vectors.pairingId);
    expect(listPairings()).toEqual([]);
    expect(pairingFromCode('not a code')).toBeNull();
    expect(removePairing('../etc')).toBe(false);
  });
});
