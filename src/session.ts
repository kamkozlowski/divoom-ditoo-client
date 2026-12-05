import { randomUUID } from "node:crypto";

/**
 * Per-connection session counters.
 *
 * The sequence high byte is the protocol keystone:
 * - SetUTC uses seq `0x0001` (handshake / unauthenticated)
 * - After SetUTC, bump to `0x0101` so every later command is `0x01XX`
 *
 * Without that bump the device ACKs GATT writes but the display driver ignores them.
 *
 * `controllerUuid` is a stable per-install id for `registerController` (`0x4f`).
 * Orion persists this under `~/.divoom-protocol/state.json`; callers may pass a
 * fixed UUID or let us generate one with `randomUUID()`.
 */
export class DitooSession {
  seq = 0x0001;
  imageSlot = 0x00;
  readonly controllerUuid: string;
  private authenticated = false;
  private sessionUnlocked = false;

  constructor(controllerUuid?: string) {
    this.controllerUuid = controllerUuid ?? randomUUID();
  }

  nextSeq(): number {
    const current = this.seq;
    this.seq = (this.seq + 1) & 0xffff;
    return current;
  }

  /**
   * Call exactly once after building the SetUTC packet.
   * Jumps the sequence counter into the authenticated band (`0x0101`).
   */
  bumpToAuthenticated(): void {
    if (this.authenticated) {
      return;
    }
    this.seq = 0x0101;
    this.authenticated = true;
  }

  isAuthenticated(): boolean {
    return this.authenticated;
  }

  /**
   * Mark that `bd 2f 02` / `31` were sent. Re-sending those after init causes
   * an immediate BLE disconnect (Orion HCI note).
   */
  markSessionUnlocked(): void {
    this.sessionUnlocked = true;
  }

  isSessionUnlocked(): boolean {
    return this.sessionUnlocked;
  }

  /**
   * Image preamble slot pair: `(slot, confirm)` where `confirm = slot + 0xB1`.
   * Slot advances by 3 per image (iOS pattern).
   */
  nextImageSlot(): { slot: number; confirm: number } {
    const slot = this.imageSlot;
    this.imageSlot = (this.imageSlot + 3) & 0xff;
    return { slot, confirm: (slot + 0xb1) & 0xff };
  }

  /**
   * 16-char ASCII controller snippet for opcode `0x4f`, matching Orion's wire
   * layout: first 8 hex + "-" + next 4 hex + "-" + next 2 hex.
   */
  controllerSnippet(): string {
    const raw = this.controllerUuid.replace(/-/g, "").toUpperCase();
    if (raw.length < 14) {
      throw new Error(`controllerUuid too short: ${this.controllerUuid}`);
    }
    return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 14)}`.slice(0, 16);
  }

  reset(): void {
    this.seq = 0x0001;
    this.imageSlot = 0x00;
    this.authenticated = false;
    this.sessionUnlocked = false;
  }
}
