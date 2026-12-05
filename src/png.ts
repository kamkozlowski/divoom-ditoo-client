/**
 * Load a PNG and resample to a 16×16 RGB frame for `staticImage` / `0x44`.
 */
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import type { Rgb } from "./image.js";

const FRAME_SIZE = 16;

export type FrameFromPngOptions = {
  /** Background used when blending translucent pixels (default black). */
  background?: Rgb;
};

function sampleNearest(
  data: Buffer,
  width: number,
  height: number,
  x: number,
  y: number,
): { r: number; g: number; b: number; a: number } {
  const sx = Math.min(width - 1, Math.floor((x * width) / FRAME_SIZE));
  const sy = Math.min(height - 1, Math.floor((y * height) / FRAME_SIZE));
  const i = (sy * width + sx) * 4;
  return {
    r: data[i] ?? 0,
    g: data[i + 1] ?? 0,
    b: data[i + 2] ?? 0,
    a: data[i + 3] ?? 255,
  };
}

function blendOverBg(r: number, g: number, b: number, a: number, bg: Rgb): Rgb {
  if (a >= 255) {
    return [r, g, b];
  }
  if (a <= 0) {
    return [bg[0], bg[1], bg[2]];
  }
  const t = a / 255;
  const u = 1 - t;
  return [
    Math.round(r * t + bg[0] * u),
    Math.round(g * t + bg[1] * u),
    Math.round(b * t + bg[2] * u),
  ];
}

/**
 * Decode a PNG (file path or buffer) into 256 RGB tuples (16×16).
 * Non-16×16 images are resized with nearest-neighbor sampling.
 * Alpha is composited over `background` (default black).
 */
export function frameFromPng(
  input: Buffer | string,
  options: FrameFromPngOptions = {},
): Rgb[] {
  const bg: Rgb = options.background ?? [0, 0, 0];
  const buf = typeof input === "string" ? readFileSync(input) : input;
  const png = PNG.sync.read(buf);

  if (png.width < 1 || png.height < 1) {
    throw new Error("PNG has empty dimensions");
  }

  const pixels: Rgb[] = [];
  for (let y = 0; y < FRAME_SIZE; y++) {
    for (let x = 0; x < FRAME_SIZE; x++) {
      const { r, g, b, a } = sampleNearest(png.data, png.width, png.height, x, y);
      pixels.push(blendOverBg(r, g, b, a, bg));
    }
  }
  return pixels;
}
