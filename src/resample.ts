/**
 * Shared nearest-neighbor resize + alpha compositing for 16×16 LED frames.
 */
import type { Rgb } from "./image.js";

export const FRAME_SIZE = 16;

export type ResampleOptions = {
  /** Background used when blending translucent pixels (default black). */
  background?: Rgb;
};

export function blendOverBg(r: number, g: number, b: number, a: number, bg: Rgb): Rgb {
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
 * Resample an RGBA buffer (`width × height × 4`) to 256 RGB tuples (16×16).
 */
export function rgbaToFrame16(
  data: ArrayLike<number>,
  width: number,
  height: number,
  options: ResampleOptions = {},
): Rgb[] {
  if (width < 1 || height < 1) {
    throw new Error("image has empty dimensions");
  }
  const bg: Rgb = options.background ?? [0, 0, 0];
  const pixels: Rgb[] = [];
  for (let y = 0; y < FRAME_SIZE; y++) {
    for (let x = 0; x < FRAME_SIZE; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / FRAME_SIZE));
      const sy = Math.min(height - 1, Math.floor((y * height) / FRAME_SIZE));
      const i = (sy * width + sx) * 4;
      pixels.push(
        blendOverBg(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, data[i + 3] ?? 255, bg),
      );
    }
  }
  return pixels;
}
