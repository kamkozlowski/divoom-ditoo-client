import { EventEmitter } from "node:events";
import {
  CHUNK_SIZE,
  DEVICE_NAME_HINTS,
  INIT_DEVICEINFO_PAUSE_MS,
  INIT_THROTTLE_MS,
  NOTIFY_CHAR_UUID,
  SERVICE_UUID,
  WRITE_CHAR_UUID,
  WRITE_PACING_MS,
} from "./constants.js";
import * as commands from "./commands.js";
import { chunkPacket } from "./packet.js";
import { DitooSession } from "./session.js";
import type { ChannelId } from "./constants.js";
import {
  encodeAnimationStream,
  splitIntoChunks,
  DEFAULT_CHUNK_PAYLOAD_SIZE,
} from "./aa-frame.js";
import type { Rgb } from "./image.js";
import { NotifyParser, type ParsedNotify } from "./notify.js";
import { renderScrollingText, renderStaticText, type TextRenderOptions } from "./text.js";
import { buildFullInitSteps, type InitMode } from "./init.js";

export interface DiscoveredDevice {
  id: string;
  address: string;
  name: string;
  rssi: number;
}

export interface DiscoverOptions {
  /** Max scan duration in milliseconds (default 8000). */
  timeoutMs?: number;
  /** Extra name substrings to accept (case-insensitive). */
  nameHints?: string[];
  /**
   * Stop scanning as soon as a matching device is found instead of waiting
   * for the full timeout. Useful for connect flows; leave false for `list`.
   */
  stopOnFirst?: boolean;
  /**
   * Case-insensitive id / name substring filter. Only matching devices are
   * returned; with `stopOnFirst`, the scan ends on the first match.
   */
  match?: string;
}

export interface ConnectOptions {
  /** Run session init after GATT setup (default true). */
  initSession?: boolean;
  /**
   * Init strategy: `minimal` (futpib / Ditoo default) or `full` (iOS-verbatim
   * ~30-command unlock from orionparrott/divoom-protocol). Default `minimal`.
   */
  initMode?: InitMode;
  /** Wait after SetUTC in minimal mode (default 1000ms). */
  postUtcDelayMs?: number;
  /** Send a read-only volume probe in minimal mode (default true). */
  sequencePrimer?: boolean;
  /** Full-init inter-command throttle (default 60ms). */
  initThrottleMs?: number;
  /** Full-init pause before deviceInfo (default 1000ms). */
  deviceInfoPauseMs?: number;
}

export interface InitSessionOptions {
  mode?: InitMode;
  postUtcDelayMs?: number;
  sequencePrimer?: boolean;
  initThrottleMs?: number;
  deviceInfoPauseMs?: number;
}

type NobleModule = typeof import("@abandonware/noble");
type NoblePeripheral = import("@abandonware/noble").Peripheral;
type NobleCharacteristic = import("@abandonware/noble").Characteristic;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeUuid(uuid: string): string {
  return uuid.replace(/-/g, "").toLowerCase();
}

function matchesDeviceName(name: string | undefined, hints: string[]): boolean {
  if (!name) {
    return false;
  }
  const lower = name.toLowerCase();
  return hints.some((hint) => lower.includes(hint.toLowerCase()));
}

/** Case-insensitive id / name substring match (exported for tests). */
export function deviceMatchesFilter(device: DiscoveredDevice, match?: string): boolean {
  if (!match) {
    return true;
  }
  const needle = match.toLowerCase();
  return device.id.toLowerCase().includes(needle) || device.name.toLowerCase().includes(needle);
}

async function loadNoble(): Promise<NobleModule["default"]> {
  const mod = await import("@abandonware/noble");
  return (mod.default ?? mod) as NobleModule["default"];
}

/** Peripherals seen during discover — reused by connect to avoid a second scan. */
const peripheralCache = new Map<string, NoblePeripheral>();

function rememberPeripheral(peripheral: NoblePeripheral): void {
  for (const key of [peripheral.id, peripheral.uuid, peripheral.address]) {
    if (key) {
      peripheralCache.set(key.toLowerCase(), peripheral);
    }
  }
}

function cachedPeripheral(deviceId: string): NoblePeripheral | undefined {
  return peripheralCache.get(deviceId.toLowerCase());
}

function waitForPoweredOn(noble: NobleModule["default"]): Promise<void> {
  if (noble.state === "poweredOn") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onChange = (state: string) => {
      if (state === "poweredOn") {
        noble.removeListener("stateChange", onChange);
        resolve();
      } else if (state === "unsupported" || state === "unauthorized" || state === "poweredOff") {
        // Keep waiting for poweredOn unless clearly terminal unsupported.
        if (state === "unsupported" || state === "unauthorized") {
          noble.removeListener("stateChange", onChange);
          reject(new Error(`Bluetooth adapter state: ${state}`));
        }
      }
    };
    noble.on("stateChange", onChange);
  });
}

/**
 * BLE client for Divoom Ditoo / modern Divoom panels on macOS (and Linux).
 *
 * Transport: `@abandonware/noble` → CoreBluetooth on macOS.
 * Protocol: FE EF AA 55 envelope + SetUTC keystone (see PROTOCOL.md).
 */
export class DitooClient extends EventEmitter {
  readonly session = new DitooSession();

  private peripheral: NoblePeripheral | null = null;
  private writeChar: NobleCharacteristic | null = null;
  private notifyChar: NobleCharacteristic | null = null;
  private connected = false;
  private readonly notifyParser = new NotifyParser();
  private readonly notifyLog: ParsedNotify[] = [];
  private readonly maxNotifyLog = 256;

  static async discover(options: DiscoverOptions = {}): Promise<DiscoveredDevice[]> {
    const timeoutMs = options.timeoutMs ?? 8000;
    const stopOnFirst = options.stopOnFirst ?? false;
    const match = options.match;
    const hints = [...DEVICE_NAME_HINTS, ...(options.nameHints ?? [])];
    const noble = await loadNoble();
    await waitForPoweredOn(noble);

    const found = new Map<string, DiscoveredDevice>();

    return new Promise((resolve, reject) => {
      let settled = false;

      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(
          [...found.values()]
            .filter((d) => deviceMatchesFilter(d, match))
            .sort((a, b) => b.rssi - a.rssi),
        );
      };

      const onDiscover = (peripheral: NoblePeripheral) => {
        const name = peripheral.advertisement.localName ?? "";
        const serviceHit = (peripheral.advertisement.serviceUuids ?? [])
          .map(normalizeUuid)
          .includes(normalizeUuid(SERVICE_UUID));
        if (!serviceHit && !matchesDeviceName(name, hints)) {
          return;
        }
        rememberPeripheral(peripheral);
        const device: DiscoveredDevice = {
          id: peripheral.id,
          address: peripheral.address || peripheral.id,
          name: name || "(unknown)",
          rssi: peripheral.rssi,
        };
        found.set(peripheral.id, device);
        if (stopOnFirst && deviceMatchesFilter(device, match)) {
          finish();
        }
      };

      const timer = setTimeout(finish, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        noble.removeListener("discover", onDiscover);
        noble.stopScanning();
      };

      noble.on("discover", onDiscover);
      noble.startScanning([], false, (error) => {
        if (error) {
          if (!settled) {
            settled = true;
            cleanup();
            reject(error);
          }
        }
      });
    });
  }

  async connect(deviceId: string, options: ConnectOptions = {}): Promise<void> {
    if (this.connected) {
      throw new Error("Already connected — call disconnect() first");
    }

    const {
      initSession = true,
      initMode = "minimal",
      postUtcDelayMs = 1000,
      sequencePrimer = true,
      initThrottleMs = INIT_THROTTLE_MS,
      deviceInfoPauseMs = INIT_DEVICEINFO_PAUSE_MS,
    } = options;

    const noble = await loadNoble();
    await waitForPoweredOn(noble);

    const peripheral = await this.findPeripheral(noble, deviceId);
    this.peripheral = peripheral;

    await new Promise<void>((resolve, reject) => {
      peripheral.connect((error) => (error ? reject(error) : resolve()));
    });

    peripheral.on("disconnect", () => {
      this.connected = false;
      this.writeChar = null;
      this.notifyChar = null;
      this.emit("disconnect");
    });

    const { write, notify } = await this.discoverChars(peripheral);
    this.writeChar = write;
    this.notifyChar = notify;

    await new Promise<void>((resolve, reject) => {
      notify.subscribe((error) => (error ? reject(error) : resolve()));
    });
    notify.on("data", (data) => {
      const raw = Buffer.from(data);
      this.emit("notification", raw);
      for (const parsed of this.notifyParser.push(raw)) {
        this.recordNotify(parsed);
        this.emit("response", parsed);
      }
    });

    this.connected = true;
    this.session.reset();
    this.notifyParser.clear();
    this.notifyLog.length = 0;

    if (initSession) {
      await this.initSession({
        mode: initMode,
        postUtcDelayMs,
        sequencePrimer,
        initThrottleMs,
        deviceInfoPauseMs,
      });
    }
  }

  /**
   * Session unlock after GATT connect + notify subscribe.
   *
   * - `minimal` (default): futpib-style SetUTC → syncTime → optional volume primer.
   *   Enough for Ditoo brightness / basic controls.
   * - `full`: iOS-verbatim ~30-command sequence (Orion) including font blob,
   *   registerController, and one-shot `bd 2f 02` / `31` unlock. Prefer this for
   *   Backpack M / TimeBox-Evo image & animation paths.
   */
  async initSession(options: InitSessionOptions = {}): Promise<void> {
    this.assertConnected();
    const mode = options.mode ?? "minimal";
    this.session.reset();

    if (mode === "full") {
      await this.runFullInit(options);
      return;
    }

    const postUtcDelayMs = options.postUtcDelayMs ?? 1000;
    const sequencePrimer = options.sequencePrimer ?? true;

    await this.writePacket(commands.setUtc(this.session));
    await sleep(postUtcDelayMs);
    await this.writePacket(commands.syncTime(this.session));
    if (sequencePrimer) {
      await this.writePacket(commands.getVolume(this.session));
    }
  }

  private async runFullInit(options: InitSessionOptions): Promise<void> {
    const throttleMs = options.initThrottleMs ?? INIT_THROTTLE_MS;
    const pauseMs = options.deviceInfoPauseMs ?? INIT_DEVICEINFO_PAUSE_MS;
    const steps = buildFullInitSteps(this.session);

    for (const step of steps) {
      if (step.kind === "pause") {
        await sleep(pauseMs);
        continue;
      }
      await this.writePacket(step.packet);
      if (step.throttle) {
        await sleep(throttleMs);
      }
    }
  }

  async setBrightness(value: number): Promise<void> {
    this.assertReady();
    await this.writePacket(commands.setBrightness(this.session, value));
  }

  async lighting(r: number, g: number, b: number, brightness = 100): Promise<void> {
    this.assertReady();
    await this.writePacket(commands.lighting(this.session, r, g, b, brightness));
  }

  async clock(): Promise<void> {
    this.assertReady();
    await this.writePacket(commands.clockChannel(this.session));
  }

  async setStartupChannel(channel: ChannelId | number): Promise<void> {
    this.assertReady();
    await this.writePacket(commands.setStartupChannel(this.session, channel));
  }

  async playSlot(slot: number): Promise<void> {
    this.assertReady();
    await this.writePacket(commands.playSlot(this.session, slot));
  }

  /**
   * Upload a 16×16 static image (`bd 31`/`9f` preamble + `0x44`).
   * Source: orionparrott/divoom-protocol static image path.
   */
  async staticImage(pixels: ReadonlyArray<Rgb>): Promise<void> {
    this.assertReady();
    const packets = commands.staticImage(this.session, pixels);
    for (const packet of packets) {
      await this.writePacket(packet);
    }
  }

  /**
   * Upload a multi-frame animation via `0x8b` announce → chunks → commit.
   * Renders immediately (streamed playback).
   *
   * Flash-persist into a Custom channel slot is **not** documented as decoded
   * upstream (orionparrott/divoom-protocol open questions) — do not assume the
   * upload survives power-cycle. Pair with `setStartupChannel(CHANNEL.CUSTOM_*)`
   * only for boot-channel selection (validated upstream); Custom-slot save
   * opcodes remain unknown.
   */
  async uploadAnimationFromFrames(
    slot: number,
    frames: ReadonlyArray<ReadonlyArray<Rgb>>,
    options: {
      frameTimeMs?: number | ReadonlyArray<number>;
      interChunkDelayMs?: number;
      commitTrailer?: Uint8Array;
    } = {},
  ): Promise<void> {
    this.assertReady();
    const streamOpts: { frameTimeMs?: number | ReadonlyArray<number> } = {};
    if (options.frameTimeMs !== undefined) {
      streamOpts.frameTimeMs = options.frameTimeMs;
    }
    const stream = encodeAnimationStream(frames, streamOpts);
    const payloads = splitIntoChunks(stream, DEFAULT_CHUNK_PAYLOAD_SIZE);
    if (payloads.length > 255) {
      throw new Error(
        `animation too large: ${payloads.length} chunks exceeds max 255 — reduce frames/palette`,
      );
    }
    const chunks = payloads.map((payload, idx) =>
      commands.animationChunk(slot, payloads.length, idx, payload),
    );
    const uploadOpts: {
      interChunkDelayMs?: number;
      commitTrailer?: Uint8Array;
    } = {};
    if (options.interChunkDelayMs !== undefined) {
      uploadOpts.interChunkDelayMs = options.interChunkDelayMs;
    }
    if (options.commitTrailer !== undefined) {
      uploadOpts.commitTrailer = options.commitTrailer;
    }
    await this.uploadAnimation(slot, chunks, uploadOpts);
  }

  /**
   * Low-level animation upload from pre-built long-form `0x8b` chunk packets.
   * Use for replaying captured chunks; prefer `uploadAnimationFromFrames` for generation.
   */
  async uploadAnimation(
    slot: number,
    chunks: ReadonlyArray<Buffer>,
    options: {
      interChunkDelayMs?: number;
      commitTrailer?: Uint8Array;
    } = {},
  ): Promise<void> {
    this.assertReady();
    const numChunks = chunks.length;
    if (numChunks < 1 || numChunks > 255) {
      throw new Error(`must provide 1..255 chunks, got ${numChunks}`);
    }
    const delay = options.interChunkDelayMs ?? 70;
    await this.writePacket(commands.animationAnnounce(this.session, slot, numChunks));
    await sleep(delay);
    for (const chunk of chunks) {
      await this.writePacket(chunk);
      await sleep(delay);
    }
    await this.writePacket(
      options.commitTrailer !== undefined
        ? commands.animationCommit(slot, numChunks, options.commitTrailer)
        : commands.animationCommit(slot, numChunks),
    );
  }

  /**
   * Display text by rasterizing to a 16×16 image and uploading via `0x44`.
   * There is no documented native BLE text opcode; see `src/text.ts` / PROTOCOL.md.
   */
  async displayText(text: string, options: TextRenderOptions = {}): Promise<void> {
    await this.staticImage(renderStaticText(text, options));
  }

  /**
   * Scrolling text via generated `0x8b` animation frames (render-to-pixels path).
   */
  async displayScrollingText(
    text: string,
    options: {
      fg?: Rgb;
      bg?: Rgb;
      y?: number;
      frameTimeMs?: number;
      tailPadding?: number;
      slot?: number;
      interChunkDelayMs?: number;
    } = {},
  ): Promise<void> {
    const { frames, frameTimeMs } = renderScrollingText(text, options);
    const animOpts: {
      frameTimeMs?: number | ReadonlyArray<number>;
      interChunkDelayMs?: number;
    } = { frameTimeMs };
    if (options.interChunkDelayMs !== undefined) {
      animOpts.interChunkDelayMs = options.interChunkDelayMs;
    }
    await this.uploadAnimationFromFrames(options.slot ?? 0, frames, animOpts);
  }

  /**
   * Send `0x46` and wait for notify replies (ACK + state dump when the panel answers).
   */
  async queryState(settleMs = 300): Promise<ParsedNotify[]> {
    this.assertReady();
    this.clearResponses();
    await this.writePacket(commands.queryState(this.session));
    await sleep(settleMs);
    return this.drainResponses();
  }

  /** Drop buffered parsed notify frames (keeps the incremental parser state). */
  clearResponses(): void {
    this.notifyLog.length = 0;
  }

  /** Return and clear buffered parsed notify frames. */
  drainResponses(): ParsedNotify[] {
    const items = [...this.notifyLog];
    this.notifyLog.length = 0;
    return items;
  }

  /** Send a pre-built envelope packet (or raw opcode payload via commands.rawPayload). */
  async send(packet: Buffer): Promise<void> {
    this.assertConnected();
    await this.writePacket(packet);
  }

  async disconnect(): Promise<void> {
    const peripheral = this.peripheral;
    const notify = this.notifyChar;
    this.connected = false;
    this.writeChar = null;
    this.notifyChar = null;
    this.peripheral = null;

    if (notify) {
      await new Promise<void>((resolve) => {
        notify.unsubscribe(() => resolve());
      });
    }
    if (peripheral) {
      await new Promise<void>((resolve) => {
        peripheral.disconnect(() => resolve());
      });
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  private recordNotify(parsed: ParsedNotify): void {
    this.notifyLog.push(parsed);
    while (this.notifyLog.length > this.maxNotifyLog) {
      this.notifyLog.shift();
    }
  }

  private assertConnected(): void {
    if (!this.connected || !this.writeChar) {
      throw new Error("Not connected");
    }
  }

  private assertReady(): void {
    this.assertConnected();
    if (!this.session.isAuthenticated()) {
      throw new Error("Session not initialized — call initSession() or connect() with init");
    }
  }

  private async writePacket(packet: Buffer): Promise<void> {
    this.assertConnected();
    const write = this.writeChar!;
    for (const chunk of chunkPacket(packet, CHUNK_SIZE)) {
      await new Promise<void>((resolve, reject) => {
        // withoutResponse=false → ATT write request (flow control), matching futpib.
        write.write(chunk, false, (error) => (error ? reject(error) : resolve()));
      });
      await sleep(WRITE_PACING_MS);
    }
  }

  private async findPeripheral(
    noble: NobleModule["default"],
    deviceId: string,
  ): Promise<NoblePeripheral> {
    const cached = cachedPeripheral(deviceId);
    if (cached) {
      return cached;
    }

    const target = deviceId.toLowerCase();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(new Error(`Device not found while scanning: ${deviceId}`));
      }, 15000);

      const onDiscover = (peripheral: NoblePeripheral) => {
        const ids = [peripheral.id, peripheral.uuid, peripheral.address]
          .filter(Boolean)
          .map((v) => v.toLowerCase());
        if (ids.includes(target)) {
          if (settled) {
            return;
          }
          settled = true;
          rememberPeripheral(peripheral);
          cleanup();
          resolve(peripheral);
        }
      };

      const cleanup = () => {
        clearTimeout(timer);
        noble.removeListener("discover", onDiscover);
        noble.stopScanning();
      };

      waitForPoweredOn(noble)
        .then(() => {
          noble.on("discover", onDiscover);
          noble.startScanning([], false, (error) => {
            if (error && !settled) {
              settled = true;
              cleanup();
              reject(error);
            }
          });
        })
        .catch((error) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(error);
          }
        });
    });
  }

  private async discoverChars(
    peripheral: NoblePeripheral,
  ): Promise<{ write: NobleCharacteristic; notify: NobleCharacteristic }> {
    const services = await new Promise<import("@abandonware/noble").Service[]>(
      (resolve, reject) => {
        peripheral.discoverServices([], (error, found) => {
          if (error) {
            reject(error);
          } else {
            resolve(found);
          }
        });
      },
    );

    const service =
      services.find((s) => normalizeUuid(s.uuid) === normalizeUuid(SERVICE_UUID)) ??
      services[0];
    if (!service) {
      throw new Error("No GATT services found on peripheral");
    }

    const characteristics = await new Promise<NobleCharacteristic[]>((resolve, reject) => {
      service.discoverCharacteristics([], (error, chars) => {
        if (error) {
          reject(error);
        } else {
          resolve(chars);
        }
      });
    });

    const write = characteristics.find(
      (c) => normalizeUuid(c.uuid) === normalizeUuid(WRITE_CHAR_UUID),
    );
    const notify = characteristics.find(
      (c) => normalizeUuid(c.uuid) === normalizeUuid(NOTIFY_CHAR_UUID),
    );
    if (!write) {
      throw new Error(`Write characteristic ${WRITE_CHAR_UUID} not found`);
    }
    if (!notify) {
      throw new Error(`Notify characteristic ${NOTIFY_CHAR_UUID} not found`);
    }
    return { write, notify };
  }
}
