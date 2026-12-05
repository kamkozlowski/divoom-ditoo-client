import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  lighting,
  setBrightness,
  setStartupChannel,
  playSlot,
} from "../src/commands.ts";
import { DitooSession } from "../src/session.ts";
import { CHANNEL } from "../src/constants.ts";

function payloadOf(packet: Buffer): Buffer {
  // FE EF AA 55 | len(2) | seq(2)+zeros(3) | payload | crc(2)
  return packet.subarray(11, packet.length - 2);
}

describe("commands", () => {
  it("builds brightness opcode 0x74 with clamped value", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    assert.deepEqual([...payloadOf(setBrightness(session, 50))], [0x74, 50]);
    assert.deepEqual([...payloadOf(setBrightness(session, -5))], [0x74, 0]);
    assert.deepEqual([...payloadOf(setBrightness(session, 250))], [0x74, 100]);
  });

  it("builds lighting opcode 0x45 0x01", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    assert.deepEqual(
      [...payloadOf(lighting(session, 255, 0, 128, 80))],
      [0x45, 0x01, 255, 0, 128, 80, 0x00, 0x01],
    );
  });

  it("builds startup channel and play-slot helpers", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    assert.deepEqual(
      [...payloadOf(setStartupChannel(session, CHANNEL.CUSTOM_1))],
      [0x8a, 0x01, 0x04],
    );
    assert.deepEqual([...payloadOf(playSlot(session, 2))], [0x45, 0x04, 2]);
  });
});
