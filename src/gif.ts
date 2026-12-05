/**
 * Load GIF / PNG-sequence animations as 16×16 RGB frames for `0x8b` upload.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { GifReader } from "omggif";
import type { Rgb } from "./image.js";
import { frameFromPng } from "./png.js";
import { rgbaToFrame16, type ResampleOptions } from "./resample.js";

export type AnimationFrames = {
  frames: Rgb[][];
  frameTimeMs: number[];
};

export type FramesFromGifOptions = ResampleOptions & {
  /** Override every frame delay (ms). When omitted, GIF delays are used. */
  frameTimeMs?: number;
};

export type FramesFromPngSequenceOptions = ResampleOptions & {
  /** Delay applied to every frame (default 100). */
  frameTimeMs?: number;
};

function gifDelayToMs(centiseconds: number): number {
  // GIF delay is in 1/100s; 0 often means "use a default".
  if (!centiseconds || centiseconds < 0) {
    return 100;
  }
  return centiseconds * 10;
}

function clearFrameRect(
  canvas: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      const i = (row * width + col) * 4;
      canvas[i] = 0;
      canvas[i + 1] = 0;
      canvas[i + 2] = 0;
      canvas[i + 3] = 0;
    }
  }
}

/**
 * Decode a GIF into 16×16 RGB frames with per-frame delays (ms).
 * Handles cumulative canvas + disposal methods 2/3.
 */
export function framesFromGif(
  input: Buffer | string,
  options: FramesFromGifOptions = {},
): AnimationFrames {
  const buf = typeof input === "string" ? readFileSync(input) : input;
  const reader = new GifReader(buf);
  const { width, height } = reader;
  if (width < 1 || height < 1) {
    throw new Error("GIF has empty dimensions");
  }
  if (reader.numFrames() < 1) {
    throw new Error("GIF has no frames");
  }

  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames: Rgb[][] = [];
  const frameTimeMs: number[] = [];
  let prevDisposal = 0;
  let prevX = 0;
  let prevY = 0;
  let prevW = 0;
  let prevH = 0;
  let backup: Uint8ClampedArray | null = null;

  for (let i = 0; i < reader.numFrames(); i++) {
    const info = reader.frameInfo(i);

    if (i > 0) {
      if (prevDisposal === 2) {
        clearFrameRect(canvas, width, prevX, prevY, prevW, prevH);
      } else if (prevDisposal === 3 && backup) {
        canvas.set(backup);
      }
    }

    if (info.disposal === 3) {
      backup = Uint8ClampedArray.from(canvas);
    }

    reader.decodeAndBlitFrameRGBA(i, canvas);
    frames.push(rgbaToFrame16(canvas, width, height, options));
    frameTimeMs.push(
      options.frameTimeMs !== undefined ? options.frameTimeMs : gifDelayToMs(info.delay),
    );

    prevDisposal = info.disposal;
    prevX = info.x;
    prevY = info.y;
    prevW = info.width;
    prevH = info.height;
  }

  return { frames, frameTimeMs };
}

function listPngPaths(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(".png"))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((name) => join(dir, name));
}

/**
 * Load a PNG sequence (directory path or explicit file list) as 16×16 frames.
 */
export function framesFromPngSequence(
  input: string | ReadonlyArray<string>,
  options: FramesFromPngSequenceOptions = {},
): AnimationFrames {
  let paths: string[];
  if (typeof input === "string") {
    const st = statSync(input);
    if (st.isDirectory()) {
      paths = listPngPaths(input);
    } else if (input.toLowerCase().endsWith(".png")) {
      paths = [input];
    } else {
      throw new Error(`expected a PNG file or directory, got: ${input}`);
    }
  } else {
    paths = [...input];
  }

  if (paths.length === 0) {
    throw new Error("PNG sequence has no frames");
  }

  const delay = options.frameTimeMs ?? 100;
  const frames = paths.map((p) => frameFromPng(p, options));
  const frameTimeMs = frames.map(() => delay);
  return { frames, frameTimeMs };
}
