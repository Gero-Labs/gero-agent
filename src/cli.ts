#!/usr/bin/env node
/**
 * gero-agent: connects an AI assistant on this computer to Gero Wallet, read-only.
 *
 *   gero-agent install [--extension-id <id>]...   register the native-messaging host with Chrome
 *   gero-agent pair [code]                         store the pairing code shown once in Gero
 *   gero-agent mcp                                 the MCP server (your AI client starts this)
 *   gero-agent host                                the relay (Chrome starts this)
 *   gero-agent status | unpair | uninstall
 */
import { createInterface } from 'node:readline/promises';
import { clearPairing, loadPairing, savePairing } from './keystore.js';
import { cliPath, GERO_EXTENSION_ID, install, installedManifests, isExtensionId, uninstall } from './install.js';
import { hostMain } from './host.js';
import { ERROR_HINTS, mcpMain, VERSION } from './mcp.js';
import { socketPath } from './paths.js';
import { deriveMacKey, parsePairingCode, toHex, type AgentErrorCode } from './protocol.js';
import { LinkError, WalletLink } from './walletLink.js';

const HELP = `gero-agent ${VERSION}: let an AI assistant on this computer read your Gero wallet.

Setup:
  1. gero-agent install          let Chrome start the connector for Gero
  2. In Gero: Settings → Advanced → AI assistant access → turn on, Allow, Pair an assistant
  3. gero-agent pair             paste the code Gero shows (within 10 minutes)
  4. Add the MCP server to your AI client (printed by install)

Commands:
  install [--extension-id <id>]  also allow another Gero build (beta, unpacked); repeatable
  pair [code]                    store a pairing (asks for the code if not given)
  status                         show pairing, install and whether Gero answers
  unpair                         forget the pairing on this computer (also remove it in Gero)
  uninstall                      remove what install wrote
  mcp                            run the MCP server on stdio (your AI client starts this)
  host                           run the native-messaging relay (Chrome starts this)
`;

function out(line = ''): void {
  process.stderr.write(`${line}\n`);
}

function mcpConfig(): string {
  return JSON.stringify({ mcpServers: { 'gero-wallet': { command: process.execPath, args: [cliPath(), 'mcp'] } } }, null, 2);
}

async function askWallet(method: string): Promise<string> {
  const link = new WalletLink({ socket: socketPath(), pairing: loadPairing, helloWaitMs: 3_000, answerWaitMs: 10_000 });
  try {
    const answer = await link.call(method);
    if (answer.ok) return JSON.stringify(answer.result);
    return `${answer.code}: ${ERROR_HINTS[answer.code as AgentErrorCode] ?? ''}`;
  } catch (error) {
    return error instanceof LinkError ? `${error.code}: ${error.message}` : 'gero-agent could not reach Gero.';
  } finally {
    link.close();
  }
}

async function pair(codeArg: string | undefined): Promise<number> {
  let code = codeArg;
  if (!code) {
    out('Paste the code Gero showed (Settings → Advanced → AI assistant access → Pair an assistant).');
    out('Anyone with this code can read your wallet until you remove the pairing in Gero.');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    code = await rl.question('Code: ');
    rl.close();
  }
  const parsed = parsePairingCode(code);
  if (!parsed) {
    out('That is not a Gero pairing code. It looks like 3f9a01bc.abcdefghijklmnopqrstuvwxyz.');
    return 1;
  }
  const key = deriveMacKey(parsed.secret, parsed.pairingId);
  parsed.secret.fill(0);
  const where = savePairing({ pairingId: parsed.pairingId, keyHex: toHex(key) });
  key.fill(0);
  out(where === 'keychain'
    ? `Paired as assistant ${parsed.pairingId}. The key is in your OS keychain.`
    : `Paired as assistant ${parsed.pairingId}. No OS keychain answered, so the key is in ${socketPath().replace(/agent\.sock$/, 'pairing.json')} (readable only by you).`);
  // The wallet drops a pairing nobody used within 10 minutes: use it now if Gero is open.
  out(`Checking with Gero: ${await askWallet('wallet_status')}`);
  return 0;
}

async function status(): Promise<number> {
  const pairing = loadPairing();
  out(`gero-agent ${VERSION}`);
  out(`Pairing: ${pairing ? `assistant ${pairing.pairingId}` : 'none (run gero-agent pair)'}`);
  const manifests = installedManifests();
  out(`Installed for: ${manifests.length ? '' : 'no browser (run gero-agent install)'}`);
  for (const file of manifests) out(`  ${file}`);
  if (pairing) out(`Gero: ${await askWallet('wallet_status')}`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case 'mcp':
      await mcpMain();
      return -1;
    case 'host':
      await hostMain();
      return -1;
    case 'pair':
      return pair(rest[0]);
    case 'install': {
      const ids = [GERO_EXTENSION_ID];
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--extension-id' && rest[i + 1]) {
          const id = rest[++i]!;
          if (!isExtensionId(id)) {
            out(`Not an extension id: ${id}`);
            return 1;
          }
          ids.push(id);
        } else {
          out(`Unknown option: ${rest[i]}`);
          return 1;
        }
      }
      const result = install(ids);
      out(`Launcher: ${result.launcher}`);
      for (const file of result.manifests) out(`Registered: ${file}`);
      for (const key of result.registryKeys) out(`Registered: ${key}`);
      if (!result.manifests.length && !result.registryKeys.length) out('No Chromium browser found to register with.');
      out('\nAdd this to your AI client\'s MCP servers (Claude Desktop: claude_desktop_config.json):');
      out(mcpConfig());
      out('\nRestart Chrome, then turn on AI assistant access in Gero and run: gero-agent pair');
      return 0;
    }
    case 'status':
      return status();
    case 'unpair':
      clearPairing();
      out('Pairing forgotten on this computer. Remove it in Gero too (Settings → Advanced → AI assistant access).');
      return 0;
    case 'uninstall':
      for (const file of uninstall()) out(`Removed: ${file}`);
      return 0;
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      out(HELP);
      return 0;
    case '--version':
      out(VERSION);
      return 0;
    default:
      out(`Unknown command: ${command}\n`);
      out(HELP);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    // mcp and host keep running until their input closes.
    if (code >= 0) process.exit(code);
  },
  () => {
    out('gero-agent failed.');
    process.exit(1);
  },
);
