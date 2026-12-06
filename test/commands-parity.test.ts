import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getClockFace,
  getVolume,
  keyboardBacklight,
  languageIndex,
  modeHot,
  modeLight,
  modeMusic,
  modeSpecial,
  parseClockFaceReply,
  setAlarm,
  setClockFace,
  setDateTime,
  setLanguage,
  setPlayStatus,
  setVolume,
} from "../src/commands.ts";
import { DitooSession } from "../src/session.ts";

function payloadOf(packet: Buffer): Buffer {
  return packet.subarray(11, packet.length - 2);
}

function session(): DitooSession {
  const s = new DitooSession();
  s.bumpToAuthenticated();
  return s;
}

describe("futpib stock BLE command builders", () => {
  it("builds set/get volume", () => {
    const s = session();
    assert.deepEqual([...payloadOf(setVolume(s, 8))], [0x08, 8]);
    assert.deepEqual([...payloadOf(setVolume(s, 99))], [0x08, 16]);
    assert.deepEqual([...payloadOf(getVolume(s))], [0x09]);
  });

  it("builds play/pause", () => {
    const s = session();
    assert.deepEqual([...payloadOf(setPlayStatus(s, true))], [0x0a, 0x01]);
    assert.deepEqual([...payloadOf(setPlayStatus(s, false))], [0x0a, 0x00]);
  });

  it("builds keyboard backlight modes (futpib next=0 prev=1 toggle=2)", () => {
    const s = session();
    assert.deepEqual([...payloadOf(keyboardBacklight(s, "next"))], [0x23, 0]);
    assert.deepEqual([...payloadOf(keyboardBacklight(s, "prev"))], [0x23, 1]);
    assert.deepEqual([...payloadOf(keyboardBacklight(s, "toggle"))], [0x23, 2]);
  });

  it("builds futpib setDateTime layout", () => {
    const s = session();
    const date = new Date(2025, 0, 15, 12, 30, 0); // local
    const p = [...payloadOf(setDateTime(s, date))];
    assert.equal(p[0], 0x18);
    assert.equal(p[1], 25);
    assert.equal(p[2], 20);
    assert.equal(p[3], 1);
    assert.equal(p[4], 15);
    assert.equal(p[5], 12);
    assert.equal(p[6], 30);
    assert.equal(p[7], 0);
  });

  it("builds language and clock-face extended commands", () => {
    const s = session();
    assert.equal(languageIndex("en"), 0);
    assert.equal(languageIndex("de"), 9);
    assert.deepEqual([...payloadOf(setLanguage(s, "en"))], [0xbd, 0x26, 0]);
    assert.deepEqual([...payloadOf(setClockFace(s, 123))], [0xbd, 0x14, 123, 0]);
    assert.deepEqual([...payloadOf(getClockFace(s))], [0xbd, 0x15]);
    assert.equal(parseClockFaceReply(Buffer.from([0x15, 123, 0])), 123);
  });

  it("builds mode payloads matching futpib main.rs", () => {
    const s = session();
    assert.deepEqual(
      [...payloadOf(modeLight(s, 2, 255, 0, 0, 80, true))],
      [0x45, 0x01, 2, 255, 0, 0, 80, 1, 0, 0, 0],
    );
    assert.deepEqual([...payloadOf(modeHot(s))], [0x45, 0x02]);
    assert.deepEqual([...payloadOf(modeSpecial(s, 3))], [0x45, 0x03, 3]);
    assert.deepEqual(
      [...payloadOf(modeMusic(s, 1))],
      [0x45, 0x04, 1, 0, 0, 0, 0, 0, 0, 0, 0],
    );
  });

  it("builds alarm payload matching futpib weekday fixture", () => {
    const s = session();
    // futpib test: index=2 enable=1 7:30 repeat=62 mode=3 trigger=1 fm=[0x34,0x12] vol=40
    // fm from frequency: 0x34=52, 0x12=18 → frequency = 18*100+52 = 1852
    const packet = setAlarm(s, {
      index: 2,
      enable: true,
      time: { hours: 7, minutes: 30 },
      repeat: 62,
      mode: 3,
      triggerMode: 1,
      frequency: 1852,
      volume: 40,
    });
    assert.deepEqual(
      [...payloadOf(packet)],
      [0x43, 2, 1, 7, 30, 62, 3, 1, 0x34, 0x12, 40],
    );
  });
});
