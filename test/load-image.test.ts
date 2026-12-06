import assert from "node:assert/strict";
import { describe, it } from "node:test";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { frameFromImage } from "../src/load-image.ts";

function makeJpeg(): Buffer {
  const width = 8;
  const height = 8;
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = 10;
    data[o + 1] = 20;
    data[o + 2] = 30;
    data[o + 3] = 255;
  }
  return jpeg.encode({ data, width, height }, 90).data;
}

function makePng(): Buffer {
  const png = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < 16; i++) {
    const o = i * 4;
    png.data[o] = 200;
    png.data[o + 1] = 0;
    png.data[o + 2] = 50;
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

describe("frameFromImage", () => {
  it("loads JPEG buffers", () => {
    const pixels = frameFromImage(makeJpeg());
    assert.equal(pixels.length, 256);
    assert.ok(pixels[0]![0]! > 0);
  });

  it("loads PNG buffers", () => {
    const pixels = frameFromImage(makePng());
    assert.deepEqual(pixels[0], [200, 0, 50]);
  });

  it("rejects WebP with a clear error", () => {
    const webpLike = Buffer.alloc(16);
    webpLike.write("RIFF", 0);
    webpLike.write("WEBP", 8);
    assert.throws(() => frameFromImage(webpLike), /WebP is not supported/);
  });
});
