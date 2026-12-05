import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DitooSession } from "../src/session.ts";
import {
  deviceInfo,
  registerController,
  sessionUnlock,
} from "../src/commands.ts";
import { FONT_BLOB, INIT_TAIL } from "../src/font-blob.ts";
import {
  FULL_INIT_POST_REGISTER_PAYLOADS,
  FULL_INIT_PRE_UNLOCK_PAYLOADS,
  FULL_INIT_QUERY_PAYLOADS,
  buildFullInitSteps,
  fullInitPayloadOpcodes,
} from "../src/init.ts";

function payloadOf(packet: Buffer): Buffer {
  return packet.subarray(11, packet.length - 2);
}

describe("full iOS init sequence", () => {
  it("vendors the Orion 88-byte font blob and 10-byte init tail", () => {
    assert.equal(FONT_BLOB.length, 88);
    assert.equal(INIT_TAIL.length, 10);
    assert.deepEqual([...FONT_BLOB.slice(0, 4)], [0x5d, 0xea, 0x07, 0x05]);
    assert.deepEqual([...INIT_TAIL], [0x9b, 0x01, 0x4e, 0x6f, 0x62, 0x02, 0x41, 0x04, 0x00, 0x00]);
  });

  it("builds registerController as 0x4f + 16-char UUID snippet", () => {
    const session = new DitooSession("550e8400-e29b-41d4-a716-446655440000");
    session.bumpToAuthenticated();
    const payload = payloadOf(registerController(session));
    assert.equal(payload[0], 0x4f);
    assert.equal(payload.subarray(1).toString("ascii"), "550E8400-E29B-41");
    assert.equal(payload.length, 17);
  });

  it("builds deviceInfo as 0xba 0x01", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    assert.deepEqual([...payloadOf(deviceInfo(session))], [0xba, 0x01]);
  });

  it("builds sessionUnlock as bd 2f 02 then 31, once only", () => {
    const session = new DitooSession();
    session.bumpToAuthenticated();
    const [first, second] = sessionUnlock(session);
    assert.deepEqual([...payloadOf(first!)], [0xbd, 0x2f, 0x02]);
    assert.deepEqual([...payloadOf(second!)], [0x31]);
    assert.equal(session.isSessionUnlocked(), true);
    assert.throws(() => sessionUnlock(session), /already sent/);
  });

  it("matches Orion query payload order and ends with unlock opcodes", () => {
    assert.deepEqual(FULL_INIT_QUERY_PAYLOADS[0], [0xbd, 0x1f, 0x01]);
    assert.deepEqual(FULL_INIT_QUERY_PAYLOADS.at(-1), [0x76]);
    assert.deepEqual(FULL_INIT_POST_REGISTER_PAYLOADS, [
      [0x76],
      [0x27, 0x02],
      [0x5f, 0x15, 0x0b],
    ]);
    assert.deepEqual(FULL_INIT_PRE_UNLOCK_PAYLOADS, [[0x76], [0x27, 0x02]]);

    const session = new DitooSession("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    const date = new Date("2026-05-17T21:05:00");
    const steps = buildFullInitSteps(session, date);

    const kinds = steps.map((s) => s.kind);
    assert.equal(kinds.filter((k) => k === "pause").length, 1);
    assert.ok(kinds.indexOf("pause") > 0);

    const packets = steps.filter((s) => s.kind === "packet");
    // SetUTC + syncTime + 22 queries + register + 3 post + font + tail
    // + deviceInfo + register + 2 pre + 2 unlock
    assert.equal(packets.length, 2 + 22 + 1 + 3 + 2 + 1 + 1 + 2 + 2);

    const opcodes = fullInitPayloadOpcodes(
      new DitooSession("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"),
      date,
    );
    assert.equal(opcodes[0], 0x7b); // '{' of JSON SetUTC
    assert.equal(opcodes[1], 0x18); // syncTime
    assert.equal(opcodes[2], 0xbd); // first query
    assert.equal(opcodes.at(-2), 0xbd); // unlock bd 2f 02
    assert.equal(opcodes.at(-1), 0x31);

    // Font blob is a raw payload starting with 0x5d
    const fontIdx = opcodes.indexOf(0x5d);
    assert.ok(fontIdx > 0);
    assert.equal(opcodes[fontIdx + 1], 0x9b); // INIT_TAIL

    assert.equal(session.isAuthenticated(), true);
    assert.equal(session.isSessionUnlocked(), true);
  });

  it("throttles ritual payloads and unlock; leaves SetUTC/syncTime unthrottled", () => {
    const session = new DitooSession();
    const steps = buildFullInitSteps(session, new Date("2026-01-01T00:00:00Z"));
    const packets = steps.filter(
      (s): s is Extract<typeof s, { kind: "packet" }> => s.kind === "packet",
    );
    assert.equal(packets[0]!.throttle, false); // SetUTC
    assert.equal(packets[1]!.throttle, false); // syncTime
    assert.equal(packets[2]!.throttle, true); // first bd query
    assert.equal(packets.at(-1)!.throttle, true); // final 0x31
  });
});
