import { buildPacket } from "./packet.js";
import type { DitooSession } from "./session.js";
import { CHANNEL, type ChannelId } from "./constants.js";
import { encodeImage, type Rgb } from "./image.js";

/** iOS-observed trailer for `0x8b` animation commit (universal across captures). */
export const ANIMATION_COMMIT_TRAILER = Buffer.from([
  0x00, 0x00, 0x0c, 0x89, 0x45, 0x21, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * JSON SetUTC handshake. MUST be the first command after connect.
 * Side effect: bumps the session into the authenticated sequence band.
 */
export function setUtc(session: DitooSession, date = new Date()): Buffer {
  const utc = Math.floor(date.getTime() / 1000);
  const time = [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
  ].join("-") +
    " " +
    [pad2(date.getHours()), pad2(date.getMinutes()), pad2(date.getSeconds())].join(":");

  // Match iOS compact JSON and escaped forward slash (`Device\/SetUTC`).
  const payload =
    `{"Command":"Device\\/SetUTC","Utc":${utc},"Time":"${time}"}`;
  const packet = buildPacket(Buffer.from(payload, "utf8"), session);
  session.bumpToAuthenticated();
  return packet;
}

/** Binary timesync (`0x18`) commonly sent right after SetUTC. */
export function syncTime(session: DitooSession, date = new Date()): Buffer {
  const thursdayOffset = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  thursdayOffset.setUTCDate(thursdayOffset.getUTCDate() + 4 - (thursdayOffset.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(thursdayOffset.getUTCFullYear(), 0, 1));
  const isoWeek = Math.ceil((((thursdayOffset.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  const weekday = date.getDay(); // Sun=0 … Sat=6

  return buildPacket(
    [
      0x18,
      date.getFullYear() % 100,
      isoWeek & 0xff,
      date.getMonth() + 1,
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
      weekday,
    ],
    session,
  );
}

/** Brightness 0–100 (`0x74 BB`). Verified over BLE on Ditoo firmware 306007 (futpib). */
export function setBrightness(session: DitooSession, value: number): Buffer {
  return buildPacket([0x74, clamp(Math.round(value), 0, 100)], session);
}

/** Solid color via Lighting channel (`45 01 RR GG BB BRI 00 01`). */
export function lighting(
  session: DitooSession,
  r: number,
  g: number,
  b: number,
  brightness = 100,
): Buffer {
  return buildPacket(
    [
      0x45,
      0x01,
      r & 0xff,
      g & 0xff,
      b & 0xff,
      clamp(Math.round(brightness), 0, 100),
      0x00,
      0x01,
    ],
    session,
  );
}

export function clockChannel(session: DitooSession): Buffer {
  return buildPacket([0x45, 0x00], session);
}

export function cloudChannel(session: DitooSession): Buffer {
  return buildPacket([0x45, 0x02], session);
}

/** Persistent boot channel (`0x8a 0x01 <channel>`). */
export function setStartupChannel(session: DitooSession, channel: ChannelId | number): Buffer {
  const id = clamp(Math.round(channel), 0, 6);
  return buildPacket([0x8a, 0x01, id], session);
}

/** Play Signal-channel preset slot (`0x45 0x04 N`). */
export function playSlot(session: DitooSession, slot: number): Buffer {
  return buildPacket([0x45, 0x04, clamp(Math.round(slot), 0, 11)], session);
}

/** Read-only volume probe used by some controllers as a BLE sequence primer. */
export function getVolume(session: DitooSession): Buffer {
  return buildPacket([0x09], session);
}

/** Escape hatch: wrap an arbitrary opcode+args payload. */
export function rawPayload(session: DitooSession, payload: Uint8Array | number[]): Buffer {
  return buildPacket(payload, session);
}

/** State dump query (`0x46`) — device replies on notify (`0x33` ACK + `0x46` body). */
export function queryState(session: DitooSession): Buffer {
  return buildPacket([0x46], session);
}

/** Request device info (`0xba 01`) — part of the standard iOS init flow (Orion). */
export function deviceInfo(session: DitooSession): Buffer {
  return buildPacket([0xba, 0x01], session);
}

/**
 * Register this controller (`0x4f` + 16-char UUID snippet).
 * iOS sends this twice during full init. Use a per-install UUID — never reuse
 * a snippet from someone else's HCI capture (Orion `register_controller`).
 */
export function registerController(session: DitooSession): Buffer {
  return buildPacket(
    Buffer.concat([Buffer.from([0x4f]), Buffer.from(session.controllerSnippet(), "ascii")]),
    session,
  );
}

/**
 * Final session unlock pair: `bd 2f 02` then `31`.
 * Send **exactly once** at the end of full init. Re-sending after init causes
 * an immediate BLE disconnect (Orion HCI note / hard-won discovery).
 */
export function sessionUnlock(session: DitooSession): Buffer[] {
  if (session.isSessionUnlocked()) {
    throw new Error(
      "sessionUnlock already sent this session — re-sending bd 2f 02 / 31 disconnects the link",
    );
  }
  const packets = [
    buildPacket([0xbd, 0x2f, 0x02], session),
    buildPacket([0x31], session),
  ];
  session.markSessionUnlocked();
  return packets;
}

/**
 * Two-command image preamble required before every `0x44` static image:
 * `bd 31 XX 01` then `9f YY` where `YY = XX + 0xB1` (Orion / iOS captures).
 */
export function imagePreamble(session: DitooSession): Buffer[] {
  const { slot, confirm } = session.nextImageSlot();
  return [
    buildPacket([0xbd, 0x31, slot, 0x01], session),
    buildPacket([0x9f, confirm], session),
  ];
}

/**
 * Full static-image transfer sequence: preamble pair + envelope-wrapped `0x44` payload.
 * Caller sends packets in order (client chunks large packets at the GATT layer).
 */
export function staticImage(session: DitooSession, pixels: ReadonlyArray<Rgb>): Buffer[] {
  const inner = encodeImage(pixels);
  return [...imagePreamble(session), buildPacket(inner, session)];
}

/**
 * Announce an upcoming chunked animation upload (`0x8b 0x00 <slot> <num_chunks> 0x00 0x00`).
 * Source: orionparrott/divoom-protocol `animation_announce`.
 */
export function animationAnnounce(session: DitooSession, slot: number, numChunks: number): Buffer {
  if (slot < 0 || slot > 255) {
    throw new Error(`slot must be 0..255, got ${slot}`);
  }
  if (numChunks < 1 || numChunks > 255) {
    throw new Error(`numChunks must be 1..255, got ${numChunks}`);
  }
  return buildPacket([0x8b, 0x00, slot, numChunks, 0x00, 0x00], session);
}

/**
 * Long-form `0x8b` animation chunk (seq field replaced by `00 8b` marker).
 * Wire: `FE EF AA 55 | len | 00 8b | 01 slot numChunks 00 chunkIdx | payload | crc`
 */
export function animationChunk(
  slot: number,
  numChunks: number,
  chunkIdx: number,
  payload: Uint8Array,
): Buffer {
  if (slot < 0 || slot > 255) {
    throw new Error(`slot must be 0..255, got ${slot}`);
  }
  if (numChunks < 1 || numChunks > 255) {
    throw new Error(`numChunks must be 1..255, got ${numChunks}`);
  }
  if (chunkIdx < 0 || chunkIdx >= numChunks) {
    throw new Error(`chunkIdx must be 0..${numChunks - 1}, got ${chunkIdx}`);
  }

  const body = Buffer.concat([
    Buffer.from([0x01, slot, numChunks, 0x00, chunkIdx]),
    Buffer.from(payload),
  ]);
  const length = 2 + body.length + 2;
  if (length > 0xffff) {
    throw new Error(`chunk too large: ${length} bytes`);
  }
  const lenLo = length & 0xff;
  const lenHi = (length >> 8) & 0xff;
  const content = Buffer.concat([Buffer.from([0x00, 0x8b]), body]);
  const crc = (lenLo + lenHi + content.reduce((sum, b) => sum + b, 0)) & 0xffff;
  return Buffer.concat([
    Buffer.from([0xfe, 0xef, 0xaa, 0x55, lenLo, lenHi]),
    content,
    Buffer.from([crc & 0xff, (crc >> 8) & 0xff]),
  ]);
}

/**
 * Final `0x8b` commit that triggers streamed playback after all chunks.
 * Uses long-form framing (no session seq). Trailer defaults to iOS capture bytes.
 */
export function animationCommit(
  slot: number,
  numChunks: number,
  trailer: Uint8Array = ANIMATION_COMMIT_TRAILER,
): Buffer {
  if (slot < 0 || slot > 255) {
    throw new Error(`slot must be 0..255, got ${slot}`);
  }
  if (numChunks < 1 || numChunks > 255) {
    throw new Error(`numChunks must be 1..255, got ${numChunks}`);
  }
  const body = Buffer.concat([
    Buffer.from([0x01, slot, numChunks, 0x00, 0x00, numChunks]),
    Buffer.from(trailer),
  ]);
  const length = 2 + body.length + 2;
  const lenLo = length & 0xff;
  const lenHi = (length >> 8) & 0xff;
  const content = Buffer.concat([Buffer.from([0x00, 0x8b]), body]);
  const crc = (lenLo + lenHi + content.reduce((sum, b) => sum + b, 0)) & 0xffff;
  return Buffer.concat([
    Buffer.from([0xfe, 0xef, 0xaa, 0x55, lenLo, lenHi]),
    content,
    Buffer.from([crc & 0xff, (crc >> 8) & 0xff]),
  ]);
}

export { CHANNEL };
