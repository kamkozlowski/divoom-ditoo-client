/**
 * AA-frame encoder for `0x8b` animation uploads.
 *
 * Ported from [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol)
 * `aa_frame.py` (MIT). Inner format matches
 * [RomRider/node-divoom-timebox-evo PROTOCOL.md](https://github.com/RomRider/node-divoom-timebox-evo/blob/master/PROTOCOL.md)
 * and was re-verified on modern BLE panels by Orion.
 *
 * Per-frame layout:
 *
 * ```
 * AA | len_lo len_hi | time_lo time_hi | flags | ncolors | palette… | packed indices…
 * ```
 *
 * Multi-frame streams are concatenated AA frames. `flags = 0x01` means "reuse
 * the previous palette and append `ncolors` new entries" (Ditoo Pro captures,
 * andreas-mausch/divoom-ditoo-pro-controller).
 */

import type { Rgb } from "./image.js";
import { quantizeFrame } from "./quantize.js";

/**
 * The `00 00` Orion saw at the start of chunk 0. It is the little-endian
 * `offset_id` of the first data packet, not part of the file body; kept as an
 * export for compatibility only.
 */
export const INNER_STREAM_PREFIX = Buffer.from([0x00, 0x00]);

/** Default per-chunk payload size for `0x8b` upload framing (~256 bytes). */
export const DEFAULT_CHUNK_PAYLOAD_SIZE = 256;

/**
 * Default palette cap for multi-frame `0x8b` streams. Photographic / dithered
 * GIFs often have 100+ unique colors per 16×16 frame; Ditoo commonly ignores
 * those oversized uploads while accepting small-palette animations.
 */
export const DEFAULT_ANIMATION_MAX_COLORS = 16;

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function bitsPerIndex(paletteSize: number): number {
  if (paletteSize <= 1) {
    return 1;
  }
  let n = 1;
  while (1 << n < paletteSize) {
    n += 1;
  }
  return n;
}

function extractPalette(pixels: ReadonlyArray<Rgb>): { palette: Rgb[]; indices: number[] } {
  const palette: Rgb[] = [];
  const indexOf = new Map<string, number>();
  const indices: number[] = [];
  for (const color of pixels) {
    const key = `${color[0]},${color[1]},${color[2]}`;
    let idx = indexOf.get(key);
    if (idx === undefined) {
      if (palette.length >= 256) {
        throw new Error(
          "frame has more than 256 unique colors; quantize before encoding",
        );
      }
      idx = palette.length;
      indexOf.set(key, idx);
      palette.push(color);
    }
    indices.push(idx);
  }
  return { palette, indices };
}

/** Pack pixel indices LSB-first within each byte (no bit-reversal). */
export function packIndices(indices: ReadonlyArray<number>, bits: number): Buffer {
  if (bits < 1 || bits > 8) {
    throw new Error(`bitsPerIndex must be 1..8, got ${bits}`);
  }
  const maxIndex = (1 << bits) - 1;
  const out: number[] = [];
  let accumulator = 0;
  let bitsInAcc = 0;
  for (const idx of indices) {
    if (idx < 0 || idx > maxIndex) {
      throw new Error(`index ${idx} doesn't fit in ${bits} bits (max ${maxIndex})`);
    }
    accumulator |= (idx & maxIndex) << bitsInAcc;
    bitsInAcc += bits;
    while (bitsInAcc >= 8) {
      out.push(accumulator & 0xff);
      accumulator >>= 8;
      bitsInAcc -= 8;
    }
  }
  if (bitsInAcc > 0) {
    out.push(accumulator & 0xff);
  }
  return Buffer.from(out);
}

export interface EncodeFrameOptions {
  /** Frame duration in milliseconds (default 100). */
  timeMs?: number;
  /** Flags byte after time — captures use `0x00` (default). */
  flags?: number;
  /** Optional shared palette across frames. */
  fixedPalette?: ReadonlyArray<Rgb>;
  /**
   * When set (and `fixedPalette` is omitted), reduce unique colors before
   * packing. Omit for exact palette (unit tests / static-style frames).
   */
  maxColors?: number;
  /**
   * Reuse the previous frame's palette (requires `fixedPalette`): writes
   * flags `0x01`, ncolors `0`, no palette bytes — the Divoom app's layout for
   * every frame after the first.
   */
  reusePalette?: boolean;
}

/** Encode one 16×16 RGB frame as AA-format bytes. */
export function encodeFrame(
  pixels: ReadonlyArray<Rgb>,
  options: EncodeFrameOptions = {},
): Buffer {
  if (pixels.length !== 256) {
    throw new Error(`frame must have exactly 256 pixels, got ${pixels.length}`);
  }
  const timeMs = options.timeMs ?? 100;
  const flags = options.flags ?? 0x00;
  if (timeMs < 0 || timeMs > 0xffff) {
    throw new Error(`timeMs must fit in 16 bits, got ${timeMs}`);
  }
  if (flags < 0 || flags > 0xff) {
    throw new Error(`flags must fit in 1 byte, got ${flags}`);
  }

  let normalized: Rgb[] = pixels.map(([r, g, b]) => [
    clampByte(r),
    clampByte(g),
    clampByte(b),
  ]);
  if (options.maxColors !== undefined && !options.fixedPalette) {
    normalized = quantizeFrame(normalized, options.maxColors);
  }

  let palette: Rgb[];
  let indices: number[];
  if (options.fixedPalette) {
    palette = options.fixedPalette.map(([r, g, b]) => [
      clampByte(r),
      clampByte(g),
      clampByte(b),
    ]);
    const indexOf = new Map(palette.map((c, i) => [`${c[0]},${c[1]},${c[2]}`, i] as const));
    indices = normalized.map((c) => {
      const idx = indexOf.get(`${c[0]},${c[1]},${c[2]}`);
      if (idx === undefined) {
        throw new Error(`pixel color ${c.join(",")} not in fixedPalette`);
      }
      return idx;
    });
  } else {
    ({ palette, indices } = extractPalette(normalized));
  }

  if (options.reusePalette && !options.fixedPalette) {
    throw new Error("reusePalette requires fixedPalette");
  }
  const reuse = options.reusePalette === true;

  const bits = bitsPerIndex(palette.length);
  const packed = packIndices(indices, bits);
  const ncolorsByte = reuse ? 0 : palette.length & 0xff;
  const paletteBytes = Buffer.alloc(reuse ? 0 : palette.length * 3);
  if (!reuse) {
    for (let i = 0; i < palette.length; i++) {
      const [r, g, b] = palette[i]!;
      paletteBytes[i * 3] = r;
      paletteBytes[i * 3 + 1] = g;
      paletteBytes[i * 3 + 2] = b;
    }
  }

  const body = Buffer.concat([
    Buffer.from([timeMs & 0xff, (timeMs >> 8) & 0xff, reuse ? 0x01 : flags, ncolorsByte]),
    paletteBytes,
    packed,
  ]);
  const frameLen = body.length + 3;
  if (frameLen > 0xffff) {
    throw new Error(`frame too large (${frameLen} bytes)`);
  }
  return Buffer.concat([
    Buffer.from([0xaa, frameLen & 0xff, (frameLen >> 8) & 0xff]),
    body,
  ]);
}

export interface EncodeAnimationStreamOptions {
  frameTimeMs?: number | ReadonlyArray<number>;
  flags?: number;
  fixedPalette?: ReadonlyArray<Rgb>;
  /**
   * Cap unique colors per frame (default {@link DEFAULT_ANIMATION_MAX_COLORS}).
   * Pass `0` to disable quantization.
   */
  maxColors?: number;
}

/**
 * Encode frames as one continuous stream of concatenated AA frames (the
 * `0x8b` file body). With `fixedPalette`, frame 0 carries the palette and
 * later frames reuse it.
 */
export function encodeAnimationStream(
  frames: ReadonlyArray<ReadonlyArray<Rgb>>,
  options: EncodeAnimationStreamOptions = {},
): Buffer {
  if (frames.length === 0) {
    throw new Error("animation must have at least one frame");
  }
  const times = Array.isArray(options.frameTimeMs)
    ? [...options.frameTimeMs]
    : Array.from({ length: frames.length }, () =>
        typeof options.frameTimeMs === "number" ? options.frameTimeMs : 100,
      );
  if (times.length !== frames.length) {
    throw new Error(
      `frameTimeMs list length ${times.length} != frame count ${frames.length}`,
    );
  }

  const maxColors =
    options.maxColors === 0
      ? undefined
      : (options.maxColors ?? DEFAULT_ANIMATION_MAX_COLORS);

  const parts: Buffer[] = [];
  for (let i = 0; i < frames.length; i++) {
    const frameOpts: EncodeFrameOptions = { timeMs: times[i]! };
    if (options.flags !== undefined) {
      frameOpts.flags = options.flags;
    }
    if (options.fixedPalette !== undefined) {
      frameOpts.fixedPalette = options.fixedPalette;
      frameOpts.reusePalette = i > 0;
    } else if (maxColors !== undefined) {
      frameOpts.maxColors = maxColors;
    }
    parts.push(encodeFrame(frames[i]!, frameOpts));
  }
  return Buffer.concat(parts);
}

/** Split an inner stream into fixed-size chunks for `0x8b` framing (no final padding). */
export function splitIntoChunks(
  stream: Uint8Array,
  chunkSize = DEFAULT_CHUNK_PAYLOAD_SIZE,
): Buffer[] {
  if (chunkSize <= 0) {
    throw new Error(`chunkSize must be positive, got ${chunkSize}`);
  }
  const chunks: Buffer[] = [];
  for (let i = 0; i < stream.length; i += chunkSize) {
    chunks.push(Buffer.from(stream.subarray(i, i + chunkSize)));
  }
  return chunks;
}

/** Exported for unit tests — same math as Orion's `_bits_per_index`. */
export function bitsPerIndexForTests(paletteSize: number): number {
  return bitsPerIndex(paletteSize);
}
