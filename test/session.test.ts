import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DitooSession } from "../src/session.ts";
import { setUtc, setBrightness } from "../src/commands.ts";

describe("DitooSession keystone", () => {
  it("starts at 0x0001 and jumps to 0x0101 after SetUTC", () => {
    const session = new DitooSession();
    assert.equal(session.seq, 0x0001);
    assert.equal(session.isAuthenticated(), false);

    const utcPacket = setUtc(session, new Date("2026-04-15T14:30:56"));
    assert.equal(utcPacket.subarray(0, 4).toString("hex"), "feefaa55");
    assert.equal(utcPacket[6], 0x00);
    assert.equal(utcPacket[7], 0x01);
    assert.match(utcPacket.toString("utf8"), /Device\\\/SetUTC/);
    assert.equal(session.isAuthenticated(), true);
    assert.equal(session.seq, 0x0101);

    const brightness = setBrightness(session, 50);
    assert.equal(brightness[6], 0x01);
    assert.equal(brightness[7], 0x01);
    assert.equal(session.seq, 0x0102);
  });

  it("advances image slots by 3 with confirm = slot + 0xB1", () => {
    const session = new DitooSession();
    const first = session.nextImageSlot();
    assert.deepEqual(first, { slot: 0, confirm: 0xb1 });
    const second = session.nextImageSlot();
    assert.deepEqual(second, { slot: 3, confirm: 0xb4 });
  });

  it("formats controller UUID snippet like Orion register_controller", () => {
    const session = new DitooSession("550e8400-e29b-41d4-a716-446655440000");
    assert.equal(session.controllerSnippet(), "550E8400-E29B-41");
  });

  it("clears unlock flag on reset but keeps controller UUID", () => {
    const session = new DitooSession("11111111-2222-3333-4444-555555555555");
    session.bumpToAuthenticated();
    session.markSessionUnlocked();
    session.reset();
    assert.equal(session.isAuthenticated(), false);
    assert.equal(session.isSessionUnlocked(), false);
    assert.equal(session.controllerUuid, "11111111-2222-3333-4444-555555555555");
  });
});
