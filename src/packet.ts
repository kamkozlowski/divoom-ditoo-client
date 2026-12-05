import type { DitooSession } from "./session.js";

/**
 * Wrap an inner payload in the modern Divoom BLE envelope:
 *
 * ```
 * FE EF AA 55 | len_lo len_hi | seq_hi seq_lo 00 00 00 | payload | crc_lo crc_hi
 * ```
 *
 * `len` counts seq(2) + zeros(3) + payload + crc(2).
 * CRC is a truncated uint16 sum of `len` bytes + content (not a polynomial CRC-16).
 */
export function buildPacket(
  payload: Uint8Array | ReadonlyArray<number>,
  session: DitooSession,
): Buffer {
  const body = Buffer.from(payload);
  const seq = session.nextSeq();
  const seqHi = (seq >> 8) & 0xff;
  const seqLo = seq & 0xff;

  const contentLen = 2 + 3 + body.length + 2;
  const lenLo = contentLen & 0xff;
  const lenHi = (contentLen >> 8) & 0xff;

  const content = Buffer.alloc(5 + body.length);
  content[0] = seqHi;
  content[1] = seqLo;
  content[2] = 0x00;
  content[3] = 0x00;
  content[4] = 0x00;
  body.copy(content, 5);

  let crcSum = lenLo + lenHi;
  for (const byte of content) {
    crcSum += byte;
  }
  const crc = crcSum & 0xffff;

  return Buffer.concat([
    Buffer.from([0xfe, 0xef, 0xaa, 0x55, lenLo, lenHi]),
    content,
    Buffer.from([crc & 0xff, (crc >> 8) & 0xff]),
  ]);
}

/**
 * Classic SPP/RFCOMM frame (`01 … 02`) with 0x01/0x02/0x03 escaping.
 * Kept for documentation and future Linux RFCOMM work — not used by the BLE client.
 */
export function buildSppPacket(payload: Uint8Array | number[]): Buffer {
  const body = Buffer.from(payload);
  const lenVal = body.length + 2;
  const lenLo = lenVal & 0xff;
  const lenHi = (lenVal >> 8) & 0xff;
  const crc = (lenLo + lenHi + body.reduce((sum, b) => sum + b, 0)) & 0xffff;
  const frameBody = Buffer.concat([
    Buffer.from([lenLo, lenHi]),
    body,
    Buffer.from([crc & 0xff, (crc >> 8) & 0xff]),
  ]);

  const out: number[] = [0x01];
  for (const b of frameBody) {
    if (b === 0x01) {
      out.push(0x03, 0x04);
    } else if (b === 0x02) {
      out.push(0x03, 0x05);
    } else if (b === 0x03) {
      out.push(0x03, 0x06);
    } else {
      out.push(b);
    }
  }
  out.push(0x02);
  return Buffer.from(out);
}

/** Split a wire packet into app-layer BLE write chunks. */
export function chunkPacket(packet: Uint8Array, chunkSize = 138): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < packet.length; offset += chunkSize) {
    chunks.push(Buffer.from(packet.subarray(offset, offset + chunkSize)));
  }
  return chunks;
}
