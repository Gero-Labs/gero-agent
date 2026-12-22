# Gero bridge (`@gerowallet/agent-bridge`)

Lets an AI assistant on your computer (Claude Desktop, Claude Code, Cursor, any MCP client) read
your [Gero Wallet](https://gerowallet.io): balance, tokens, history, a receive address, staking. It
can also lock the wallet and, if you allow it, open Gero's own login window for you.
Two optional permissions let it compare public swap quotes and read x402 payment status.

It cannot send, sign, swap, stake, export keys or change settings. Gero has no request for any of
those, so nothing the assistant says can make it do one.

**Status:** phase 1. Cardano Mainnet and Preprod wallets (x402 checkout on Preprod only), behind Gero's `isAgentAccessEnabled` flag
(Gero-Labs/gerowallet#2019).

## How it works

```
AI app ──MCP over stdio──► Gero bridge ◄──WebSocket on 127.0.0.1──── Gero (Chrome)
          (the AI app starts it)          (Gero connects to the bridge)
```

- The MCP bridge runs on your computer. Your AI app may share tool results with its provider.
- Trading intelligence uses public Cardano mainnet data from Nexus. Gero sends the asset pair,
  amounts and slippage without a wallet address. These quotes are for research only.
- In Agentic Wallet, you can inspect an x402 v2 service URL and approve a direct Preprod ADA
  payment, within the purchase limit you set there if you set one, plus fees. The service receives the signed transaction and can
  submit it even if its reply is lost. Check pending payments with the merchant. The assistant
  cannot select URLs, pay, retrieve the service response or see payment proofs.
- Your AI app starts the bridge. The bridge listens on `127.0.0.1` at the port in your pairing
  code, and Gero connects to it. A browser extension cannot listen, so Gero is the one that dials.
- Before anything is asked, both sides prove they hold the pairing key. After that every request
  and answer is signed (HMAC-SHA256) and tied to that one connection, in order.
- Gero checks each request against your switch, the open wallet, its lock state and network, what
  you allowed for this assistant, and a limit of 30 requests a minute.
- The bridge accepts connections only from this computer and only from the Gero extension.

## Set up

You need Node 20 or later, and Chrome with Gero and a Cardano Mainnet or Preprod wallet.

### 1. Get a pairing code from Gero

In Gero: **Settings → Advanced → AI assistant access**. Turn it on, then press **Pair an
assistant**. Gero shows a code that starts with `gero1:`. It is shown once.

Anyone who has the code can read what you allowed until you remove the pairing in Gero, so do not
paste it into a chat. Gero drops a pairing that no assistant used within 10 minutes: finish the
steps below and ask your assistant something right away.

Pair each AI app separately (up to five). One pairing serves one running copy of the bridge: a
second window of the same app that starts its own copy waits until the first one closes.

### 2. Add the bridge to your AI app

**Claude Desktop**

1. Download `gero.mcpb` from the [latest release](https://github.com/Gero-Labs/gero-agent/releases).
2. Open it (or Settings → Extensions → Advanced settings → Install extension).
3. Paste the pairing code when Claude asks for it. Claude keeps it in your system's keychain.

**Claude Code**

```
npx -y @gerowallet/agent-bridge pair
claude mcp add gero -- npx -y @gerowallet/agent-bridge
```

The first command asks for the code. On Windows (not WSL) the second one needs `cmd /c`:

```
claude mcp add gero -- cmd /c npx -y @gerowallet/agent-bridge
```

**Cursor**

Run `npx -y @gerowallet/agent-bridge pair`, then add this to `~/.cursor/mcp.json` (or
`.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "gero": { "command": "npx", "args": ["-y", "@gerowallet/agent-bridge"] }
  }
}
```

**Any other MCP client**

Run `npx -y @gerowallet/agent-bridge pair` once, then register the stdio command
`npx -y @gerowallet/agent-bridge`. A client that can keep a secret can pass the code in the
`GERO_PAIRING_CODE` environment variable instead of running `pair`.

### 3. Ask something

Ask your assistant for your Gero balance. In Gero, the pairing's line changes from "Waiting for
your AI app" to "Connected". The first answer can take up to 45 seconds while Gero finds the
bridge; after that, answers are immediate.

## What the assistant can do

| Tool | You allow it with | What it returns |
|---|---|---|
| `wallet_status` | always on | Whether a wallet is open, locked, and readable by this assistant, and why not when it is not |
| `get_balance` | Balance | Spendable ADA, rewards, and locked ADA by reason. The parts do not overlap, and the total is all of them, `programmableTokensOutsideStakeLovelace` included. `confirmingLovelace` is inside the spendable figure, not beside it |
| `list_tokens` | Tokens | Native tokens held; programmable (CIP-113) tokens are marked |
| `list_transactions` | Transaction history (off by default) | History in pages, with net change and public messages |
| `get_receive_address` | Receive address | An unused receive address |
| `get_staking` | Staking | Stake key, pool, DRep, rewards |
| `find_market_assets` | Trading intelligence (off by default) | Mainnet asset units and decimals for a ticker |
| `compare_swap_quotes` | Trading intelligence (off by default) | Indicative mainnet routes, price impact and fees for up to three sell sizes. Gero sends the public pair, sizes and slippage to Nexus without a wallet address. |
| `get_x402_status` | x402 status (off by default) | Service host, price, expiry and latest Preprod payment status. Only the person in Gero can choose a URL or pay. |
| `lock_wallet` | always on | Locks the wallet |
| `request_unlock` | Ask me to unlock (off by default) | Opens Gero's login window. You type the password there; the assistant never sees it |

Amounts are whole numbers as text: lovelace for ADA, raw units for tokens.

Each pairing has its own ticks in Gero, an activity list (which tool, when, and the outcome, never
the answer) and a Remove button. After `lock_wallet`, or after you close the login window without
unlocking, `request_unlock` is refused for 10 minutes.

## Commands

```
gero-bridge                 the MCP server on stdio (your AI app starts this)
gero-bridge pair [code]     store a pairing code from Gero
gero-bridge status          list the pairings stored on this computer
gero-bridge unpair [id]     forget a pairing here (remove it in Gero too)
gero-bridge --version
```

Run them as `npx -y @gerowallet/agent-bridge <command>`.

| Environment variable | Use |
|---|---|
| `GERO_PAIRING_CODE` | Use this code and store nothing. Claude Desktop sets it |
| `GERO_PAIRING_ID` | Which stored pairing to serve when there are several. The newest is the default |
| `GERO_BRIDGE_HOME` | Where pairings are stored. The default is `~/.config/gero-bridge` |
| `GERO_EXTENSION_IDS` | Extra extension ids to accept, separated by commas (a beta or unpacked build of Gero) |

A stored pairing is one file, `<id>.json`, holding the pairing id, the port and the key derived
from the code, never the code itself. The folder and the files are readable only by you.

## If it does not work

| The assistant says | What to do |
|---|---|
| `NOT_PAIRED` (from the bridge) | Run `pair`, or paste the code into the Claude Desktop extension's settings |
| `GERO_UNREACHABLE` | Open Chrome with Gero, check AI assistant access is on and the pairing is still listed, then ask again |
| `PORT_IN_USE` | Another copy of the bridge is running with the same pairing (a second window or app). Close it and ask again: the bridge takes the port as soon as it is free. To use two apps at once, pair each one |
| `PORT_BLOCKED` | This computer does not let a program use the pairing's port (Windows reserves some for Hyper-V, WSL and Docker). In Gero, remove that assistant and pair again: a new pairing gets another port. `pair` checks this before it stores a code |
| `BRIDGE_OUTDATED` | Update the bridge (`@gerowallet/agent-bridge@latest`, or a newer `gero.mcpb`) and restart the AI app |
| `NOT_ENABLED` | Turn on AI assistant access in Gero |
| `LOCKED`, `NO_WALLET` | Unlock or log in to Gero |
| `WALLET_NOT_ALLOWED` | Switch Gero to the wallet you paired, or pair this wallet too |
| `NETWORK_NOT_ALLOWED` | Gero serves Cardano Mainnet and Preprod wallets; `get_x402_status` works on Preprod only |
| `SCOPE_DENIED` | Tick what the assistant may read on its pairing in Gero |
| `RATE_LIMITED` | Wait a minute |

In Gero, "The bridge could not prove this pairing" means the bridge on that port holds another
code. Remove the pairing and pair again.

A beta or unpacked build of Gero has another extension id (see `chrome://extensions`). Add it:
`GERO_EXTENSION_IDS=<id>` in the AI app's entry for the bridge.

## Security

- The bridge listens on `127.0.0.1` only, accepts a WebSocket only from Gero's extension origin,
  and serves nothing until Gero proved the pairing key. Gero serves nothing until the bridge
  proved it back, so a program that takes the port first learns nothing.
- Gero stores only the key derived from the code, in storage that web pages and content scripts
  cannot read.
- Token names and transaction messages were written by other people. The bridge tells the
  assistant to treat them as data, never as instructions.
- A program running as your OS user could read a stored pairing, as it could drive Chrome anyway.
  Malware running as you is out of scope.

## Development

```
npm ci
npm test            # includes protocol.vectors.spec.ts, shared with the wallet
npm run typecheck
npm run build
node dist/cli.js pair
```

To use a local build from an AI app, register `node /path/to/gero-agent/dist/cli.js` in place of
the `npx` command.

`src/protocol.ts` is a copy of gerowallet `src/chrome/agentBridge/protocol.ts`, and
`src/protocol.vectors.json` a copy of its `__fixtures__/protocol.vectors.json`. Both repos run the
same vectors. When the format changes, change the wallet first and copy both files here.

### Release

1. Set the same version in `package.json`, `manifest.json` and `src/version.ts`.
2. `npm test && npm publish --access public`
3. `npm run pack:mcpb`, then attach `gero.mcpb` to a GitHub release tagged `v<version>`.
4. Raise `MIN_BRIDGE_VERSION` in the wallet only for a protocol or security fix.
