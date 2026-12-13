import { describe, expect, it } from 'vitest';
import { encodeLine, encodeMessage, LineDecoder, MAX_FROM_CHROME_BYTES, MessageDecoder } from './nativeMessaging.js';

describe('native messaging framing', () => {
  it('round-trips messages split across chunks', () => {
    const bytes = Buffer.concat([encodeMessage({ a: 1 }), encodeMessage({ b: 'ü' })]);
    const decoder = new MessageDecoder();
    const out: unknown[] = [];
    for (let i = 0; i < bytes.length; i += 3) out.push(...decoder.push(bytes.subarray(i, i + 3)));
    expect(out).toEqual([{ a: 1 }, { b: 'ü' }]);
  });

  it('writes a little-endian length header', () => {
    const bytes = encodeMessage({ x: 1 });
    expect(bytes.readUInt32LE(0)).toBe(bytes.length - 4);
  });

  it('refuses an oversized message before buffering it', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(MAX_FROM_CHROME_BYTES + 1, 0);
    expect(() => new MessageDecoder().push(header)).toThrow();
  });

  it('splits lines and refuses one too long', () => {
    const lines = new LineDecoder(10);
    expect(lines.push(`${encodeLine({ a: 1 })}{"b"`)).toEqual([{ a: 1 }]);
    expect(lines.push(':2}\n')).toEqual([{ b: 2 }]);
    expect(() => lines.push('x'.repeat(11))).toThrow();
  });
});
