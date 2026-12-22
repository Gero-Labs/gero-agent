import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';
import { createServer } from './mcp.js';

it('offers only read access, forwarding quote sizes as strings and refusing malformed calls', async () => {
  const call = vi.fn(async () => ({ ok: true as const, result: {} }));
  const server = createServer({ call });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), client.connect(near)]);
  try {
    const { tools } = await client.listTools();
    const methods = ['find_market_assets', 'compare_swap_quotes', 'get_x402_status'] as const;
    for (const name of methods) expect(tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(true);
    const pair = { tokenIn: 'lovelace', tokenOut: 'ab'.repeat(28), amounts: ['9007199254740993'], slippageBps: 50 };
    await client.callTool({ name: methods[0], arguments: { ticker: 'GERO' } });
    await client.callTool({ name: methods[1], arguments: pair });
    await client.callTool({ name: methods[2], arguments: {} });
    expect(call.mock.calls).toEqual([[methods[0], { ticker: 'GERO' }], [methods[1], pair], [methods[2], undefined]]);
    const invalid = await client.callTool({ name: methods[1], arguments: { ...pair, amounts: ['1', '2', '3', '4'] } });
    expect(invalid.isError).toBe(true);
    expect(call).toHaveBeenCalledTimes(3);
    expect(tools.some(t => /pay_x402|sign_tx|submit_tx|execute_swap/.test(t.name))).toBe(false);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});
