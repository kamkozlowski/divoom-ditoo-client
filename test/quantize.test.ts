import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ANIMATION_MAX_COLORS,
  encodeAnimationStream,
  splitIntoChunks,
} from "../src/aa-frame.ts";
import { framesFromGif } from "../src/gif.ts";
import type { Rgb } from "../src/image.ts";
import { prepareAnimationFrames, quantizeFrame } from "../src/quantize.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function uniqueCount(pixels: ReadonlyArray<Rgb>): number {
  return new Set(pixels.map((c) => `${c[0]},${c[1]},${c[2]}`)).size;
}

describe("quantizeFrame", () => {
  it("is a no-op when already within the cap", () => {
    const pixels: Rgb[] = Array.from({ length: 256 }, (_, i) =>
      i < 128 ? [255, 0, 0] : [0, 0, 255],
    );
    const out = quantizeFrame(pixels, 16);
    assert.equal(uniqueCount(out), 2);
  });

  it("reduces a high-color frame to the requested palette size", () => {
    const pixels: Rgb[] = Array.from({ length: 256 }, (_, i) => [i, 40, 80]);
    const out = quantizeFrame(pixels, 16);
    assert.ok(uniqueCount(out) <= 16);
    assert.equal(out.length, 256);
  });
});

describe("encodeAnimationStream palette cap", () => {
  it("shrinks dithered GIF streams so Ditoo-sized uploads stay small", () => {
    const gifPath = join(root, "examples/whatsapp-pulse.gif");
    const { frames, frameTimeMs } = framesFromGif(gifPath);
    assert.ok(uniqueCount(frames[0]!) > DEFAULT_ANIMATION_MAX_COLORS);

    const raw = encodeAnimationStream(frames, { frameTimeMs, maxColors: 0 });
    const capped = encodeAnimationStream(frames, { frameTimeMs });
    assert.ok(capped.length < raw.length / 2);
    assert.ok(splitIntoChunks(capped).length < splitIntoChunks(raw).length);
    assert.ok(splitIntoChunks(capped).length <= 8);
  });
});

describe("prepareAnimationFrames", () => {
  it("builds one shared palette across frames", () => {
    const gifPath = join(root, "examples/whatsapp-pulse.gif");
    const { frames } = framesFromGif(gifPath);
    const prepared = prepareAnimationFrames(frames, { maxColors: 16 });
    assert.ok(prepared.palette.length <= 16);
    assert.equal(prepared.frames.length, frames.length);
    for (const frame of prepared.frames) {
      assert.ok(uniqueCount(frame) <= prepared.palette.length);
    }
  });
});
