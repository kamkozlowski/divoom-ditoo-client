import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPacket, buildSppPacket, chunkPacket } from "../src/packet.ts";
import { DitooSession } from "../src/session.ts";

describe("buildPacket", () => {
  it("matches the captured brightness envelope from futpib (seq 0x0101, brightness 0)", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    const packet = buildPacket([0x74, 0x00], session);
    assert.equal(packet.toString("hex"), "feefaa550900010100000074007f00");
  });

  it("checksums length + content only (sum-check, not CRC-16)", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    const packet = buildPacket([0x74, 50], session);
    assert.equal(packet.subarray(0, 4).toString("hex"), "feefaa55");
    const len = packet.readUInt16LE(4);
    assert.equal(len, 2 + 3 + 2 + 2);
    const content = packet.subarray(6, packet.length - 2);
    const expected =
      (packet[4]! + packet[5]! + content.reduce((sum, b) => sum + b, 0)) & 0xffff;
    assert.equal(packet.readUInt16LE(packet.length - 2), expected);
  });
});

describe("chunkPacket", () => {
  it("splits large packets into 138-byte chunks", () => {
    const big = Buffer.alloc(300, 0xaa);
    const chunks = chunkPacket(big, 138);
    assert.equal(chunks.length, 3);
    assert.equal(chunks[0]!.length, 138);
    assert.equal(chunks[1]!.length, 138);
    assert.equal(chunks[2]!.length, 24);
  });
});

describe("buildSppPacket", () => {
  it("frames Classic RFCOMM payloads with 01/02 markers", () => {
    const packet = buildSppPacket([0x74, 0x32]);
    assert.equal(packet[0], 0x01);
    assert.equal(packet[packet.length - 1], 0x02);
  });
});
