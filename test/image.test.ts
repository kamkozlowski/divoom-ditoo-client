import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeImage, solidFrame } from "../src/image.ts";
import { imagePreamble, staticImage } from "../src/commands.ts";
import { DitooSession } from "../src/session.ts";

function payloadOf(packet: Buffer): Buffer {
  return packet.subarray(11, packet.length - 2);
}

describe("encodeImage", () => {
  it("builds solid magenta structure with F4 01 00 mystery bytes (Orion fixture)", () => {
    const encoded = encodeImage(solidFrame(0xff, 0x00, 0xff));
    assert.deepEqual([...encoded.subarray(0, 6)], [0x44, 0x00, 0x0a, 0x0a, 0x04, 0xaa]);
    const frameSize = encoded[6]! | (encoded[7]! << 8);
    assert.equal(frameSize, 7 + 3 + 32);
    assert.deepEqual([...encoded.subarray(8, 11)], [0xf4, 0x01, 0x00]);
    assert.equal(encoded[11], 0x01);
    assert.deepEqual([...encoded.subarray(12, 15)], [0xff, 0x00, 0xff]);
    assert.equal(encoded.length, 6 + 2 + 3 + 1 + 3 + 32);
  });

  it("builds palette in first-seen order", () => {
    const pixels = [
      ...Array.from({ length: 100 }, () => [0xff, 0x00, 0x00] as const),
      ...Array.from({ length: 100 }, () => [0x00, 0xff, 0x00] as const),
      ...Array.from({ length: 56 }, () => [0x00, 0x00, 0xff] as const),
    ];
    const encoded = encodeImage(pixels);
    assert.deepEqual([...encoded.subarray(12, 15)], [0xff, 0x00, 0x00]);
    assert.deepEqual([...encoded.subarray(15, 18)], [0x00, 0xff, 0x00]);
    assert.deepEqual([...encoded.subarray(18, 21)], [0x00, 0x00, 0xff]);
  });

  it("packs LSB-first without bit-reversal", () => {
    const pixels = [
      ...Array.from({ length: 8 }, () => [0x00, 0x00, 0x00] as const),
      ...Array.from({ length: 248 }, () => [0xff, 0xff, 0xff] as const),
    ];
    const encoded = encodeImage(pixels);
    const pixelStart = 6 + 2 + 3 + 1 + 2 * 3;
    assert.equal(encoded[pixelStart], 0x00);
    assert.equal(encoded[pixelStart + 1], 0xff);
  });

  it("rejects wrong pixel counts", () => {
    assert.throws(() => encodeImage([[0, 0, 0]]));
  });
});

describe("staticImage command sequence", () => {
  it("emits bd31/9f preamble then 0x44 payload", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    const packets = staticImage(session, solidFrame(255, 0, 0));
    assert.equal(packets.length, 3);
    assert.deepEqual([...payloadOf(packets[0]!)], [0xbd, 0x31, 0x00, 0x01]);
    assert.deepEqual([...payloadOf(packets[1]!)], [0x9f, 0xb1]);
    assert.equal(payloadOf(packets[2]!)[0], 0x44);
  });

  it("advances image slot by 3 across uploads", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    const first = imagePreamble(session);
    const second = imagePreamble(session);
    assert.deepEqual([...payloadOf(first[0]!)], [0xbd, 0x31, 0x00, 0x01]);
    assert.deepEqual([...payloadOf(second[0]!)], [0xbd, 0x31, 0x03, 0x01]);
    assert.deepEqual([...payloadOf(second[1]!)], [0x9f, 0xb4]);
  });
});
