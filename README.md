# gero-agent

Lets an AI assistant on this computer (Claude Desktop, Claude Code, any MCP client) read your
[Gero Wallet](https://gerowallet.io): balance, tokens, history, a receive address, staking. It can
also lock the wallet, and, if you allow it, open Gero's own login window for you.

It cannot send, sign, swap, stake, export keys or change settings. Gero refuses anything else.

**Status:** phase 1, Cardano Preprod only, behind Gero's `isAgentAccessEnabled` flag
(Gero-Labs/gerowallet#2019).

## How it works

```
AI client ──stdio/MCP──► gero-agent mcp ──local socket──► gero-agent host ──native messaging──► Gero (Chrome)
```

- `gero-agent host` is started by Chrome when Gero connects (`io.gerowallet.agent`). It relays
  bytes and holds no key.
- `gero-agent mcp` is started by your AI client. It signs each request with the pairing key and
  checks the signature on every answer.
- Every request is HMAC-SHA256 signed with a key derived from the pairing code, bound to a session
  Gero starts on each connection, with strictly increasing sequence numbers. Gero checks it, then
  checks the switch, the wallet, lock state, network, the scopes you granted and a rate limit.
- The socket lives in `~/.gero-agent` (mode 0700). The pairing key is kept in the OS keychain, or
  in `~/.gero-agent/pairing.json` (0600) where none is available.

A process running as your OS user could read the key, as it could drive Chrome anyway: same-user
malware is out of scope.

## Setup

Requires Node 20+ and Chrome (or Brave, Edge, Chromium, Vivaldi) with Gero.

```bash
npm install -g gero-agent        # or: npm install && npm run build && npm link
gero-agent install
```

`install` registers the host for Gero's Chrome Web Store id. For a beta or unpacked build add
`--extension-id <id>` (repeatable). It prints the MCP config to add to your client:

```json
{
  "mcpServers": {
    "gero-wallet": { "command": "/path/to/node", "args": ["/path/to/gero-agent/dist/cli.js", "mcp"] }
  }
}
```

Claude Code: `claude mcp add gero-wallet -- gero-agent mcp`.

Then, in Gero: **Settings → Advanced → AI assistant access**. Turn it on, allow native messaging,
choose what the assistant may see, and press **Pair an assistant**. Within 10 minutes:

```bash
gero-agent pair
```

and paste the code. The code is shown once; Gero keeps only the derived key.

## Tools

| Tool | Needs | What |
|---|---|---|
| `wallet_status` | nothing | Is a wallet open, locked, and readable by this assistant |
| `get_balance` | balance | Spendable ADA, rewards, locked ADA by reason |
| `list_tokens` | tokens | Native tokens held |
| `list_transactions` | history (off by default) | Paged history with net change and public messages |
| `get_receive_address` | address | An unused receive address |
| `get_staking` | staking | Stake key, pool, DRep, rewards |
| `lock_wallet` | nothing | Locks the wallet |
| `request_unlock` | unlock (off by default) | Opens Gero's login window; you type the password there |

Amounts are integer strings in lovelace or raw token units.

## Commands

```
gero-agent install [--extension-id <id>]...
gero-agent pair [code]
gero-agent status
gero-agent unpair       # also remove the pairing in Gero
gero-agent uninstall
```

## Development

```bash
npm install
npm test            # includes protocol.vectors.spec.ts, shared with the wallet
npm run typecheck
npm run build
```

`src/protocol.ts` is a copy of gerowallet `src/chrome/agentBridge/protocol.ts`. Both repos run the
same `protocol.vectors.json`; regenerate it with `npx tsx scripts/make-vectors.ts` and copy it to
gerowallet `src/chrome/agentBridge/__fixtures__/` when the format changes.
