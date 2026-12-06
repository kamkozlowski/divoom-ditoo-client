# divoom-ditoo-client

Node/TypeScript **BLE** client for [Divoom Ditoo](https://www.divoom.com/) (and related modern Divoom panels) on **macOS**.

MIT licensed. Independent reverse-engineering — not affiliated with Divoom.

## Why BLE?

Ditoo units are dual-mode: Classic RFCOMM (`*-Audio`) and BLE GATT (`*-Light`). Classic SPP works on Linux but is awkward from Node on macOS (no BlueZ-style RFCOMM). This package uses **`@abandonware/noble`** → CoreBluetooth.

See [`PROTOCOL.md`](./PROTOCOL.md) and `CLASSIC_LIMITATIONS` in the API for details.

## Install

```bash
npm install
npm run build
```

On macOS, grant **Bluetooth** permission to the process that runs Node (Terminal, iTerm, VS Code, etc.).

## Quick start

```ts
import {
  DitooClient,
  solidFrame,
  frameFromPng,
  framesFromGif,
} from "@kamkozlowski/divoom-ditoo-client";

const devices = await DitooClient.discover({ timeoutMs: 8000 });
const client = new DitooClient();

await client.connect(devices[0].id); // minimal SetUTC + keystone (Ditoo default)
await client.setBrightness(40);
await client.staticImage(solidFrame(255, 0, 128)); // 16×16 magenta
await client.staticImage(frameFromPng("./icon.png")); // PNG → 16×16
const anim = framesFromGif("./clip.gif");
await client.uploadAnimationFromFrames(0, anim.frames, { frameTimeMs: anim.frameTimeMs });
await client.displayText("HI");                    // rasterized → 0x44
await client.disconnect();
```

Full iOS-verbatim init (Backpack M / TimeBox-Evo unlock path — Orion):

```ts
await client.connect(devices[0].id, { initMode: "full" });
// or: await client.initSession({ mode: "full" });
```

## CLI

After `npm run build` (or `npm link` / global install):

```bash
npx ditoo list
npx ditoo brightness 40
npx ditoo image ./icon.png          # PNG / JPEG / GIF (first frame)
npx ditoo anim examples/test-anim.gif --brightness 40 --device Ditoo
npx ditoo volume set 8
npx ditoo volume get
npx ditoo play
npx ditoo pause
npx ditoo keyboard toggle
npx ditoo datetime
npx ditoo language en
npx ditoo clock set 123
npx ditoo mode light 2 --color 255,0,0 --brightness 80
npx ditoo mode hot
npx ditoo alarm on --time 07:30 --repeat 62
npx ditoo text HI
npx ditoo scroll "Hello"
npx ditoo raw 0x37 --data 00 --query
```

- Multiple devices → interactive pick (or pass `--device <id|name>`)
- Connect commands stop the BLE scan as soon as a device is found (`stopOnFirst`); `list` still waits the full `--timeout`
- `connect` reuses the peripheral from `discover` (no second scan). Minimal init still pauses ~1s after SetUTC (protocol)
- PNG / JPEG / GIF frames are nearest-neighbor scaled to 16×16; WebP not supported (convert to PNG)
- `anim` accepts a `.gif` or a directory of PNGs (streamed `0x8b` playback). If nothing plays, retry with `--init full`
- Stock control opcodes follow [futpib rust](https://github.com/futpib/divoom-ditoo-pro-controller/tree/rust) (BLE only; no USB/Lua/video)

Examples (smoke scripts, after `npm run build`):

- `node examples/brightness.mjs` — brightness
- `node examples/image.mjs` — solid frame + static text
- `node examples/png-image.mjs` — `examples/test-icon.png` → panel
- `node examples/anim.mjs` — GIF animation (`test-anim.gif`, `initMode: "full"`)
- `node examples/text.mjs` — static + scrolling text
- `node examples/volume.mjs` — volume get/set, play/pause
- `node examples/keyboard.mjs` — keyboard backlight next/prev/toggle
- `node examples/modes.mjs` — light / hot / special / music / clock
- `node examples/datetime-clock.mjs` — datetime, language, clock face, queryState
- `node examples/alarm.mjs` — enable then disable a sample alarm
- `node examples/init-full.mjs` — full iOS-verbatim init

## What works today

| Feature | Status |
| --- | --- |
| BLE discover (name / service hints) | Implemented |
| Connect + notify subscribe | Implemented |
| SetUTC handshake + seq keystone (`0x01XX`) | Implemented |
| Minimal init (futpib / Ditoo default) | Implemented |
| Full ~30-command iOS init (`initMode: "full"`) | Implemented (Orion order + font blob; unit-tested) |
| Brightness (`0x74`) | Implemented (protocol + unit fixtures; hardware TBD in this repo) |
| Volume / play / pause / keyboard backlight | Implemented (futpib opcodes; CLI) |
| Clock face / datetime / language / display modes / alarm | Implemented (futpib; CLI) |
| Lighting / clock channel / startup channel / play slot | Packet builders + client methods |
| Static image (`0x44` + `bd 31` / `9f` preamble) | Implemented (Orion protocol; unit-tested) |
| PNG / JPEG / GIF → 16×16 (`frameFromImage` + CLI) | Implemented (WebP → convert to PNG) |
| GIF / PNG-sequence → animation (`framesFromGif` / `ditoo anim`) | Implemented (streamed `0x8b`; unit-tested) |
| Animation upload (`0x8b` announce / chunks / commit + AA frames) | Implemented (**streamed playback**; unit-tested) |
| Persistent boot channel (`0x8a`) | Implemented (Orion-validated opcode; not hardware-smoked here) |
| Text display | Rasterize → image/animation (CLI `text` / `scroll`) |
| Raw opcode send / query | Implemented (`ditoo raw`) |
| Notify/response parser (`0x33`, `0x46`, …) | Implemented |
| Packet CRC / envelope fixtures | Unit-tested against futpib / Orion fixtures |
| Classic RFCOMM transport | **Not** implemented (documented only) |
| Flash-persist upload → Custom slot | **Not** implemented — open decode upstream (see below) |
| Hardware smoke on physical Ditoo | **Still missing** |

### Custom slots (what is / isn’t sourced)

- **Yes:** `setStartupChannel(CHANNEL.CUSTOM_1|2|3)` — persistent boot channel selection.
- **Yes:** `uploadAnimation*` — streamed playback while connected.
- **No (open upstream):** opcodes that flash-save an upload into a Custom slot across
  power-cycle, and Custom-channel slot select (Signal `playSlot` ≠ Custom). Cited in
  [orionparrott/divoom-protocol open questions](https://github.com/orionparrott/divoom-protocol#open-questions).
  This package does **not** invent those opcodes.

## Scripts

```bash
npm test        # packet / session / command / init / media / notify unit tests
npm run build   # emit dist/
npm run typecheck
```

## Protocol sources

Cited in code and [`PROTOCOL.md`](./PROTOCOL.md); do not invent unsupported opcodes.

- [futpib/divoom-ditoo-pro-controller](https://github.com/futpib/divoom-ditoo-pro-controller)
- [Orion Parrott — Decoding the Divoom BLE protocol](https://orionparrott.substack.com/p/i-taught-claude-to-control-an-led)
- [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol) (init: `client.py`, font blob: `_font_blob.py`)
- [Andreas Mausch — Ditoo Pro Classic SPP](https://andreas-mausch.de/blog/2023-08-14-divoom-ditoo-pro/)
- [RomRider/node-divoom-timebox-evo PROTOCOL.md](https://github.com/RomRider/node-divoom-timebox-evo/blob/master/PROTOCOL.md)

## License

MIT
