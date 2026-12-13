/**
 * `gero-agent install`: registers the native-messaging host so Chrome can start `gero-agent host`
 * when Gero asks for it, and only for Gero's extension id.
 *
 * Writes a small launcher in the agent folder (Chrome needs one executable path) and the host
 * manifest into each installed Chromium browser's `NativeMessagingHosts` folder (macOS, Linux), or
 * the registry under HKCU (Windows).
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentDir, ensureAgentDir, HOST_NAME } from './paths.js';

/** Gero Wallet on the Chrome Web Store. Add others (beta, unpacked) with --extension-id. */
export const GERO_EXTENSION_ID = 'bgpipimickeadkjlklgciifhnalhdjhe';
const EXTENSION_ID = /^[a-p]{32}$/;

export function isExtensionId(value: string): boolean {
  return EXTENSION_ID.test(value);
}

/** Profile roots of Chromium browsers, per OS. The manifest goes in `<root>/NativeMessagingHosts`. */
export function browserRoots(platform: NodeJS.Platform = process.platform, home = homedir()): string[] {
  if (platform === 'darwin') {
    const base = join(home, 'Library', 'Application Support');
    return ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Dev', 'Google/Chrome Canary', 'Chromium', 'BraveSoftware/Brave-Browser', 'Microsoft Edge', 'Vivaldi']
      .map(name => join(base, ...name.split('/')));
  }
  if (platform === 'linux') {
    const base = join(home, '.config');
    return ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'chromium', 'BraveSoftware/Brave-Browser', 'microsoft-edge', 'vivaldi']
      .map(name => join(base, ...name.split('/')));
  }
  return [];
}

const WINDOWS_KEYS = ['Google\\Chrome', 'Microsoft\\Edge', 'BraveSoftware\\Brave-Browser', 'Chromium'];

export function hostManifest(launcher: string, extensionIds: readonly string[]): Record<string, unknown> {
  return {
    name: HOST_NAME,
    description: 'Gero Wallet AI assistant connector (gero-agent)',
    path: launcher,
    type: 'stdio',
    allowed_origins: extensionIds.map(id => `chrome-extension://${id}/`),
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Path of the built CLI (dist/cli.js) next to this module. */
export function cliPath(): string {
  return fileURLToPath(new URL('./cli.js', import.meta.url));
}

function writeLauncher(): string {
  const dir = ensureAgentDir();
  if (process.platform === 'win32') {
    const launcher = join(dir, 'gero-agent-host.bat');
    writeFileSync(launcher, `@echo off\r\n"${process.execPath}" "${cliPath()}" host %*\r\n`);
    return launcher;
  }
  const launcher = join(dir, 'gero-agent-host');
  writeFileSync(launcher, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(cliPath())} host "$@"\n`, { mode: 0o700 });
  chmodSync(launcher, 0o700);
  return launcher;
}

export interface InstallResult {
  launcher: string;
  manifests: string[];
  registryKeys: string[];
}

export function install(extensionIds: readonly string[]): InstallResult {
  const ids = [...new Set(extensionIds)];
  for (const id of ids) if (!isExtensionId(id)) throw new Error(`not an extension id: ${id}`);
  const launcher = writeLauncher();
  const manifest = `${JSON.stringify(hostManifest(launcher, ids), null, 2)}\n`;
  const manifests: string[] = [];
  const registryKeys: string[] = [];

  if (process.platform === 'win32') {
    const file = join(agentDir(), `${HOST_NAME}.json`);
    writeFileSync(file, manifest);
    manifests.push(file);
    for (const browser of WINDOWS_KEYS) {
      const key = `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${HOST_NAME}`;
      execFileSync('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', file, '/f'], { stdio: 'ignore' });
      registryKeys.push(key);
    }
    return { launcher, manifests, registryKeys };
  }

  for (const root of browserRoots()) {
    if (!existsSync(root)) continue;
    const dir = join(root, 'NativeMessagingHosts');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${HOST_NAME}.json`);
    writeFileSync(file, manifest);
    manifests.push(file);
  }
  return { launcher, manifests, registryKeys };
}

export function uninstall(): string[] {
  const removed: string[] = [];
  if (process.platform === 'win32') {
    for (const browser of WINDOWS_KEYS) {
      try {
        execFileSync('reg', ['delete', `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${HOST_NAME}`, '/f'], { stdio: 'ignore' });
        removed.push(browser);
      } catch {
        // not registered for this browser
      }
    }
  } else {
    for (const root of browserRoots()) {
      const file = join(root, 'NativeMessagingHosts', `${HOST_NAME}.json`);
      if (existsSync(file)) {
        rmSync(file);
        removed.push(file);
      }
    }
  }
  for (const name of ['gero-agent-host', 'gero-agent-host.bat', `${HOST_NAME}.json`]) {
    const file = join(agentDir(), name);
    if (existsSync(file)) {
      rmSync(file);
      removed.push(file);
    }
  }
  return removed;
}

/** Installed manifests, for `status`. */
export function installedManifests(): string[] {
  if (process.platform === 'win32') {
    const file = join(agentDir(), `${HOST_NAME}.json`);
    return existsSync(file) ? [file] : [];
  }
  return browserRoots().map(root => join(root, 'NativeMessagingHosts', `${HOST_NAME}.json`)).filter(file => existsSync(file));
}
