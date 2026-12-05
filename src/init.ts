/**
 * Full iOS-verbatim BLE init sequence (~30 commands).
 *
 * Ported from orionparrott/divoom-protocol `DivoomClient.init_session`
 * (MIT; HCI-capture order for Backpack M / TimeBox-Evo). Required for reliable
 * image/animation unlock on that generation. Ditoo often works with the shorter
 * futpib-style minimal path — see `initSession({ mode: "minimal" })`.
 *
 * Sources:
 * - https://github.com/orionparrott/divoom-protocol/blob/main/divoom_protocol/client.py
 * - https://orionparrott.substack.com/p/i-taught-claude-to-control-an-led
 */

import { buildPacket } from "./packet.js";
import type { DitooSession } from "./session.js";
import * as commands from "./commands.js";
import { FONT_BLOB, INIT_TAIL } from "./font-blob.js";

export type InitMode = "minimal" | "full";

export type InitStep =
  | { kind: "packet"; packet: Buffer; /** Apply INIT_THROTTLE after this write */ throttle: boolean }
  | { kind: "pause"; ms: "deviceInfo" };

/**
 * Opaque query / ritual payloads between timesync and registerController.
 * Exact order from Orion `client.init_session` — do not reorder or invent.
 */
export const FULL_INIT_QUERY_PAYLOADS: ReadonlyArray<ReadonlyArray<number>> = [
  [0xbd, 0x1f, 0x01],
  [0x8e, 0x00],
  [0xbd, 0x13],
  [0xbd, 0x18],
  [0xbd, 0x15],
  [0xbd, 0x17, 0xff],
  [0xbd, 0x25, 0x00],
  [0xbd, 0x26, 0x00],
  [0xbd, 0x27],
  [0x46],
  [0x26, 0xff],
  [0x15],
  [0xb6, 0xff],
  [0x97, 0x00],
  [0x36],
  [0x37, 0x00],
  [0x8a, 0x00],
  [0xb0],
  [0xa2],
  [0x42],
  [0x59],
  [0x76],
];

/** Payloads after the first registerController. */
export const FULL_INIT_POST_REGISTER_PAYLOADS: ReadonlyArray<ReadonlyArray<number>> = [
  [0x76],
  [0x27, 0x02],
  [0x5f, 0x15, 0x0b],
];

/** Payloads after the second registerController (post deviceInfo pause). */
export const FULL_INIT_PRE_UNLOCK_PAYLOADS: ReadonlyArray<ReadonlyArray<number>> = [
  [0x76],
  [0x27, 0x02],
];

/**
 * Build the full iOS-verbatim init as an ordered step list.
 *
 * Side effects on `session`: SetUTC bumps auth; subsequent packets consume seq.
 * Call on a freshly reset session (seq `0x0001`).
 */
export function buildFullInitSteps(
  session: DitooSession,
  date = new Date(),
): InitStep[] {
  const steps: InitStep[] = [];

  // SetUTC first (keystone) — no init throttle beyond GATT pacing.
  steps.push({ kind: "packet", packet: commands.setUtc(session, date), throttle: false });
  steps.push({ kind: "packet", packet: commands.syncTime(session, date), throttle: false });

  for (const payload of FULL_INIT_QUERY_PAYLOADS) {
    steps.push({
      kind: "packet",
      packet: buildPacket(payload, session),
      throttle: true,
    });
  }

  steps.push({
    kind: "packet",
    packet: commands.registerController(session),
    throttle: false,
  });

  for (const payload of FULL_INIT_POST_REGISTER_PAYLOADS) {
    steps.push({
      kind: "packet",
      packet: buildPacket(payload, session),
      throttle: true,
    });
  }

  steps.push({
    kind: "packet",
    packet: buildPacket(FONT_BLOB, session),
    throttle: true,
  });
  steps.push({
    kind: "packet",
    packet: buildPacket(INIT_TAIL, session),
    throttle: true,
  });

  // Orion: ~1s pause before deviceInfo (capture had ~10s UI delay; 1s works).
  steps.push({ kind: "pause", ms: "deviceInfo" });

  steps.push({
    kind: "packet",
    packet: commands.deviceInfo(session),
    throttle: false,
  });
  steps.push({
    kind: "packet",
    packet: commands.registerController(session),
    throttle: false,
  });

  for (const payload of FULL_INIT_PRE_UNLOCK_PAYLOADS) {
    steps.push({
      kind: "packet",
      packet: buildPacket(payload, session),
      throttle: true,
    });
  }

  // bd 2f 02 / 31 — final unlock. NEVER re-send after init.
  for (const packet of commands.sessionUnlock(session)) {
    steps.push({ kind: "packet", packet, throttle: true });
  }

  return steps;
}

/** First-byte opcodes of every payload packet in the full init (for fixtures). */
export function fullInitPayloadOpcodes(session: DitooSession, date = new Date()): number[] {
  return buildFullInitSteps(session, date)
    .filter((s): s is Extract<InitStep, { kind: "packet" }> => s.kind === "packet")
    .map((s) => s.packet[11]!);
}
