/**
 * Load common image formats into a 16×16 RGB frame for `staticImage`.
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { GifReader } from "omggif";
import type { Rgb } from "./image.js";
import { frameFromPng, type FrameFromPngOptions } from "./png.js";
import { rgbaToFrame16, type ResampleOptions } from "./resample.js";

export type FrameFromImageOptions = ResampleOptions;

function decodeJpeg(buf: Buffer, options: FrameFromImageOptions): Rgb[] {
  const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return rgbaToFrame16(decoded.data, decoded.width, decoded.height, options);
}

function decodeGifFirstFrame(buf: Buffer, options: FrameFromImageOptions): Rgb[] {
  const reader = new GifReader(buf);
  const { width, height } = reader;
  if (reader.numFrames() < 1) {
    throw new Error("GIF has no frames");
  }
  const canvas = new Uint8ClampedArray(width * height * 4);
  reader.decodeAndBlitFrameRGBA(0, canvas);
  return rgbaToFrame16(canvas, width, height, options);
}

/**
 * Decode PNG / JPEG / GIF (first frame) into 256 RGB tuples (16×16).
 * WebP is not supported without native deps — convert to PNG first.
 */
export function frameFromImage(
  input: Buffer | string,
  options: FrameFromImageOptions = {},
): Rgb[] {
  const pathHint = typeof input === "string" ? input : "";
  const buf = typeof input === "string" ? readFileSync(input) : input;
  const ext = extname(pathHint).toLowerCase();

  const isPng =
    ext === ".png" ||
    (buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47);
  const isJpeg =
    ext === ".jpg" ||
    ext === ".jpeg" ||
    (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff);
  const isGif =
    ext === ".gif" ||
    (buf.length >= 6 && buf.subarray(0, 6).toString("ascii").startsWith("GIF"));
  const isWebp =
    ext === ".webp" ||
    (buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP");

  if (isWebp) {
    throw new Error(
      "WebP is not supported in this build (no native decoder). Convert to PNG/JPEG first.",
    );
  }
  if (isPng) {
    return frameFromPng(buf, options as FrameFromPngOptions);
  }
  if (isJpeg) {
    return decodeJpeg(buf, options);
  }
  if (isGif) {
    return decodeGifFirstFrame(buf, options);
  }

  // Fallback: try PNG parser then JPEG.
  try {
    const png = PNG.sync.read(buf);
    return rgbaToFrame16(png.data, png.width, png.height, options);
  } catch {
    try {
      return decodeJpeg(buf, options);
    } catch {
      throw new Error(
        `Unsupported image format${pathHint ? ` for ${pathHint}` : ""} — use PNG, JPEG, or GIF`,
      );
    }
  }
}
