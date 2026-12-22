# Contributing to the Gero bridge

Bug reports and pull requests are welcome. For a security problem, do not open an issue or a pull
request: follow [SECURITY.md](SECURITY.md).

## Development

You need Node.js 20 or later.

```
npm ci
npm test            # includes protocol.vectors.spec.ts, shared with the wallet
npm run typecheck
npm run build
node dist/cli.js pair
```

To use a local build from an AI app, register `node /path/to/gero-agent/dist/cli.js` in place of
the `npx` command.

## The protocol is the wallet's

`src/protocol.ts` is a copy of `src/chrome/agentBridge/protocol.ts` in
[Gero-Labs/gerowallet](https://github.com/Gero-Labs/gerowallet), and `src/protocol.vectors.json` a
copy of its `__fixtures__/protocol.vectors.json`. Both repositories run the same vectors. When the
format changes, change the wallet first and copy both files here.

## What customers read

`README.md` is the package's public page, `manifest.json` is what Claude Desktop shows, and the
hints in `src/` are what an assistant passes on. They must match the wallet as it is:
`src/customerText.spec.ts` fails when one sends people to a place Gero does not have.

## Release

1. Set the same version in `package.json`, `manifest.json` and `src/version.ts`.
2. `npm test`, then `npm publish` (the package is public by `publishConfig`).
3. `npm run pack:mcpb`, then attach `gero.mcpb` to a GitHub release tagged `v<version>`. The
   README's download link points at the latest release.
4. Raise `MIN_BRIDGE_VERSION` in the wallet only for a protocol or security fix.
