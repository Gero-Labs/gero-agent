/**
 * What the assistant can ask of proposals, and what it is told about them.
 *
 * `propose_send` asks Gero to prepare one payment; the wallet's owner approves it in Gero or on
 * their phone. The tool passes a recipient and an amount and nothing else, the assistant is told
 * that it cannot sign or send, and every refusal Gero can answer has a hint.
 */
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, ERROR_HINTS } from './mcp.js';

const ADDRESS = 'addr_test1vqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qv8fx3d';
const PROPOSAL_CODES = [
  'NOT_AVAILABLE', 'WALLET_NOT_SUPPORTED', 'BAD_RECIPIENT', 'AMOUNT_TOO_SMALL', 'INSUFFICIENT_FUNDS',
  'OWNER_LIMIT', 'PROPOSAL_PENDING', 'PROPOSAL_COOLDOWN', 'BUILD_FAILED', 'NO_PROPOSAL',
] as const;

describe('proposals', () => {
  const open: Array<{ close(): Promise<void> }> = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map(end => end.close()));
  });

  async function connect(answer: unknown = { ok: true, result: { proposalId: 'p1', status: 'awaiting_approval' } }) {
    const call = vi.fn(async () => answer as { ok: true; result: unknown });
    const server = createServer({ call });
    const client = new Client({ name: 'spec', version: '0.0.0' });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(far), client.connect(near)]);
    open.push(client, server);
    return { client, call };
  }

  it('rejects a payment with an unsupported memo before calling Gero', async () => {
    const { client, call } = await connect();
    const result = await client.callTool({
      name: 'propose_send', arguments: { to: ADDRESS, amount: '2000000', memo: 'invoice-12' },
    }).catch(() => ({ isError: true }));
    expect(call).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it('offers the two tools, and marks proposing as something that is not a read', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const propose = tools.find(tool => tool.name === 'propose_send');
    const status = tools.find(tool => tool.name === 'get_proposal_status');
    expect(propose?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    // Not a closed world: Gero's transaction service builds it, and an approved payment reaches a public network.
    expect(propose?.annotations?.openWorldHint).not.toBe(false);
    expect(status?.annotations).toMatchObject({ readOnlyHint: true });
    // A client is told that neither tool takes a field it does not name.
    expect(propose?.inputSchema).toMatchObject({ additionalProperties: false });
    expect(status?.inputSchema).toMatchObject({ additionalProperties: false });
  });

  it('asks Gero nothing for a status request with a field it does not know', async () => {
    const { client, call } = await connect();
    const result = await client.callTool({
      name: 'get_proposal_status', arguments: { proposalId: 'p1', wait: true },
    }).catch(() => ({ isError: true }));
    expect(call).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it('passes the recipient and the amount, and nothing else', async () => {
    const { client, call } = await connect();
    const result = await client.callTool({ name: 'propose_send', arguments: { to: ADDRESS, amount: '2000000' } });
    expect(result.isError).toBeFalsy();
    expect(call).toHaveBeenCalledWith('propose_send', { to: ADDRESS, amount: '2000000' });
    await client.callTool({ name: 'get_proposal_status', arguments: { proposalId: 'p1' } });
    expect(call).toHaveBeenLastCalledWith('get_proposal_status', { proposalId: 'p1' });
  });

  it('asks Gero nothing for an amount that is not whole units, or for anything beside the two fields', async () => {
    const { client, call } = await connect();
    for (const args of [{ to: ADDRESS, amount: '1.5' }, { to: ADDRESS, amount: 2000000 }, { to: ADDRESS }, { amount: '2000000' }]) {
      const result = await client.callTool({ name: 'propose_send', arguments: args }).catch(() => ({ isError: true }));
      expect(result.isError).toBe(true);
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('tells the assistant what it cannot do and how to behave', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const propose = tools.find(tool => tool.name === 'propose_send')?.description ?? '';
    const status = tools.find(tool => tool.name === 'get_proposal_status')?.description ?? '';
    // It never signs or sends: the owner does, one request at a time.
    expect(propose).toMatch(/cannot sign or send/);
    expect(propose).toMatch(/approve/);
    // The amount is in the smallest unit, as get_balance reports it.
    expect(propose).toContain('lovelace');
    // An address is used exactly as the person gave it.
    expect(propose).toMatch(/exactly as the person gave it/);
    // Never a second proposal for a payment whose outcome is not known.
    expect(status).toContain('uncertain');
    expect(status).toMatch(/do not propose (it|the payment) again/i);
    // A payment being sent is not called sent, and only a confirmed one is called paid.
    expect(status).toMatch(/submitting \([^)]*do not say it was sent/);
    expect(status).toMatch(/only this means it was paid/);
    // An unresolved payment stays unresolved, and counted, until the wallet's history decides.
    expect(status).toMatch(/stays uncertain until the wallet's own history/);
    expect(status).toMatch(/still counts against the person's limits/);
    // It is told what a payment cannot carry, and what Gero sends out to prepare one.
    expect(propose).toMatch(/no memo, note or reference/);
    expect(propose).toMatch(/Gero's transaction service, before the person answers/);
  });

  it('has a hint for every refusal, and none that reveals or probes the owner\'s limits', () => {
    for (const code of PROPOSAL_CODES) expect(ERROR_HINTS[code], code).toMatch(/\S/);
    expect(ERROR_HINTS.OWNER_LIMIT).toMatch(/do not try other amounts/i);
    expect(ERROR_HINTS.PROPOSAL_COOLDOWN).toMatch(/do not ask again/i);
  });

  // The assistant is told how long Gero makes it wait, so it can tell the person and try again
  // at the right time: a minute in the ordinary cases, ten only where Gero holds an app back.
  it('names the waits as Gero applies them', () => {
    const hint = ERROR_HINTS.PROPOSAL_COOLDOWN;
    expect(hint).toMatch(/a minute after an approval, after a request nobody answered, or after a rejection;/);
    expect(hint).toMatch(/ten minutes only after a payment the person's settings did not allow, or one Gero could not prepare/);
    expect(hint).not.toMatch(/second rejection|in a row|one rejection/);
    expect(hint).not.toMatch(/ten minutes after a rejection, an unanswered request/);
  });

  it('lists the tools where people read about the package, and no longer calls it read-only', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as { tools: Array<{ name: string }>; description: string; long_description: string };
    for (const name of ['propose_send', 'get_proposal_status']) {
      expect(readme).toContain('`' + name + '`');
      expect(manifest.tools.map(tool => tool.name)).toContain(name);
    }
    expect(readme).not.toMatch(/gerowallet\.io\), read-only\./);
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { description: string };
    expect(packageJson.description).not.toMatch(/read-only/i);
    // What a proposed payment sends out, before the owner answered, is said where people read about privacy.
    const leaves = readme.slice(readme.indexOf('## What leaves your computer'), readme.indexOf('## Commands'));
    expect(leaves).toMatch(/Payment requests/);
    expect(leaves).toMatch(/recipient, the amount, your change address and the unspent outputs/);
    expect(leaves).toMatch(/before you see the request/);
    expect(manifest.long_description).toMatch(/proposed payment, Gero sends the recipient/);
    expect(readme).toMatch(/cannot\*\* sign or send/);
    for (const textOf of [manifest.description, manifest.long_description]) expect(textOf).not.toMatch(/cannot (trade or pay|send, sign or approve)/);
  });
});
