#!/usr/bin/env node
/**
 * gero-bridge: lets an AI assistant on this computer read your Gero wallet, read-only.
 *
 *   gero-bridge               the MCP server (your AI client starts this; stdio)
 *   gero-bridge pair [code]   store the pairing code shown once in Gero
 *   gero-bridge status | unpair [id] | --version
 *
 * stdout belongs to MCP: everything for people goes to stderr.
 */
import { createInterface } from 'node:readline/promises';
import { mcpMain } from './mcp.js';
import { listPairings, pairingDir, pairingFromCode, removePairing, savePairing } from './pairingStore.js';
import { portBlockedHint, probePort } from './port.js';
import { VERSION } from './version.js';

const PACKAGE = '@gerowallet/agent-bridge';
/** How an MCP client starts the bridge. On Windows a client cannot start npx directly: it goes through cmd. */
const START = `${process.platform === 'win32' ? 'cmd /c ' : ''}npx -y ${PACKAGE}@${VERSION}`;

const HELP = `gero-bridge ${VERSION}: let an AI assistant on this computer read your Gero wallet.

Setup (Claude Code, Cursor, any MCP client):
  1. In Gero: Settings → Advanced → AI assistant access → turn on → Pair an assistant
  2. npx -y ${PACKAGE}@${VERSION} pair          paste the code Gero shows
  3. claude mcp add gero -- ${START}
     (Cursor and other apps: add an MCP server with the command after the --)
Claude Desktop: install gero.mcpb and paste the code when it asks.

Commands:
  (none)            run the MCP server on stdio (your AI client starts this)
  pair [code]       store a pairing (asks for the code if not given)
  status            list the pairings stored on this computer
  unpair [id]       forget a pairing here (remove it in Gero too)
  --version
`;

function out(line = ''): void {
  process.stderr.write(`${line}\n`);
}

async function pair(codeArg: string | undefined): Promise<number> {
  let code = codeArg;
  if (!code) {
    out('Paste the code Gero showed (Settings → Advanced → AI assistant access → Pair an assistant).');
    out('Anyone with this code can read what you allowed until you remove the pairing in Gero.');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    code = await rl.question('Code: ');
    rl.close();
  }
  const pairing = pairingFromCode(code);
  if (!pairing) {
    out('That is not a Gero pairing code. It starts with gero1: and has four parts.');
    return 1;
  }
  // Found now, while the person is still at Gero's pairing window, and not at the first question.
  if (await probePort(pairing.port) === 'blocked') {
    out(portBlockedHint(pairing.port));
    out('Nothing was stored.');
    return 1;
  }
  const file = savePairing(pairing);
  out(`Paired as assistant ${pairing.pairingId}, port ${pairing.port}. Stored in ${file} (readable only by you).`);
  out('');
  out('Now add the bridge to your AI app, for example:');
  out(`  claude mcp add gero -- ${START}`);
  out('Gero drops a pairing nobody used within 10 minutes: start your AI app and ask it something now.');
  return 0;
}

function status(): number {
  out(`gero-bridge ${VERSION}`);
  const pairings = listPairings();
  if (!pairings.length) {
    out(`No pairing stored in ${pairingDir()}. Run: npx -y ${PACKAGE}@${VERSION} pair`);
    return 0;
  }
  out(`Pairings in ${pairingDir()} (the newest is used unless GERO_PAIRING_ID names another):`);
  for (const pairing of pairings) out(`  ${pairing.pairingId}  port ${pairing.port}`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case 'mcp':
      await mcpMain();
      return -1;
    case 'pair':
      return pair(rest[0]);
    case 'status':
      return status();
    case 'unpair': {
      const id = rest[0] ?? listPairings()[0]?.pairingId;
      if (!id || !removePairing(id)) {
        out('No such pairing here.');
        return 1;
      }
      out(`Pairing ${id} forgotten on this computer. Remove it in Gero too (Settings → Advanced → AI assistant access).`);
      return 0;
    }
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
    // The MCP server keeps running until its input closes.
    if (code >= 0) process.exit(code);
  },
  () => {
    out('gero-bridge failed.');
    process.exit(1);
  },
);
