#!/usr/bin/env node
/**
 * CLI for Divoom Ditoo / modern Divoom BLE panels.
 *
 *   ditoo list
 *   ditoo brightness 40
 *   ditoo image ./icon.png --brightness 60 --init full
 *   ditoo anim ./clip.gif --delay 120
 */
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { statSync } from "node:fs";
import { DitooClient, type DiscoveredDevice, type InitMode } from "./index.js";
import { frameFromPng } from "./png.js";
import { framesFromGif, framesFromPngSequence } from "./gif.js";

type GlobalOpts = {
  device?: string;
  timeoutMs: number;
  initMode: InitMode;
  brightness?: number;
  delayMs?: number;
  slot: number;
};

type ParsedArgs =
  | { command: "list"; opts: GlobalOpts }
  | { command: "brightness"; value: number; opts: GlobalOpts }
  | { command: "image"; path: string; opts: GlobalOpts }
  | { command: "anim"; path: string; opts: GlobalOpts }
  | { command: "help" };

function printUsage(): void {
  console.log(`Usage:
  ditoo list [--timeout <ms>]
  ditoo brightness <0-100> [--device <id|name>] [--timeout <ms>] [--init minimal|full]
  ditoo image <file.png> [--device <id|name>] [--brightness <0-100>] [--timeout <ms>] [--init minimal|full]
  ditoo anim <file.gif|png-dir> [--device <id|name>] [--brightness <0-100>] [--delay <ms>] [--slot <n>] [--timeout <ms>] [--init minimal|full]

Options:
  --device <id|name>   Device id or name substring
  --timeout <ms>       Max BLE scan time (default 8000; connect cmds stop early)
  --init minimal|full  Session init mode (default minimal; use full if anim fails)
  --brightness <n>     Also set brightness (image/anim)
  --delay <ms>         Override per-frame delay (anim)
  --slot <n>           Animation upload slot (default 0)
`);
}

function takeValue(argv: string[], i: number, flag: string): string {
  const value = argv[i + 1];
  if (value === undefined || value.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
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
  if (opts.delayMs !== undefined && (!Number.isFinite(opts.delayMs) || opts.delayMs < 0)) {
    throw new Error(`Invalid --delay: ${opts.delayMs}`);
  }
  if (!Number.isInteger(opts.slot) || opts.slot < 0 || opts.slot > 255) {
    throw new Error(`Invalid --slot: ${opts.slot}`);
  }

  if (command === "list") {
    if (positionals.length > 0) {
      throw new Error("list takes no positional arguments");
    }
    return { command: "list", opts };
  }

  if (command === "brightness") {
    if (positionals.length !== 1) {
      throw new Error("brightness requires a single value 0–100");
    }
    const value = Number(positionals[0]);
    assertBrightness(value);
    return { command: "brightness", value, opts };
  }

  if (command === "image") {
    if (positionals.length !== 1) {
      throw new Error("image requires a single PNG path");
    }
    return { command: "image", path: positionals[0]!, opts };
  }

  if (command === "anim") {
    if (positionals.length !== 1) {
      throw new Error("anim requires a GIF path or PNG directory");
    }
    return { command: "anim", path: positionals[0]!, opts };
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

  if (candidates.length === 0) {
    throw new Error("No Ditoo / Divoom BLE devices found.");
  }
  if (candidates.length === 1) {
    return candidates[0]!;
  }

  console.log("Multiple devices found:");
  candidates.forEach((d, i) => {
    console.log(`  [${i + 1}] ${formatDevice(d)}`);
  });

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
  if (opts.device !== undefined) {
    discoverOpts.match = opts.device;
  }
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
    const seqOpts = delayMs !== undefined ? { frameTimeMs: delayMs } : {};
    return framesFromPngSequence(path, seqOpts);
  }
  if (path.toLowerCase().endsWith(".gif")) {
    const gifOpts = delayMs !== undefined ? { frameTimeMs: delayMs } : {};
    return framesFromGif(path, gifOpts);
  }
  throw new Error(`anim expects a .gif file or a directory of PNGs, got: ${path}`);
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
    for (const d of devices) {
      console.log(formatDevice(d));
    }
    return;
  }

  if (parsed.command === "brightness") {
    await withClient(parsed.opts, async (client) => {
      await client.setBrightness(parsed.value);
      console.log(`Brightness set to ${parsed.value}.`);
    });
    return;
  }

  if (parsed.command === "image") {
    await withClient(parsed.opts, async (client) => {
      if (parsed.opts.brightness !== undefined) {
        await client.setBrightness(parsed.opts.brightness);
        console.log(`Brightness set to ${parsed.opts.brightness}.`);
      }
      const pixels = frameFromPng(parsed.path);
      await client.staticImage(pixels);
      console.log(`Sent image ${parsed.path} (16×16).`);
    });
    return;
  }

  await withClient(parsed.opts, async (client) => {
    if (parsed.opts.brightness !== undefined) {
      await client.setBrightness(parsed.opts.brightness);
      console.log(`Brightness set to ${parsed.opts.brightness}.`);
    }
    const { frames, frameTimeMs } = loadAnimation(parsed.path, parsed.opts.delayMs);
    await client.uploadAnimationFromFrames(parsed.opts.slot, frames, { frameTimeMs });
    console.log(
      `Sent animation ${parsed.path} (${frames.length} frames, slot=${parsed.opts.slot}).`,
    );
  });
}

main()
  .then(() => {
    // Noble keeps the event loop alive via CoreBluetooth bindings.
    process.exit(process.exitCode ?? 0);
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  });
