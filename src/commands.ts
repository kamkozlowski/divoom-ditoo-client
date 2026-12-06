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

/**
 * Set volume 0–16 (`0x08 VV`).
 * Source: futpib/divoom-ditoo-pro-controller `Command::SetVolume` (BLE-verified fw 306007).
 */
export function setVolume(session: DitooSession, value: number): Buffer {
  return buildPacket([0x08, clamp(Math.round(value), 0, 16)], session);
}

/** Read volume (`0x09`). Device replies with a 1-byte volume on notify. */
export function getVolume(session: DitooSession): Buffer {
  return buildPacket([0x09], session);
}

/**
 * Play / pause SD-card (or current) playback (`0x0a 01` / `0x0a 00`).
 * Source: futpib `send_set_play_status`.
 */
export function setPlayStatus(session: DitooSession, playing: boolean): Buffer {
  return buildPacket([0x0a, playing ? 0x01 : 0x00], session);
}

export type KeyboardBacklightAction = "next" | "prev" | "toggle";

/**
 * Keyboard backlight (`0x23` + mode).
 * futpib `main.rs`: next=0, prev=1, toggle=2.
 */
export function keyboardBacklight(
  session: DitooSession,
  action: KeyboardBacklightAction,
): Buffer {
  const mode = action === "next" ? 0 : action === "prev" ? 1 : 2;
  return buildPacket([0x23, mode], session);
}

/**
 * Set wall-clock via futpib datetime layout (`0x18` + 7 bytes).
 * Distinct from `syncTime` (Orion/iOS init layout with ISO week + weekday).
 * Source: futpib `protocol/datetime.rs`.
 */
export function setDateTime(session: DitooSession, date = new Date()): Buffer {
  const year = date.getFullYear();
  return buildPacket(
    [
      0x18,
      year % 100,
      Math.floor(year / 100),
      date.getMonth() + 1,
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
    ],
    session,
  );
}

/** Language codes supported by futpib `extended_command::language_index`. */
export const LANGUAGE_CODES = [
  "en",
  "zh-hans",
  "zh-hant",
  "ja",
  "th",
  "fr",
  "it",
  "he",
  "es",
  "de",
  "ru",
  "pt",
  "ko",
  "nl",
  "uk",
  "ms",
] as const;

export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export function languageIndex(code: string): number {
  const idx = (LANGUAGE_CODES as readonly string[]).indexOf(code);
  if (idx < 0) {
    throw new Error(
      `Unknown language "${code}". Supported: ${LANGUAGE_CODES.join(", ")}`,
    );
  }
  return idx;
}

/**
 * Set UI language (`0xbd 0x26` + index).
 * Source: futpib `extended_command::SET_LANGUAGE`.
 */
export function setLanguage(session: DitooSession, code: string): Buffer {
  return buildPacket([0xbd, 0x26, languageIndex(code)], session);
}

/**
 * Set clock face id (`0xbd 0x14` + LE16).
 * Source: futpib `SET_USER_DEFINE_TIME` / `send_set_clock_face`.
 */
export function setClockFace(session: DitooSession, clockId: number): Buffer {
  const id = clamp(Math.round(clockId), 0, 0xffff);
  return buildPacket([0xbd, 0x14, id & 0xff, (id >> 8) & 0xff], session);
}

/** Query clock face (`0xbd 0x15`). Reply data: `[15, id_lo, id_hi, …]`. */
export function getClockFace(session: DitooSession): Buffer {
  return buildPacket([0xbd, 0x15], session);
}

export function parseClockFaceReply(data: Uint8Array): number {
  // Extended replies often echo the selector as the first data byte.
  if (data.length >= 3 && data[0] === 0x15) {
    return data[1]! | (data[2]! << 8);
  }
  if (data.length >= 2) {
    return data[0]! | (data[1]! << 8);
  }
  throw new Error("GetClockFace response too short");
}

/**
 * Display mode payloads for `0x45` (futpib `send_set_box_mode`).
 * Light: `01 sub r g b bri on 00 00 00`
 */
export function modeLight(
  session: DitooSession,
  subMode: number,
  r: number,
  g: number,
  b: number,
  brightness = 100,
  on = true,
): Buffer {
  return buildPacket(
    [
      0x45,
      0x01,
      clamp(Math.round(subMode), 0, 6),
      r & 0xff,
      g & 0xff,
      b & 0xff,
      clamp(Math.round(brightness), 0, 100),
      on ? 1 : 0,
      0,
      0,
      0,
    ],
    session,
  );
}

export function modeHot(session: DitooSession): Buffer {
  return buildPacket([0x45, 0x02], session);
}

export function modeSpecial(session: DitooSession, subType: number): Buffer {
  return buildPacket([0x45, 0x03, clamp(Math.round(subType), 0, 255)], session);
}

export function modeMusic(session: DitooSession, subType: number): Buffer {
  return buildPacket(
    [0x45, 0x04, clamp(Math.round(subType), 0, 255), 0, 0, 0, 0, 0, 0, 0, 0],
    session,
  );
}

export type AlarmOptions = {
  index?: number;
  enable: boolean;
  /** Local time — hour/minute used. */
  time: Date | { hours: number; minutes: number };
  /** Bitmask Sun=bit0 … Sat=bit6 (futpib: 62 = Mon–Fri). */
  repeat?: number;
  mode?: number;
  triggerMode?: number;
  /** FM frequency in tenths of MHz (e.g. 1003 = 100.3). Encoded as [freq%100, freq/100]. */
  frequency?: number;
  volume?: number;
};

/**
 * Write alarm slot (`0x43` + 10-byte body).
 * Source: futpib `protocol/alarm.rs` / Divoom docin.
 */
export function setAlarm(session: DitooSession, options: AlarmOptions): Buffer {
  const index = clamp(Math.round(options.index ?? 0), 0, 255);
  const hours =
    options.time instanceof Date ? options.time.getHours() : options.time.hours;
  const minutes =
    options.time instanceof Date ? options.time.getMinutes() : options.time.minutes;
  const repeat = clamp(Math.round(options.repeat ?? 0), 0, 127);
  const mode = clamp(Math.round(options.mode ?? 0), 0, 255);
  const trigger = clamp(Math.round(options.triggerMode ?? 1), 0, 255);
  const frequency = clamp(Math.round(options.frequency ?? 0), 0, 0xffff);
  const volume = clamp(Math.round(options.volume ?? 40), 0, 100);
  return buildPacket(
    [
      0x43,
      index,
      options.enable ? 1 : 0,
      clamp(hours, 0, 23),
      clamp(minutes, 0, 59),
      repeat,
      mode,
      trigger,
      frequency % 100,
      Math.floor(frequency / 100),
      volume,
    ],
    session,
  );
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

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function assertFileSize(fileSize: number): void {
  if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > 0xffffffff) {
    throw new Error(`fileSize must be a positive 32-bit integer, got ${fileSize}`);
  }
}

function longForm8b(body: Buffer): Buffer {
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
 * Start an animation upload: `8b 00 <file_size u32 LE>`.
 *
 * Divoom's `0x8b` layout (docin.divoom-gz.com, andreas-mausch Ditoo Pro
 * controller) is `control_word, file_size u32, [offset_id u16, data]`.
 * Orion's captures read the same bytes as "slot / num_chunks"; that only
 * lines up for single-chunk uploads.
 */
export function animationAnnounce(session: DitooSession, fileSize: number): Buffer {
  assertFileSize(fileSize);
  return buildPacket([0x8b, 0x00, ...u32le(fileSize)], session);
}

/**
 * One data packet: `01 <file_size u32 LE> <offset_id u16 LE> <≤256 bytes>`.
 * Long-form envelope (seq replaced by `00 8b`) as in iOS captures.
 */
export function animationChunk(fileSize: number, offsetId: number, payload: Uint8Array): Buffer {
  assertFileSize(fileSize);
  if (!Number.isInteger(offsetId) || offsetId < 0 || offsetId > 0xffff) {
    throw new Error(`offsetId must be 0..65535, got ${offsetId}`);
  }
  if (payload.length > 256) {
    throw new Error(`chunk payload must be ≤256 bytes, got ${payload.length}`);
  }
  return longForm8b(
    Buffer.concat([
      Buffer.from([0x01, ...u32le(fileSize), offsetId & 0xff, (offsetId >> 8) & 0xff]),
      Buffer.from(payload),
    ]),
  );
}

/**
 * iOS-observed trailing packet after the last chunk: a data packet at
 * `offset_id = numChunks` carrying the captured trailer bytes. The trailer's
 * first byte doubles as the offset high byte, matching captures byte-for-byte.
 */
export function animationCommit(
  fileSize: number,
  numChunks: number,
  trailer: Uint8Array = ANIMATION_COMMIT_TRAILER,
): Buffer {
  assertFileSize(fileSize);
  if (numChunks < 1 || numChunks > 255) {
    throw new Error(`numChunks must be 1..255, got ${numChunks}`);
  }
  return longForm8b(
    Buffer.concat([Buffer.from([0x01, ...u32le(fileSize), numChunks]), Buffer.from(trailer)]),
  );
}

/** Read `file_size` back out of a long-form `0x8b` data packet. */
export function animationChunkFileSize(chunk: Uint8Array): number {
  if (chunk.length < 13 || chunk[6] !== 0x00 || chunk[7] !== 0x8b || chunk[8] !== 0x01) {
    throw new Error("not a long-form 0x8b data packet");
  }
  return (chunk[9]! | (chunk[10]! << 8) | (chunk[11]! << 16) | (chunk[12]! << 24)) >>> 0;
}

export { CHANNEL };
