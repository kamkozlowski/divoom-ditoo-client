/**
 * Load a PNG and resample to a 16×16 RGB frame for `staticImage` / `0x44`.
 */
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import type { Rgb } from "./image.js";
import { rgbaToFrame16, type ResampleOptions } from "./resample.js";

export type FrameFromPngOptions = ResampleOptions;

/**
 * Decode a PNG (file path or buffer) into 256 RGB tuples (16×16).
 * Non-16×16 images are resized with nearest-neighbor sampling.
 * Alpha is composited over `background` (default black).
 */
export function frameFromPng(
  input: Buffer | string,
  options: FrameFromPngOptions = {},
): Rgb[] {
  const buf = typeof input === "string" ? readFileSync(input) : input;
  const png = PNG.sync.read(buf);
  return rgbaToFrame16(png.data, png.width, png.height, options);
}
