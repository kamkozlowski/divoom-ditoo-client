import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GifWriter } from "omggif";
import { PNG } from "pngjs";
import { encodeAnimationStream } from "../src/aa-frame.ts";
import { framesFromGif, framesFromPngSequence } from "../src/gif.ts";

function solidIndexed(width: number, height: number, index: number): number[] {
  return Array.from({ length: width * height }, () => index);
}

function makeGif(): Buffer {
  const size = 16;
  const buf = Buffer.alloc(4096);
  const writer = new GifWriter(buf, size, size, { loop: 0, palette: [0xff0000, 0x00ff00] });
  writer.addFrame(0, 0, size, size, solidIndexed(size, size, 0), { delay: 5 });
  writer.addFrame(0, 0, size, size, solidIndexed(size, size, 1), { delay: 10 });
  const end = writer.end();
  return Buffer.from(buf.subarray(0, end));
}

function makePng(color: [number, number, number]): Buffer {
  const png = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < 64; i++) {
    const o = i * 4;
    png.data[o] = color[0];
    png.data[o + 1] = color[1];
    png.data[o + 2] = color[2];
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

describe("framesFromGif", () => {
  it("decodes frames and delays (cs → ms)", () => {
    const { frames, frameTimeMs } = framesFromGif(makeGif());
    assert.equal(frames.length, 2);
    assert.deepEqual(frameTimeMs, [50, 100]);
    assert.equal(frames[0]!.length, 256);
    assert.deepEqual(frames[0]![0], [255, 0, 0]);
    assert.deepEqual(frames[1]![0], [0, 255, 0]);
  });

  it("allows overriding frameTimeMs", () => {
    const { frameTimeMs } = framesFromGif(makeGif(), { frameTimeMs: 200 });
    assert.deepEqual(frameTimeMs, [200, 200]);
  });

  it("produces a stream encodable by encodeAnimationStream", () => {
    const { frames, frameTimeMs } = framesFromGif(makeGif());
    const stream = encodeAnimationStream(frames, { frameTimeMs });
    assert.ok(stream.length > 2);
    assert.deepEqual([...stream.subarray(0, 2)], [0x00, 0x00]);
  });
});

describe("framesFromPngSequence", () => {
  it("loads a directory of PNGs in sorted order", () => {
    const dir = mkdtempSync(join(tmpdir(), "ditoo-seq-"));
    writeFileSync(join(dir, "02.png"), makePng([0, 0, 255]));
    writeFileSync(join(dir, "01.png"), makePng([255, 255, 0]));

    const { frames, frameTimeMs } = framesFromPngSequence(dir, { frameTimeMs: 80 });
    assert.equal(frames.length, 2);
    assert.deepEqual(frameTimeMs, [80, 80]);
    assert.deepEqual(frames[0]![0], [255, 255, 0]);
    assert.deepEqual(frames[1]![0], [0, 0, 255]);
  });

  it("accepts an explicit path list", () => {
    const dir = mkdtempSync(join(tmpdir(), "ditoo-seq-"));
    const a = join(dir, "a.png");
    const b = join(dir, "b.png");
    writeFileSync(a, makePng([1, 2, 3]));
    writeFileSync(b, makePng([4, 5, 6]));
    const { frames } = framesFromPngSequence([b, a]);
    assert.deepEqual(frames[0]![0], [4, 5, 6]);
    assert.deepEqual(frames[1]![0], [1, 2, 3]);
  });
});
