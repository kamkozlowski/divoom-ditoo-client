#!/usr/bin/env node
/**
 * CLI for Divoom Ditoo / modern Divoom BLE panels (futpib stock-BLE parity).
 */
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { statSync } from "node:fs";
import {
  DitooClient,
  LANGUAGE_CODES,
  type DiscoveredDevice,
  type InitMode,
} from "./index.js";
import { frameFromImage } from "./load-image.js";
import { framesFromGif, framesFromPngSequence } from "./gif.js";
import type { KeyboardBacklightAction } from "./commands.js";

type GlobalOpts = {
  device?: string;
  timeoutMs: number;
  initMode: InitMode;
  brightness?: number;
  delayMs?: number;
  slot: number;
  /**
   * Push frames live via `0x44` until Ctrl+C (or `--loops N`).
   * Default is on-device `0x8b` upload that should loop after disconnect.
   */
  live?: boolean;
  /** Finite loop count for `--live` (default: until Ctrl+C). */
  loops?: number;
  color?: [number, number, number];
  on?: boolean;
  index?: number;
  repeat?: number;
  mode?: number;
  trigger?: number;
  frequency?: number;
  volume?: number;
  dataHex?: string;
  query?: boolean;
};

type ParsedArgs =
  | { command: "list"; opts: GlobalOpts }
  | { command: "brightness"; value: number; opts: GlobalOpts }
  | { command: "image"; path: string; opts: GlobalOpts }
  | { command: "anim"; path: string; opts: GlobalOpts }
  | { command: "volume"; action: "get" | "set"; value?: number; opts: GlobalOpts }
  | { command: "play" | "pause"; opts: GlobalOpts }
  | { command: "keyboard"; action: KeyboardBacklightAction; opts: GlobalOpts }
  | { command: "datetime"; iso?: string; opts: GlobalOpts }
  | { command: "language"; code: string; opts: GlobalOpts }
  | { command: "clock"; action: "get" | "set"; id?: number; opts: GlobalOpts }
  | {
      command: "mode";
      kind: "light" | "hot" | "special" | "music";
      sub?: number;
      opts: GlobalOpts;
    }
  | { command: "alarm"; enable: boolean; time: string; opts: GlobalOpts }
  | { command: "text" | "scroll"; text: string; opts: GlobalOpts }
  | { command: "raw"; opcode: number; opts: GlobalOpts }
  | { command: "help" };

function printUsage(): void {
  console.log(`Usage:
  ditoo list [--timeout <ms>]
  ditoo brightness <0-100> [common]
  ditoo image <file.png|jpg|gif> [--brightness N] [common]
  ditoo anim <file.gif|png-dir> [--delay ms] [--slot N] [common]
                         (default: 0x8b upload — should loop on-device after CLI exits)
  ditoo anim <file.gif|png-dir> --live [--loops N] [--delay ms] [common]
                         (push frames via 0x44 until Ctrl+C; use if 0x8b shows nothing)
  ditoo volume get|set <0-16> [common]
  ditoo play | pause [common]
  ditoo keyboard next|prev|toggle [common]
  ditoo datetime [ISO] [common]
  ditoo language <${LANGUAGE_CODES.slice(0, 4).join("|")}|…> [common]
  ditoo clock get|set <id> [common]
  ditoo mode light <0-6> [--color R,G,B] [--brightness N] [common]
  ditoo mode hot | special <n> | music <n> [common]
  ditoo alarm on|off --time HH:MM [--index N] [--repeat N] [--mode N] [--trigger N] [--frequency N] [--volume N] [common]
  ditoo text <string> [common]
  ditoo scroll <string> [--live] [common]
                         (default: 0x8b upload, loops on-device; --live pushes frames once)
  ditoo raw <opcode> [--data hex] [--query] [common]

Common options:
  --device <id|name>   Device id or name substring
  --timeout <ms>       Max BLE scan time (default 8000; connect cmds stop early)
  --init minimal|full  Session init (default minimal; use full if media fails)
`);
}

function takeValue(argv: string[], i: number, flag: string): string {
  const value = argv[i + 1];
  if (value === undefined || value.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseColor(value: string): [number, number, number] {
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --color "${value}" (expected R,G,B)`);
  }
  return [parts[0]! & 255, parts[1]! & 255, parts[2]! & 255];
}

function parseOpcode(value: string): number {
  const n = value.startsWith("0x") || value.startsWith("0X")
    ? Number.parseInt(value.slice(2), 16)
    : Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 255) {
    throw new Error(`Invalid opcode: ${value}`);
  }
  return n;
}

function parseHexData(value: string): number[] {
  const compact = value.replace(/\s+/g, "").replace(/^0x/i, "");
  if (compact.length === 0) {
    return [];
  }
  if (compact.length % 2 !== 0 || /[^0-9a-fA-F]/.test(compact)) {
    throw new Error(`Invalid --data hex: ${value}`);
  }
  const out: number[] = [];
  for (let i = 0; i < compact.length; i += 2) {
    out.push(Number.parseInt(compact.slice(i, i + 2), 16));
  }
  return out;
}

function parseArgs(argv: string[]): ParsedArgs {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
    return { command: "help" };
  }

  const command = argv[0]!;
  const rest = argv.slice(1);
  const opts: GlobalOpts = { timeoutMs: 8000, initMode: "minimal", slot: 0 };
  const positionals: string[] = [];

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--device") {
      opts.device = takeValue(rest, i, arg);
      i += 1;
    } else if (arg === "--timeout") {
      opts.timeoutMs = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--init") {
      const mode = takeValue(rest, i, arg);
      if (mode !== "minimal" && mode !== "full") {
        throw new Error(`--init must be "minimal" or "full", got "${mode}"`);
      }
      opts.initMode = mode;
      i += 1;
    } else if (arg === "--brightness") {
      opts.brightness = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--delay") {
      opts.delayMs = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--slot") {
      opts.slot = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--loops") {
      opts.loops = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--live") {
      opts.live = true;
    } else if (arg === "--stream") {
      // Back-compat alias: default is already on-device 0x8b.
    } else if (arg === "--color") {
      opts.color = parseColor(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--on") {
      opts.on = true;
    } else if (arg === "--off") {
      opts.on = false;
    } else if (arg === "--time") {
      // handled via positionals for alarm — store as pseudo later
      positionals.push(`--time=${takeValue(rest, i, arg)}`);
      i += 1;
    } else if (arg === "--index") {
      opts.index = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--repeat") {
      opts.repeat = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--mode") {
      opts.mode = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--trigger") {
      opts.trigger = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--frequency") {
      opts.frequency = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--volume") {
      opts.volume = Number(takeValue(rest, i, arg));
      i += 1;
    } else if (arg === "--data") {
      opts.dataHex = takeValue(rest, i, arg);
      i += 1;
    } else if (arg === "--query") {
      opts.query = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error(`Invalid --timeout: ${opts.timeoutMs}`);
  }
  if (opts.brightness !== undefined) {
    assertBrightness(opts.brightness);
  }

  if (command === "list") {
    if (positionals.length > 0) throw new Error("list takes no positional arguments");
    return { command: "list", opts };
  }

  if (command === "brightness") {
    if (positionals.length !== 1) throw new Error("brightness requires a single value 0–100");
    const value = Number(positionals[0]);
    assertBrightness(value);
    return { command: "brightness", value, opts };
  }

  if (command === "image") {
    if (positionals.length !== 1) throw new Error("image requires a file path");
    return { command: "image", path: positionals[0]!, opts };
  }

  if (command === "anim") {
    if (positionals.length !== 1) throw new Error("anim requires a GIF path or PNG directory");
    return { command: "anim", path: positionals[0]!, opts };
  }

  if (command === "volume") {
    if (positionals[0] === "get") {
      return { command: "volume", action: "get", opts };
    }
    if (positionals[0] === "set" && positionals.length === 2) {
      const value = Number(positionals[1]);
      if (!Number.isInteger(value) || value < 0 || value > 16) {
        throw new Error(`Volume must be 0–16, got ${positionals[1]}`);
      }
      return { command: "volume", action: "set", value, opts };
    }
    throw new Error("volume requires: get | set <0-16>");
  }

  if (command === "play" || command === "pause") {
    return { command, opts };
  }

  if (command === "keyboard") {
    const action = positionals[0];
    if (action !== "next" && action !== "prev" && action !== "toggle") {
      throw new Error("keyboard requires: next | prev | toggle");
    }
    return { command: "keyboard", action, opts };
  }

  if (command === "datetime") {
    if (positionals[0] !== undefined) {
      return { command: "datetime", iso: positionals[0], opts };
    }
    return { command: "datetime", opts };
  }

  if (command === "language") {
    if (positionals.length !== 1) throw new Error("language requires a language code");
    return { command: "language", code: positionals[0]!, opts };
  }

  if (command === "clock") {
    if (positionals[0] === "get") {
      return { command: "clock", action: "get", opts };
    }
    if (positionals[0] === "set" && positionals.length === 2) {
      const id = Number(positionals[1]);
      if (!Number.isInteger(id) || id < 0) throw new Error(`Invalid clock id: ${positionals[1]}`);
      return { command: "clock", action: "set", id, opts };
    }
    throw new Error("clock requires: get | set <id>");
  }

  if (command === "mode") {
    const kind = positionals[0];
    if (kind === "hot") return { command: "mode", kind: "hot", opts };
    if (kind === "light") {
      const sub = Number(positionals[1]);
      if (!Number.isInteger(sub) || sub < 0 || sub > 6) {
        throw new Error("mode light requires sub-mode 0–6");
      }
      return { command: "mode", kind: "light", sub, opts };
    }
    if (kind === "special" || kind === "music") {
      const sub = Number(positionals[1]);
      if (!Number.isInteger(sub) || sub < 0) {
        throw new Error(`mode ${kind} requires a sub-type index`);
      }
      return { command: "mode", kind, sub, opts };
    }
    throw new Error("mode requires: light <0-6> | hot | special <n> | music <n>");
  }

  if (command === "alarm") {
    const enableRaw = positionals[0];
    if (enableRaw !== "on" && enableRaw !== "off") {
      throw new Error("alarm requires: on|off --time HH:MM");
    }
    const timeArg = positionals.find((p) => p.startsWith("--time="));
    const time = timeArg?.slice("--time=".length);
    if (!time || !/^\d{1,2}:\d{2}$/.test(time)) {
      throw new Error("alarm requires --time HH:MM");
    }
    return { command: "alarm", enable: enableRaw === "on", time, opts };
  }

  if (command === "text" || command === "scroll") {
    if (positionals.length < 1) throw new Error(`${command} requires a string`);
    return { command, text: positionals.join(" "), opts };
  }

  if (command === "raw") {
    if (positionals.length !== 1) throw new Error("raw requires an opcode (e.g. 0x37)");
    return { command: "raw", opcode: parseOpcode(positionals[0]!), opts };
  }

  throw new Error(`Unknown command: ${command}`);
}

function assertBrightness(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new Error(`Brightness must be an integer 0–100, got ${value}`);
  }
}

function formatDevice(d: DiscoveredDevice): string {
  return `${d.name}  id=${d.id}  rssi=${d.rssi}`;
}

function filterDevices(devices: DiscoveredDevice[], needle: string): DiscoveredDevice[] {
  const lower = needle.toLowerCase();
  return devices.filter(
    (d) => d.id.toLowerCase().includes(lower) || d.name.toLowerCase().includes(lower),
  );
}

async function pickDevice(
  devices: DiscoveredDevice[],
  needle: string | undefined,
): Promise<DiscoveredDevice> {
  let candidates = devices;
  if (needle) {
    candidates = filterDevices(devices, needle);
    if (candidates.length === 0) {
      throw new Error(
        `No device matched --device "${needle}". Found:\n${devices.map((d) => `  ${formatDevice(d)}`).join("\n") || "  (none)"}`,
      );
    }
  }
  if (candidates.length === 0) throw new Error("No Ditoo / Divoom BLE devices found.");
  if (candidates.length === 1) return candidates[0]!;

  console.log("Multiple devices found:");
  candidates.forEach((d, i) => console.log(`  [${i + 1}] ${formatDevice(d)}`));
  if (!input.isTTY) {
    throw new Error("Multiple devices found — pass --device <id|name> (non-interactive).");
  }
  const rl = createInterface({ input, output });
  try {
    const answer = (await rl.question(`Select device [1-${candidates.length}]: `)).trim();
    const index = Number(answer);
    if (!Number.isInteger(index) || index < 1 || index > candidates.length) {
      throw new Error(`Invalid selection: ${answer}`);
    }
    return candidates[index - 1]!;
  } finally {
    rl.close();
  }
}

async function withClient(
  opts: GlobalOpts,
  run: (client: DitooClient, device: DiscoveredDevice) => Promise<void>,
): Promise<void> {
  console.log(`Scanning (up to ${opts.timeoutMs}ms, early-stop)…`);
  const discoverOpts: Parameters<typeof DitooClient.discover>[0] = {
    timeoutMs: opts.timeoutMs,
    stopOnFirst: true,
  };
  if (opts.device !== undefined) discoverOpts.match = opts.device;
  const devices = await DitooClient.discover(discoverOpts);
  const device = await pickDevice(devices, opts.device);
  console.log(`Connecting to ${device.name} (init=${opts.initMode})…`);

  const client = new DitooClient();
  try {
    await client.connect(device.id, { initMode: opts.initMode });
    await run(client, device);
  } finally {
    await client.disconnect().catch(() => undefined);
  }
}

function loadAnimation(path: string, delayMs: number | undefined) {
  const st = statSync(path);
  if (st.isDirectory()) {
    return framesFromPngSequence(path, delayMs !== undefined ? { frameTimeMs: delayMs } : {});
  }
  if (path.toLowerCase().endsWith(".gif")) {
    return framesFromGif(path, delayMs !== undefined ? { frameTimeMs: delayMs } : {});
  }
  throw new Error(`anim expects a .gif file or a directory of PNGs, got: ${path}`);
}

function parseAlarmTime(time: string): { hours: number; minutes: number } {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h! < 0 || h! > 23 || m! < 0 || m! > 59) {
    throw new Error(`Invalid --time ${time}`);
  }
  return { hours: h!, minutes: m! };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.command === "help") {
    printUsage();
    return;
  }

  if (parsed.command === "list") {
    console.log(`Scanning for ${parsed.opts.timeoutMs}ms…`);
    const devices = await DitooClient.discover({ timeoutMs: parsed.opts.timeoutMs });
    if (devices.length === 0) {
      console.error("No Ditoo / Divoom BLE devices found.");
      process.exitCode = 1;
      return;
    }
    for (const d of devices) console.log(formatDevice(d));
    return;
  }

  await withClient(parsed.opts, async (client) => {
    switch (parsed.command) {
      case "brightness":
        await client.setBrightness(parsed.value);
        console.log(`Brightness set to ${parsed.value}.`);
        break;
      case "image": {
        if (parsed.opts.brightness !== undefined) {
          await client.setBrightness(parsed.opts.brightness);
        }
        await client.staticImage(frameFromImage(parsed.path));
        console.log(`Sent image ${parsed.path} (16×16).`);
        break;
      }
      case "anim": {
        if (parsed.opts.brightness !== undefined) {
          await client.setBrightness(parsed.opts.brightness);
        }
        const { frames, frameTimeMs } = loadAnimation(parsed.path, parsed.opts.delayMs);
        if (parsed.opts.live) {
          const loops =
            parsed.opts.loops !== undefined ? parsed.opts.loops : Number.POSITIVE_INFINITY;
          if (!(loops === Number.POSITIVE_INFINITY || (Number.isInteger(loops) && loops >= 1))) {
            throw new Error(`--loops must be an integer >= 1, got ${parsed.opts.loops}`);
          }
          const ac = new AbortController();
          const onSigInt = () => {
            ac.abort();
          };
          process.once("SIGINT", onSigInt);
          const label = Number.isFinite(loops)
            ? `${frames.length} frames × ${loops} loops`
            : `${frames.length} frames, until Ctrl+C`;
          console.log(`Playing ${parsed.path} (${label} via 0x44)…`);
          try {
            await client.playAnimationFrames(frames, {
              frameTimeMs,
              loops,
              signal: ac.signal,
            });
          } finally {
            process.removeListener("SIGINT", onSigInt);
          }
          console.log(ac.signal.aborted ? "Stopped." : "Done.");
        } else {
          await client.uploadAnimationFromFrames(parsed.opts.slot, frames, { frameTimeMs });
          console.log(
            `Uploaded animation ${parsed.path} (${frames.length} frames, 0x8b — should loop on-device).`,
          );
          console.log("If the panel stays blank, retry with --live");
        }
        break;
      }
      case "volume":
        if (parsed.action === "get") {
          console.log(await client.getVolume());
        } else {
          await client.setVolume(parsed.value!);
          console.log(`Volume set to ${parsed.value}.`);
        }
        break;
      case "play":
        await client.play();
        console.log("Play.");
        break;
      case "pause":
        await client.pause();
        console.log("Pause.");
        break;
      case "keyboard":
        await client.keyboardBacklight(parsed.action);
        console.log(`Keyboard backlight: ${parsed.action}.`);
        break;
      case "datetime": {
        const date = parsed.iso ? new Date(parsed.iso) : new Date();
        if (Number.isNaN(date.getTime())) throw new Error(`Invalid datetime: ${parsed.iso}`);
        await client.setDateTime(date);
        console.log(`Date/time set to ${date.toISOString()}.`);
        break;
      }
      case "language":
        await client.setLanguage(parsed.code);
        console.log(`Language set to ${parsed.code}.`);
        break;
      case "clock":
        if (parsed.action === "get") {
          console.log(await client.getClockFace());
        } else {
          await client.setClockFace(parsed.id!);
          console.log(`Clock face set to ${parsed.id}.`);
        }
        break;
      case "mode":
        if (parsed.kind === "hot") {
          await client.modeHot();
          console.log("Mode: hot.");
        } else if (parsed.kind === "light") {
          const [r, g, b] = parsed.opts.color ?? [255, 0, 0];
          const bri = parsed.opts.brightness ?? 100;
          const on = parsed.opts.on ?? true;
          await client.modeLight(parsed.sub!, r, g, b, bri, on);
          console.log(`Mode: light sub=${parsed.sub}.`);
        } else if (parsed.kind === "special") {
          await client.modeSpecial(parsed.sub!);
          console.log(`Mode: special ${parsed.sub}.`);
        } else {
          await client.modeMusic(parsed.sub!);
          console.log(`Mode: music ${parsed.sub}.`);
        }
        break;
      case "alarm": {
        const alarmOpts: Parameters<DitooClient["setAlarm"]>[0] = {
          enable: parsed.enable,
          time: parseAlarmTime(parsed.time),
        };
        if (parsed.opts.index !== undefined) alarmOpts.index = parsed.opts.index;
        if (parsed.opts.repeat !== undefined) alarmOpts.repeat = parsed.opts.repeat;
        if (parsed.opts.mode !== undefined) alarmOpts.mode = parsed.opts.mode;
        if (parsed.opts.trigger !== undefined) alarmOpts.triggerMode = parsed.opts.trigger;
        if (parsed.opts.frequency !== undefined) alarmOpts.frequency = parsed.opts.frequency;
        if (parsed.opts.volume !== undefined) alarmOpts.volume = parsed.opts.volume;
        await client.setAlarm(alarmOpts);
        console.log(`Alarm ${parsed.enable ? "on" : "off"} at ${parsed.time}.`);
        break;
      }
      case "text":
        await client.displayText(parsed.text);
        console.log("Sent static text.");
        break;
      case "scroll":
        if (parsed.opts.live) {
          await client.displayScrollingText(parsed.text, { live: true });
          console.log("Played scrolling text (0x44, once).");
        } else {
          await client.displayScrollingText(parsed.text);
          console.log("Uploaded scrolling text (0x8b — loops on-device).");
        }
        break;
      case "raw": {
        const data = parsed.opts.dataHex ? parseHexData(parsed.opts.dataHex) : [];
        const replies = await client.sendRaw(parsed.opcode, data, {
          query: parsed.opts.query === true,
        });
        if (parsed.opts.query) {
          for (const r of replies) {
            console.log(
              JSON.stringify({
                kind: r.kind,
                command: r.command,
                data_hex: r.data.toString("hex"),
              }),
            );
          }
          if (replies.length === 0) console.log("(no matching reply)");
        } else {
          console.log(`Sent raw 0x${parsed.opcode.toString(16)}.`);
        }
        break;
      }
    }
  });
}

main()
  .then(() => {
    process.exit(process.exitCode ?? 0);
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  });
