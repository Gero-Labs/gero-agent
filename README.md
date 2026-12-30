# Gero bridge

Connect an AI assistant on your computer to your [Gero Wallet](https://gerowallet.io). It reads what
you allow, and it can propose a payment that only you can approve.

With the bridge, an assistant such as Claude Desktop, Claude Code or Cursor can answer questions
about your wallet: balance, tokens, history, a receive address and staking. It can also lock the
wallet and, if you allow it, open Gero's own login window for you. Two optional permissions let it
compare public swap quotes and read the status of an x402 payment.

It **cannot** sign or send anything, swap, stake, export keys or change settings. The connection has
no command for any of those, so nothing an assistant says can make Gero do one. With a permission
that is off until you turn it on, it can ask Gero to prepare one payment. Gero builds it, shows you
the address and the amount, and nothing is sent unless you approve it in Gero or on your paired
phone.

The npm package is `@gerowallet/agent-bridge`.

## What you need

- **Gero Wallet in Chrome, with Agentic Wallet in its menu.** Agentic Wallet is being rolled out.
  If your Gero has no such entry yet, your version does not have it.
- **A Cardano wallet**, on Mainnet or a test network. Gero lists the networks it serves under Settings, Advanced, AI assistant access.
- **Node.js 20 or later.**
- **An AI app that supports MCP**: Claude Desktop, Claude Code, Cursor, or another one.

## How it works

```
AI app ──MCP over stdio──► Gero bridge ◄──WebSocket on 127.0.0.1──── Gero (Chrome)
          (the AI app starts it)          (Gero connects to the bridge)
```

- The bridge runs on your computer. Your AI app starts it, and Gero connects to it on
  `127.0.0.1`, at the port in your pairing code. No Gero server sits in between.
- Before anything is asked, both sides prove they hold the pairing key. After that every request
  and answer is signed (HMAC-SHA256) and tied to that one connection, in order.
- Gero checks each request against your switch, the open wallet, whether it is locked, its
  network, what you allowed for this assistant, and a limit of 30 requests a minute.
- The bridge accepts connections only from this computer and only from the Gero extension.

## Set up

### 1. Get a pairing code from Gero

In Gero, open **Agentic Wallet** from the menu. Turn **MCP access** on, then press **Pair app**.
Gero shows a code that starts with `gero1:`. It is shown once.

Anyone who has the code can read what you allowed until you remove the pairing in Gero, so do not
paste it into a chat. Gero drops a pairing that no assistant used within 10 minutes: finish the
steps below and ask your assistant something right away.

Pair each AI app separately (up to five). One pairing serves one running copy of the bridge: a
second window of the same app that starts its own copy waits until the first one closes.

### 2. Add the bridge to your AI app

**Claude Desktop**

1. Download `gero.mcpb` from the [latest release](https://github.com/Gero-Labs/gero-agent/releases/latest).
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

Each pairing has its own permissions in Gero, on the Agentic Wallet page under **Paired apps**.
You can change them or remove the pairing at any time.

| Tool | You allow it with | What it returns |
|---|---|---|
| `wallet_status` | always on | Whether a wallet is open, locked, and readable by this assistant, and why not when it is not |
| `get_balance` | Balance | Spendable ADA, rewards, and locked ADA by reason. The parts do not overlap, and the total is all of them, `programmableTokensOutsideStakeLovelace` included. `confirmingLovelace` is inside the spendable figure, not beside it |
| `list_tokens` | Tokens | Native tokens held; programmable (CIP-113) tokens are marked |
| `list_transactions` | Transaction history (off by default) | History in pages, with net change and public messages |
| `get_receive_address` | Receive address | An unused receive address |
| `get_staking` | Staking | Stake key, pool, DRep, rewards |
| `find_market_assets` | Trading intelligence (off by default) | Mainnet asset units and decimals for a ticker |
| `compare_swap_quotes` | Trading intelligence (off by default) | Indicative mainnet routes, price impact and fees for up to three sell sizes. For research only: nothing is traded |
| `get_x402_status` | x402 offers and payment status (off by default) | Service host, price, expiry and the status of your latest payment, on the wallet's network |
| `propose_send` | Propose payments (off by default) | Asks Gero to prepare one ADA payment to one address. You approve or reject it in Gero or on your paired phone |
| `get_proposal_status` | Propose payments (off by default) | Whether the payment waits for you, was sent, confirmed, rejected or expired, and its transaction id once sent |
| `lock_wallet` | always on | Locks the wallet |
| `request_unlock` | Ask me to unlock (off by default) | Opens Gero's login window. You type the password there; the assistant never sees it |

Amounts are whole numbers as text: lovelace for ADA, raw units for tokens.

Gero keeps an activity list for each pairing: which tool, when, and the outcome, never the answer.
After `lock_wallet`, or after you close the login window without unlocking, `request_unlock` is
refused for 10 minutes.

**About x402.** x402 is a way for a web service to ask for a small payment before it answers. In
Agentic Wallet you can check such a service and pay it yourself, within the purchase limit you set
there if you set one. On a Mainnet wallet that is a payment in real ADA; on a test network it is test ADA. The assistant can read the status only. It cannot choose a
service, pay, fetch what you bought or see a payment proof.

### Payments you approve

Payment proposals are being rolled out: your Gero has them when Agentic Wallet shows a Payments
tab. They work with a Cardano wallet you open with a spending password or a passkey. A passkey
wallet approves on your phone, so pair it first under Remote signing in Gero.

- The assistant gives Gero an address and an amount, never a transaction. Gero builds the payment
  and shows you the full address, the amount and the fee, marked as an assistant's request.
- You approve with your spending password in Gero, or on your phone if you use remote signing.
  A passkey wallet has no spending password, so its requests are approved on your phone.
  You have about ten minutes; after a rejection the assistant must wait before it can ask again.
- Gero has no built-in limit. On the Payments tab you can set the most per payment, the most per
  24 hours and a list of allowed recipients. The assistant is not told your limits.
- A second permission sends a request straight to your phone when it is for an address on your
  list of allowed recipients; any other opens in Gero first. Your phone shows it as coming from
  your computer: it does not say that an assistant asked, and it shortens the address. You still
  approve each request.
- Locking Gero, switching MCP access off or taking the permission away ends a request that is
  still waiting.

## What leaves your computer

- **Answers go to your AI app.** It may send them to its provider, like anything else in a
  conversation.
- **Swap quotes.** Gero sends the token pair, the amounts and the slippage to Gero's market data
  service. No wallet address goes with them.
- **Payment requests.** When an assistant proposes a payment, Gero asks its own transaction
  service to build it, as it does for a payment you start yourself. That request carries the
  recipient, the amount, your change address and the unspent outputs the payment may use, with
  their addresses. It is sent before you see the request, so also for one you then reject or
  never answer. A request you approve on your phone goes to it through Gero's relay, as "Sign on
  another device" does, and an approved payment goes to the network like any other.
- **Nothing else.** The bridge itself listens only on `127.0.0.1` and talks only to the Gero
  extension.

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
| `GERO_BRIDGE_HOME` | Where pairings are stored. The default is `.config/gero-bridge` in your home folder |
| `GERO_EXTENSION_IDS` | Extra extension ids to accept, separated by commas (a beta or unpacked build of Gero) |

A stored pairing is one file, `<id>.json`, holding the pairing id, the port and the key derived
from the code, never the code itself. On macOS and Linux the folder and the files are readable
only by you.

## If it does not work

| The assistant says | What to do |
|---|---|
| `NOT_PAIRED` (from the bridge) | Run `pair`, or paste the code into the Claude Desktop extension's settings |
| `GERO_UNREACHABLE` | Open Chrome with Gero, check that MCP access is on in Agentic Wallet and the pairing is still listed, then ask again |
| `PORT_IN_USE` | Another copy of the bridge is running with the same pairing (a second window or app). Close it and ask again: the bridge takes the port as soon as it is free. To use two apps at once, pair each one |
| `PORT_BLOCKED` | This computer does not let a program use the pairing's port (Windows reserves some for Hyper-V, WSL and Docker). In Gero, remove that pairing and pair again: a new pairing gets another port. `pair` checks this before it stores a code |
| `BRIDGE_OUTDATED` | Update the bridge (`@gerowallet/agent-bridge@latest`, or a newer `gero.mcpb`) and restart the AI app |
| `NOT_ENABLED` | Turn on MCP access in Gero's Agentic Wallet |
| `LOCKED`, `NO_WALLET` | Unlock or log in to Gero |
| `WALLET_NOT_ALLOWED` | Switch Gero to the wallet you paired, or pair this wallet too |
| `NETWORK_NOT_ALLOWED` | Gero does not serve the open wallet's network. Its settings list the ones it does |
| `SCOPE_DENIED` | Allow it for this pairing in Gero's Agentic Wallet, under Paired apps |
| `RATE_LIMITED` | Wait a minute |
| `NOT_AVAILABLE` | Your Gero has no payment proposals yet |
| `OWNER_LIMIT` | Your own limits on the Payments tab do not allow this payment |
| `PROPOSAL_PENDING`, `PROPOSAL_COOLDOWN` | One request is still open, or the assistant must wait: a minute after you approved one, left one unanswered or rejected one; ten minutes only after your limits refused one, or Gero could not prepare one |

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

To report a vulnerability, please do not open a public issue. See [SECURITY.md](SECURITY.md).

## Help

- **Questions and bugs:** open an [issue](https://github.com/Gero-Labs/gero-agent/issues).
  Never post a pairing code, a recovery phrase or a password.
- **Email:** support@gerowallet.io

## Contributing

The bridge is open source under the [Apache-2.0](LICENSE) license. To build it, run its tests or
cut a release, see [CONTRIBUTING.md](CONTRIBUTING.md).
