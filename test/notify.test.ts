import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NotifyParser,
  parseStateBody,
  tryParseNotifyFrame,
} from "../src/notify.ts";
import { buildSppPacket } from "../src/packet.ts";

describe("parseStateBody", () => {
  it("maps Orion 0x46 field offsets", () => {
    const body = Buffer.alloc(20, 0);
    body[0] = 0x01; // lighting channel
    body[3] = 10;
    body[4] = 20;
    body[5] = 30;
    body[6] = 50;
    body[10] = 50;
    const state = parseStateBody(body);
    assert.equal(state.channel, 1);
    assert.deepEqual(state.lightingRgb, [10, 20, 30]);
    assert.equal(state.brightness, 50);
  });
});

describe("tryParseNotifyFrame", () => {
  it("parses Classic SPP-framed 0x33 ACK", () => {
    // Inner: 04 33 55 | seq 00 00 00 (seq+0x95) 00
    const inner = Buffer.from([0x04, 0x33, 0x55, 0x01, 0x00, 0x00, 0x00, 0x96, 0x00]);
    const frame = buildSppPacket(inner);
    const result = tryParseNotifyFrame(frame);
    assert.ok(result);
    assert.equal(result.parsed.kind, "ack");
    assert.equal(result.parsed.command, 0x33);
    assert.equal(result.consumed, frame.length);
  });

  it("parses SPP-framed 0x46 state dump", () => {
    const body = Buffer.from([
      0x00, 0x00, 0x00, 0xff, 0x00, 0x80, 0x40, 0x00, 0x01, 0x00, 0x40,
    ]);
    const inner = Buffer.concat([Buffer.from([0x04, 0x46, 0x55]), body]);
    const frame = buildSppPacket(inner);
    const result = tryParseNotifyFrame(frame);
    assert.ok(result);
    assert.equal(result.parsed.kind, "state");
    assert.equal(result.parsed.state?.channel, 0);
    assert.deepEqual(result.parsed.state?.lightingRgb, [255, 0, 128]);
    assert.equal(result.parsed.state?.brightness, 64);
  });

  it("parses modern FE EF AA 55 envelopes", () => {
    // Minimal fake envelope: len=7 (seq2+zeros3+payload0+crc2) wait — need payload
    // Use brightness-shaped payload without session: craft manually
    const packet = Buffer.from("feefaa550900010100000074007f00", "hex");
    const result = tryParseNotifyFrame(packet);
    assert.ok(result);
    assert.equal(result.parsed.kind, "envelope");
    assert.equal(result.parsed.command, 0x74);
    assert.equal(result.consumed, packet.length);
  });

  it("returns null while a Classic frame is incomplete", () => {
    assert.equal(tryParseNotifyFrame(Buffer.from([0x01, 0x04, 0x00])), null);
  });
});

describe("NotifyParser", () => {
  it("reassembles frames split across GATT chunks", () => {
    const inner = Buffer.from([0x04, 0x33, 0x55, 0x02, 0x00, 0x00, 0x00, 0x97, 0x00]);
    const frame = buildSppPacket(inner);
    const parser = new NotifyParser();
    const mid = Math.floor(frame.length / 2);
    assert.deepEqual(parser.push(frame.subarray(0, mid)), []);
    const parsed = parser.push(frame.subarray(mid));
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]!.kind, "ack");
  });
});
