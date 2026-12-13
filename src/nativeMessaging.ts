/**
 * Chrome native messaging framing: each message is a 32-bit length in native byte order (little
 * endian on every platform Chrome runs on) followed by that many bytes of UTF-8 JSON.
 * https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
 */

/** Chrome refuses a message from the host over 1 MB. */
export const MAX_TO_CHROME_BYTES = 1024 * 1024;
/** Gero's frames are at most 64 KB of body; anything far larger is not Gero's. */
export const MAX_FROM_CHROME_BYTES = 256 * 1024;

export function encodeMessage(message: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(message), 'utf8');
  if (json.length > MAX_TO_CHROME_BYTES) throw new Error('message too large for Chrome');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

/** Splits a byte stream from Chrome into messages. Throws on a message too large or not JSON. */
export class MessageDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): unknown[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const out: unknown[] = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > MAX_FROM_CHROME_BYTES) throw new Error('message from Chrome too large');
      if (this.buffer.length < 4 + length) break;
      const body = this.buffer.subarray(4, 4 + length).toString('utf8');
      this.buffer = this.buffer.subarray(4 + length);
      out.push(JSON.parse(body));
    }
    return out;
  }
}

/** Newline-delimited JSON for the local socket between `host` and `mcp`. */
export class LineDecoder {
  private pending = '';

  constructor(private readonly maxLineChars: number) {}

  push(chunk: Buffer | string): unknown[] {
    this.pending += chunk.toString();
    const out: unknown[] = [];
    let index: number;
    while ((index = this.pending.indexOf('\n')) >= 0) {
      const line = this.pending.slice(0, index);
      this.pending = this.pending.slice(index + 1);
      if (line.trim()) out.push(JSON.parse(line));
    }
    if (this.pending.length > this.maxLineChars) throw new Error('line too long');
    return out;
  }
}

export function encodeLine(message: unknown): string {
  return `${JSON.stringify(message)}\n`;
}
