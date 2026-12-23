/**
 * What the assistant is told about `get_balance`.
 *
 * The wallet returns the figures; the tool's description is the only place the assistant learns
 * which of them make up the wallet's total. A figure left out of that sum is ADA the assistant
 * reports as not held, and one named twice is ADA it invents.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, ERROR_HINTS } from './mcp.js';

/** A `get_balance` answer as the wallet builds it (`reads.ts` there): 18 ADA held in all. */
const BALANCE = {
  spendableLovelace: '10000000',
  /** Inside spendableLovelace, never beside it. */
  confirmingLovelace: '2000000',
  withdrawableRewardsLovelace: '1000000',
  lockedLovelace: { programmableTokens: '1000000', marketListings: '1000000', stakedInDapps: '1000000' },
  programmableTokensOutsideStakeLovelace: '4000000',
  syncing: false,
};
const HELD = 18_000_000n;

const TOTAL = /the wallet's total is ([^.]+)\./;

/** The figure a term of the description's sum stands for. */
function valueOf(term: string): bigint {
  if (term === 'the lockedLovelace parts') {
    return Object.values(BALANCE.lockedLovelace).reduce((sum, part) => sum + BigInt(part), 0n);
  }
  const value = (BALANCE as Record<string, unknown>)[term];
  if (typeof value !== 'string') throw new Error(`The total names "${term}", which get_balance does not return as an amount`);
  return BigInt(value);
}

describe('what the assistant is told about get_balance', () => {
  const open: Array<{ close(): Promise<void> }> = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map(end => end.close()));
  });

  async function connect(): Promise<Client> {
    const server = createServer({ call: async () => ({ ok: true, result: BALANCE }) });
    const client = new Client({ name: 'spec', version: '0.0.0' });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(far), client.connect(near)]);
    open.push(client, server);
    return client;
  }

  async function totalTerms(): Promise<string[]> {
    const { tools } = await (await connect()).listTools();
    const description = tools.find(tool => tool.name === 'get_balance')?.description ?? '';
    const sum = TOTAL.exec(description)?.[1];
    if (!sum) throw new Error('The get_balance description no longer says what the total is');
    return sum.split(' + ').map(term => term.trim());
  }

  it('names every figure the wallet holds in the total, each once', async () => {
    const terms = await totalTerms();
    expect(new Set(terms).size).toBe(terms.length);
    expect(terms.reduce((sum, term) => sum + valueOf(term), 0n)).toBe(HELD);
  });

  it('keeps the confirming share out of the total', async () => {
    expect(await totalTerms()).not.toContain('confirmingLovelace');
  });

  it("passes the wallet's figures on as they are", async () => {
    const answer = await (await connect()).callTool({ name: 'get_balance', arguments: {} });
    const [first] = answer.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(first?.text ?? 'null')).toEqual(BALANCE);
  });
});

/**
 * The wallet cuts a transaction's token list and its message to keep an entry small, and marks
 * each cut (`reads.ts` there). The description is where the assistant learns what the marks mean:
 * unnamed, a transaction that moved 51 tokens is reported as one that moved 50.
 */
describe('what the assistant is told about list_transactions', () => {
  it('names the marks of a cut token list and a cut message', async () => {
    const server = createServer({ call: async () => ({ ok: true, result: { transactions: [], nextCursor: null } }) });
    const client = new Client({ name: 'spec', version: '0.0.0' });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(far), client.connect(near)]);
    try {
      const { tools } = await client.listTools();
      const description = tools.find(tool => tool.name === 'list_transactions')?.description ?? '';
      expect(description).toContain('assetsTruncated: true');
      expect(description).toContain('messageTruncated: true');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});

/**
 * Which networks Gero serves is the wallet's to decide, so the bridge names no list of them: a
 * list here goes stale. It does say that a Mainnet payment is real ADA, so an assistant never
 * describes one as a test.
 */
describe('what the assistant is told about networks', () => {
  it('names no list of networks, and says which x402 network is real ADA', async () => {
    expect(ERROR_HINTS.NETWORK_NOT_ALLOWED).not.toMatch(/Mainnet|Preprod|Preview/);
    expect(ERROR_HINTS.NETWORK_NOT_ALLOWED).toContain('AI assistant access');
    expect(ERROR_HINTS.NETWORK_NOT_ALLOWED).not.toContain('get_x402_status');
    const server = createServer({ call: async () => ({ ok: true, result: {} }) });
    const client = new Client({ name: 'spec', version: '0.0.0' });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(far), client.connect(near)]);
    try {
      const { tools } = await client.listTools();
      const x402 = tools.find(tool => tool.name === 'get_x402_status')?.description ?? '';
      expect(x402).not.toContain('Preprod only');
      expect(x402).toContain('cardano:mainnet is real ADA');
      expect(x402).toContain('any other network is test ADA');
      expect(x402).not.toMatch(/preprod|preview/i);
      const quotes = tools.find(tool => tool.name === 'compare_swap_quotes')?.description ?? '';
      expect(quotes).toContain('Research only');
      expect(quotes).not.toMatch(/Preprod|Preview/);
      expect(quotes).toContain('test network');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
