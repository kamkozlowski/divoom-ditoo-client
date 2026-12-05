import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PNG } from "pngjs";
import { frameFromPng } from "../src/png.ts";
import { encodeImage } from "../src/image.ts";

function makePng(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

describe("frameFromPng", () => {
  it("loads an exact 16×16 RGB PNG", () => {
    const buf = makePng(16, 16, (x, y) => [x * 16, y * 16, 128, 255]);
    const pixels = frameFromPng(buf);
    assert.equal(pixels.length, 256);
    assert.deepEqual(pixels[0], [0, 0, 128]);
    assert.deepEqual(pixels[15], [240, 0, 128]);
    assert.deepEqual(pixels[255], [240, 240, 128]);
  });

  it("nearest-neighbor downscales a larger PNG", () => {
    const buf = makePng(32, 32, (x, y) => {
      const left = x < 16;
      const top = y < 16;
      if (left && top) return [255, 0, 0, 255];
      if (!left && top) return [0, 255, 0, 255];
      if (left && !top) return [0, 0, 255, 255];
      return [255, 255, 0, 255];
    });
    const pixels = frameFromPng(buf);
    assert.deepEqual(pixels[0], [255, 0, 0]);
    assert.deepEqual(pixels[15], [0, 255, 0]);
    assert.deepEqual(pixels[240], [0, 0, 255]);
    assert.deepEqual(pixels[255], [255, 255, 0]);
  });

  it("composites alpha over black by default", () => {
    const buf = makePng(16, 16, () => [255, 0, 0, 128]);
    const pixels = frameFromPng(buf);
    assert.deepEqual(pixels[0], [128, 0, 0]);
  });

  it("composites alpha over a custom background", () => {
    const buf = makePng(16, 16, () => [0, 0, 255, 128]);
    const pixels = frameFromPng(buf, { background: [255, 255, 255] });
    assert.deepEqual(pixels[0], [127, 127, 255]);
  });

  it("produces a frame encodable by encodeImage", () => {
    const buf = makePng(8, 8, (x, y) => [(x * 30) & 255, (y * 40) & 255, 90, 255]);
    const encoded = encodeImage(frameFromPng(buf));
    assert.equal(encoded[0], 0x44);
  });
});
