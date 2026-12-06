import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bitsPerIndexForTests,
  encodeAnimationStream,
  encodeFrame,
  packIndices,
  splitIntoChunks,
} from "../src/aa-frame.ts";
import {
  ANIMATION_COMMIT_TRAILER,
  animationAnnounce,
  animationChunk,
  animationChunkFileSize,
  animationCommit,
} from "../src/commands.ts";
import { DitooSession } from "../src/session.ts";
import type { Rgb } from "../src/image.ts";

function solid(rgb: Rgb): Rgb[] {
  return Array.from({ length: 256 }, () => rgb);
}

function payloadOf(packet: Buffer): Buffer {
  return packet.subarray(11, packet.length - 2);
}

describe("aa-frame packing", () => {
  it("matches Orion bits-per-index table", () => {
    assert.equal(bitsPerIndexForTests(1), 1);
    assert.equal(bitsPerIndexForTests(2), 1);
    assert.equal(bitsPerIndexForTests(3), 2);
    assert.equal(bitsPerIndexForTests(53), 6);
    assert.equal(bitsPerIndexForTests(256), 8);
  });

  it("packs 2-bit indices LSB-first into 0xE4", () => {
    assert.deepEqual([...packIndices([0, 1, 2, 3], 2)], [0xe4]);
  });

  it("packs 1-bit alternating indices into 0x55", () => {
    assert.deepEqual([...packIndices([1, 0, 1, 0, 1, 0, 1, 0], 1)], [0x55]);
  });
});

describe("encodeFrame", () => {
  it("starts with AA and length matching total size", () => {
    const out = encodeFrame(solid([255, 0, 0]), { timeMs: 200 });
    assert.equal(out[0], 0xaa);
    const declared = out[1]! | (out[2]! << 8);
    assert.equal(declared, out.length);
    assert.equal(out.length, 7 + 3 + 32);
  });

  it("writes little-endian timeMs and default flags 0x00", () => {
    const out = encodeFrame(solid([0, 0, 255]), { timeMs: 0x1234 });
    assert.equal(out[3], 0x34);
    assert.equal(out[4], 0x12);
    assert.equal(out[5], 0x00);
    assert.equal(out[6], 1);
    assert.deepEqual([...out.subarray(7, 10)], [0, 0, 255]);
  });
});

describe("animation stream + 0x8b framing", () => {
  it("starts with the first AA frame and splits without padding", () => {
    const stream = encodeAnimationStream([solid([255, 0, 0]), solid([0, 0, 255])], {
      frameTimeMs: 100,
    });
    assert.equal(stream[0], 0xaa);
    const chunks = splitIntoChunks(stream, 40);
    assert.ok(chunks.length >= 2);
    assert.equal(Buffer.concat(chunks).equals(stream), true);
    assert.ok((chunks.at(-1)?.length ?? 0) <= 40);
  });

  it("reuses the shared palette after the first frame", () => {
    const palette: Rgb[] = [
      [255, 0, 0],
      [0, 0, 255],
    ];
    const stream = encodeAnimationStream([solid([255, 0, 0]), solid([0, 0, 255])], {
      frameTimeMs: 100,
      fixedPalette: palette,
    });
    const first = stream.subarray(0, stream[1]! | (stream[2]! << 8));
    assert.equal(first[5], 0x00);
    assert.equal(first[6], 2);
    const second = stream.subarray(first.length);
    assert.equal(second[0], 0xaa);
    assert.equal(second[5], 0x01);
    assert.equal(second[6], 0);
    assert.equal(second.length, 7 + 32);
  });

  it("builds start / data / trailer packets with file size and offset", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    assert.deepEqual([...payloadOf(animationAnnounce(session, 0x0412))], [
      0x8b, 0x00, 0x12, 0x04, 0x00, 0x00,
    ]);

    const chunk = animationChunk(0x0412, 3, Buffer.from([0xaa, 0xbb]));
    assert.equal(chunk.subarray(0, 4).toString("hex"), "feefaa55");
    assert.deepEqual([...chunk.subarray(6, 8)], [0x00, 0x8b]);
    assert.deepEqual([...chunk.subarray(8, 15)], [0x01, 0x12, 0x04, 0x00, 0x00, 3, 0x00]);
    assert.deepEqual([...chunk.subarray(15, 17)], [0xaa, 0xbb]);
    assert.equal(animationChunkFileSize(chunk), 0x0412);

    const commit = animationCommit(0x0412, 5);
    assert.deepEqual([...commit.subarray(6, 8)], [0x00, 0x8b]);
    assert.deepEqual([...commit.subarray(8, 14)], [0x01, 0x12, 0x04, 0x00, 0x00, 5]);
    assert.deepEqual(
      [...commit.subarray(14, commit.length - 2)],
      [...ANIMATION_COMMIT_TRAILER],
    );
  });

  it("matches the old single-chunk wire bytes apart from the size field", () => {
    const chunk = animationChunk(184, 0, Buffer.from([0xaa]));
    assert.deepEqual([...chunk.subarray(8, 16)], [0x01, 184, 0x00, 0x00, 0x00, 0x00, 0x00, 0xaa]);
  });
});
