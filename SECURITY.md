# Security policy

The Gero bridge connects an AI assistant to a wallet. It can only read, but what it reads is
private, so we treat a way around its checks as a security problem.

## Reporting a vulnerability

**Please do not open a public issue, pull request or discussion for a vulnerability.**

Report it privately through GitHub's security advisories:

- **[Report a vulnerability](https://github.com/Gero-Labs/gero-agent/security/advisories/new)**.
  This opens a private advisory that only you and the maintainers can see.
- **Email fallback:** if the advisory page is unavailable, email **support@gerowallet.io** with
  `SECURITY` in the subject and the same details.

Please include what you found and its impact, the steps to reproduce it, and the versions of the
bridge, Gero Wallet, your AI app and your operating system. Never include a pairing code, a
recovery phrase, a private key or a password.

## In scope

- Reading a wallet without a pairing, or reading more than a pairing allows.
- Getting the bridge to accept a connection that is not Gero's, or Gero to serve a bridge that
  does not hold the pairing key.
- Getting an assistant to do anything other than read, lock, or ask for the login window.
- Leaking a pairing code or key.

A program that already runs as your operating system user is out of scope: it can read a stored
pairing, as it could drive Chrome anyway.

A problem in Gero Wallet itself belongs in the wallet's policy:
[Gero-Labs/gerowallet](https://github.com/Gero-Labs/gerowallet/security/policy).
