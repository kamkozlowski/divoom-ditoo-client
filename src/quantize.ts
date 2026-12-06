/**
 * Reduce unique colors in a 16×16 RGB frame for Divoom AA / `0x8b` uploads.
 * Large palettes (100+ colors from photographic GIFs) produce multi-kilobyte
 * streams that Ditoo often accepts over BLE but never displays.
 */
import type { Rgb } from "./image.js";

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** Scale RGB so the frame's peak channel reaches 255 (no-op if already bright). */
export function gainFrame(pixels: ReadonlyArray<Rgb>): Rgb[] {
  let peak = 0;
  for (const [r, g, b] of pixels) {
    peak = Math.max(peak, r, g, b);
  }
  if (peak <= 0 || peak >= 220) {
    return pixels.map((c) => [c[0], c[1], c[2]] as Rgb);
  }
  const scale = 255 / peak;
  return pixels.map(
    ([r, g, b]) =>
      [
        Math.min(255, Math.round(r * scale)),
        Math.min(255, Math.round(g * scale)),
        Math.min(255, Math.round(b * scale)),
      ] as Rgb,
  );
}

/**
 * Quantize every frame against one shared palette (better for `0x8b` firmware).
 * Optionally brighten dark GIFs first.
 */
export function prepareAnimationFrames(
  frames: ReadonlyArray<ReadonlyArray<Rgb>>,
  options: { maxColors?: number; autoGain?: boolean } = {},
): { frames: Rgb[][]; palette: Rgb[] } {
  const maxColors = options.maxColors ?? 16;
  const autoGain = options.autoGain !== false;
  if (frames.length === 0) {
    throw new Error("animation has no frames");
  }

  const gained = frames.map((frame) =>
    autoGain ? gainFrame(frame) : frame.map((c) => [c[0], c[1], c[2]] as Rgb),
  );
  const flat = gained.flat();
  const quantizedFlat = quantizeFrame(flat, maxColors);

  const palette: Rgb[] = [];
  const seen = new Set<string>();
  for (const c of quantizedFlat) {
    const key = `${c[0]},${c[1]},${c[2]}`;
    if (!seen.has(key)) {
      seen.add(key);
      palette.push(c);
    }
  }

  const out: Rgb[][] = [];
  let offset = 0;
  for (const frame of gained) {
    out.push(quantizedFlat.slice(offset, offset + frame.length));
    offset += frame.length;
  }
  return { frames: out, palette };
}

function dist2(a: Rgb, b: Rgb): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

type Box = {
  colors: Rgb[];
  counts: number[];
};

function channelRange(colors: Rgb[], channel: 0 | 1 | 2): number {
  let min = 255;
  let max = 0;
  for (const c of colors) {
    const v = c[channel]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return max - min;
}

function splitBox(box: Box): [Box, Box] | null {
  if (box.colors.length < 2) {
    return null;
  }
  const ranges: [number, 0 | 1 | 2][] = [
    [channelRange(box.colors, 0), 0],
    [channelRange(box.colors, 1), 1],
    [channelRange(box.colors, 2), 2],
  ];
  ranges.sort((a, b) => b[0] - a[0]);
  const channel = ranges[0]![1];

  const order = box.colors.map((_, i) => i);
  order.sort((i, j) => box.colors[i]![channel]! - box.colors[j]![channel]!);

  const mid = Math.floor(order.length / 2);
  if (mid === 0 || mid === order.length) {
    return null;
  }

  const left: Box = { colors: [], counts: [] };
  const right: Box = { colors: [], counts: [] };
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!;
    const target = k < mid ? left : right;
    target.colors.push(box.colors[i]!);
    target.counts.push(box.counts[i]!);
  }
  if (left.colors.length === 0 || right.colors.length === 0) {
    return null;
  }
  return [left, right];
}

function boxAverage(box: Box): Rgb {
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  for (let i = 0; i < box.colors.length; i++) {
    const c = box.colors[i]!;
    const n = box.counts[i]!;
    r += c[0] * n;
    g += c[1] * n;
    b += c[2] * n;
    w += n;
  }
  if (w === 0) {
    return [0, 0, 0];
  }
  return [clampByte(r / w), clampByte(g / w), clampByte(b / w)];
}

function uniqueColors(pixels: ReadonlyArray<Rgb>): { colors: Rgb[]; counts: number[] } {
  const map = new Map<string, { color: Rgb; count: number }>();
  for (const c0 of pixels) {
    const color: Rgb = [clampByte(c0[0]), clampByte(c0[1]), clampByte(c0[2])];
    const key = `${color[0]},${color[1]},${color[2]}`;
    const entry = map.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      map.set(key, { color, count: 1 });
    }
  }
  const colors: Rgb[] = [];
  const counts: number[] = [];
  for (const { color, count } of map.values()) {
    colors.push(color);
    counts.push(count);
  }
  return { colors, counts };
}

/**
 * Median-cut palette reduction. Returns the original pixels when already
 * within `maxColors`.
 */
export function quantizeFrame(
  pixels: ReadonlyArray<Rgb>,
  maxColors: number,
): Rgb[] {
  if (maxColors < 2 || maxColors > 256) {
    throw new Error(`maxColors must be 2..256, got ${maxColors}`);
  }
  const { colors, counts } = uniqueColors(pixels);
  if (colors.length <= maxColors) {
    return pixels.map((c) => [clampByte(c[0]), clampByte(c[1]), clampByte(c[2])] as Rgb);
  }

  const boxes: Box[] = [{ colors, counts }];
  while (boxes.length < maxColors) {
    let best = -1;
    let bestScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      if (box.colors.length < 2) continue;
      const score =
        box.colors.length *
        Math.max(
          channelRange(box.colors, 0),
          channelRange(box.colors, 1),
          channelRange(box.colors, 2),
        );
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    const split = splitBox(boxes[best]!);
    if (!split) break;
    boxes.splice(best, 1, split[0], split[1]);
  }

  const palette = boxes.map(boxAverage);
  return pixels.map((c0) => {
    const c: Rgb = [clampByte(c0[0]), clampByte(c0[1]), clampByte(c0[2])];
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < palette.length; i++) {
      const d = dist2(c, palette[i]!);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return palette[best]!;
  });
}
