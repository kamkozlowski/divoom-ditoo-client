/**
 * Notify / response parser for BLE characteristic notifications.
 *
 * Sources:
 * - [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol)
 *   `docs/opcode-interrogation.md` — `0x33` seq-echo ACK, `0x46` state dump,
 *   `0xf7` heartbeat, Classic `01 … 02` framing on the notify characteristic.
 * - [RomRider/node-divoom-timebox-evo PROTOCOL.md](https://github.com/RomRider/node-divoom-timebox-evo/blob/master/PROTOCOL.md)
 *   — `01 LLLL 04 CC 55 PAYLOAD CRCR 02` receive shape.
 *
 * Device notifies often arrive as Classic SPP-framed packets even over BLE GATT.
 * Some firmwares may also echo modern `FE EF AA 55` envelopes; both are accepted.
 */

export type NotifyKind =
  | "ack"
  | "state"
  | "image_ack"
  | "channel_ack"
  | "heartbeat"
  | "unknown"
  | "envelope";

export interface ParsedNotify {
  kind: NotifyKind;
  /** Response command byte when present (`0x33`, `0x46`, …). */
  command?: number;
  /** Payload after the `04 CC 55` marker (SPP responses). */
  data: Buffer;
  /** Full reassembled frame bytes. */
  raw: Buffer;
  /** Decoded `0x46` body fields when `kind === "state"`. */
  state?: DeviceState;
}

export interface DeviceState {
  channel: number;
  lightingRgb: [number, number, number];
  brightness: number;
  /** Raw body after `04 46 55` for further inspection. */
  body: Buffer;
}

const PREAMBLE = Buffer.from([0xfe, 0xef, 0xaa, 0x55]);

function unescapeSppBody(escaped: Uint8Array): Buffer {
  const out: number[] = [];
  for (let i = 0; i < escaped.length; i++) {
    const b = escaped[i]!;
    if (b === 0x03 && i + 1 < escaped.length) {
      const next = escaped[i + 1]!;
      if (next === 0x04) {
        out.push(0x01);
        i += 1;
        continue;
      }
      if (next === 0x05) {
        out.push(0x02);
        i += 1;
        continue;
      }
      if (next === 0x06) {
        out.push(0x03);
        i += 1;
        continue;
      }
    }
    out.push(b);
  }
  return Buffer.from(out);
}

function classifyCommand(command: number, data: Buffer): ParsedNotify["kind"] {
  switch (command) {
    case 0x33:
      return "ack";
    case 0x46:
      return "state";
    case 0x44:
      return "image_ack";
    case 0x45:
      return "channel_ack";
    case 0xf7:
      return "heartbeat";
    default:
      return data.length === 0 ? "unknown" : "unknown";
  }
}

/**
 * Decode a `0x46` state-dump body (bytes after `04 46 55`).
 *
 * Field map from Orion opcode interrogation (2026-05-24):
 * - 0: channel
 * - 3–5: Lighting RGB
 * - 6 / 10: brightness (0–100)
 */
export function parseStateBody(body: Buffer): DeviceState {
  return {
    channel: body[0] ?? 0,
    lightingRgb: [body[3] ?? 0, body[4] ?? 0, body[5] ?? 0],
    brightness: body[6] ?? body[10] ?? 0,
    body: Buffer.from(body),
  };
}

function parseSppInner(frame: Buffer): ParsedNotify | null {
  // Unescaped body: len_lo len_hi | 04 CC 55 | payload | crc_lo crc_hi
  if (frame.length < 7) {
    return null;
  }
  const payloadWithCrc = frame.subarray(2);
  if (payloadWithCrc.length < 5) {
    return null;
  }
  // Expect 04 CC 55 …
  if (payloadWithCrc[0] !== 0x04 || payloadWithCrc[2] !== 0x55) {
    // Some captures put the marker without requiring exact length math first.
    const marker = payloadWithCrc.indexOf(0x04);
    if (marker < 0 || marker + 3 > payloadWithCrc.length - 2) {
      return {
        kind: "unknown",
        data: Buffer.from(payloadWithCrc.subarray(0, payloadWithCrc.length - 2)),
        raw: frame,
      };
    }
  }

  let offset = 0;
  if (payloadWithCrc[0] === 0x04 && payloadWithCrc[2] === 0x55) {
    offset = 0;
  } else {
    offset = payloadWithCrc.indexOf(0x04);
    while (
      offset >= 0 &&
      offset + 2 < payloadWithCrc.length &&
      !(payloadWithCrc[offset] === 0x04 && payloadWithCrc[offset + 2] === 0x55)
    ) {
      offset = payloadWithCrc.indexOf(0x04, offset + 1);
    }
    if (offset < 0) {
      return {
        kind: "unknown",
        data: Buffer.from(payloadWithCrc.subarray(0, Math.max(0, payloadWithCrc.length - 2))),
        raw: frame,
      };
    }
  }

  const command = payloadWithCrc[offset + 1]!;
  const data = Buffer.from(payloadWithCrc.subarray(offset + 3, payloadWithCrc.length - 2));
  const kind = classifyCommand(command, data);
  const parsed: ParsedNotify = {
    kind,
    command,
    data,
    raw: frame,
  };
  if (kind === "state") {
    parsed.state = parseStateBody(data);
  }
  return parsed;
}

function parseEnvelope(packet: Buffer): ParsedNotify | null {
  if (packet.length < 11 || !packet.subarray(0, 4).equals(PREAMBLE)) {
    return null;
  }
  const contentLen = packet.readUInt16LE(4);
  const expected = 6 + contentLen;
  if (packet.length < expected) {
    return null;
  }
  const content = packet.subarray(6, expected - 2);
  // content = seq(2) + zeros(3) + payload
  const payload = content.length >= 5 ? content.subarray(5) : content;
  const parsed: ParsedNotify = {
    kind: "envelope",
    data: Buffer.from(payload),
    raw: Buffer.from(packet.subarray(0, expected)),
  };
  const opcode = payload[0];
  if (opcode !== undefined) {
    parsed.command = opcode;
  }
  return parsed;
}

/**
 * Try to parse one complete notify frame from `chunk`.
 * Returns null if the buffer does not yet contain a full frame.
 */
export function tryParseNotifyFrame(chunk: Uint8Array): {
  parsed: ParsedNotify;
  consumed: number;
} | null {
  const buf = Buffer.from(chunk);
  if (buf.length === 0) {
    return null;
  }

  // Modern BLE envelope
  if (buf[0] === 0xfe && buf.length >= 4 && buf.subarray(0, 4).equals(PREAMBLE)) {
    if (buf.length < 6) {
      return null;
    }
    const contentLen = buf.readUInt16LE(4);
    const total = 6 + contentLen;
    if (buf.length < total) {
      return null;
    }
    const parsed = parseEnvelope(buf.subarray(0, total));
    if (!parsed) {
      return null;
    }
    return { parsed, consumed: total };
  }

  // Classic SPP frame starting with 0x01 … 0x02
  if (buf[0] === 0x01) {
    const end = buf.indexOf(0x02, 1);
    if (end < 0) {
      return null;
    }
    const escapedBody = buf.subarray(1, end);
    const unescaped = unescapeSppBody(escapedBody);
    const parsed = parseSppInner(unescaped);
    if (!parsed) {
      return null;
    }
    parsed.raw = Buffer.from(buf.subarray(0, end + 1));
    return { parsed, consumed: end + 1 };
  }

  // Bare `04 CC 55 …` fragment (some stacks strip SPP markers)
  if (buf[0] === 0x04 && buf.length >= 5 && buf[2] === 0x55) {
    const command = buf[1]!;
    // Without a length field, consume the whole chunk as one message.
    const data = Buffer.from(buf.subarray(3));
    const kind = classifyCommand(command, data);
    const parsed: ParsedNotify = { kind, command, data, raw: Buffer.from(buf) };
    if (kind === "state") {
      parsed.state = parseStateBody(data);
    }
    return { parsed, consumed: buf.length };
  }

  return null;
}

/**
 * Incremental reassembly helper for GATT notify chunks that may fragment frames.
 */
export class NotifyParser {
  private buffer = Buffer.alloc(0);

  /** Push raw GATT notify bytes; returns zero or more complete parsed frames. */
  push(chunk: Uint8Array): ParsedNotify[] {
    this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);
    const out: ParsedNotify[] = [];

    while (this.buffer.length > 0) {
      // Incomplete Classic or modern frames: wait — do not scan inside them for
      // bare `04 CC 55` (those bytes often appear mid-frame after escaping).
      if (this.buffer[0] === 0x01) {
        const end = this.buffer.indexOf(0x02, 1);
        if (end < 0) {
          break;
        }
      } else if (this.buffer[0] === 0xfe) {
        if (this.buffer.length < 6) {
          break;
        }
        if (this.buffer.subarray(0, 4).equals(PREAMBLE)) {
          const total = 6 + this.buffer.readUInt16LE(4);
          if (this.buffer.length < total) {
            break;
          }
        }
      }

      const result = tryParseNotifyFrame(this.buffer);
      if (!result) {
        // Drop leading junk until a known start marker appears.
        const nextStart = findNextStart(this.buffer, 1);
        if (nextStart === null) {
          // Keep a short tail in case a marker is split across chunks.
          if (this.buffer.length > 512) {
            this.buffer = this.buffer.subarray(this.buffer.length - 8);
          }
          break;
        }
        if (nextStart === 0) {
          // Recognized start but incomplete — wait for more data.
          break;
        }
        this.buffer = this.buffer.subarray(nextStart);
        continue;
      }
      out.push(result.parsed);
      this.buffer = this.buffer.subarray(result.consumed);
    }
    return out;
  }

  clear(): void {
    this.buffer = Buffer.alloc(0);
  }
}

function findNextStart(buf: Buffer, from: number): number | null {
  for (let i = from; i < buf.length; i++) {
    const b = buf[i]!;
    if (b === 0x01 || b === 0xfe || (b === 0x04 && i + 2 < buf.length && buf[i + 2] === 0x55)) {
      return i;
    }
  }
  return null;
}
