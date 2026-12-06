# Ditoo / Divoom BLE protocol notes

Independent reverse-engineering summary for the **modern BLE generation** of Divoom
panels (Ditoo / Ditoo Pro `-Light`, Backpack M, TimeBox-Evo-audio, Pixoo BLE).
Not affiliated with Divoom.

## Transports

| Transport | Identity (typical) | macOS | Notes |
| --- | --- | --- | --- |
| **BLE GATT** (preferred here) | `DitooPro-Light` | CoreBluetooth via `@abandonware/noble` | Wrapped packets, paced writes |
| Classic RFCOMM / SPP | `DitooPro-Audio` | Poor Node support | Works on Linux BlueZ; see Andreas Mausch |

This library implements **BLE only**. Classic framing helpers exist for documentation.

## GATT

- Service: `49535343-fe7d-4ae5-8fa9-9fafd205e455`
- Write: `49535343-8841-43f4-a8d4-ecbe34729bb3` (active)
- Notify: `49535343-1e4d-4bd9-ba61-23c647249616`
- Ignore the advertised `ACA3` write target on this generation — it is inert.

Write in ≤138-byte app-layer chunks (iOS pattern). Prefer ATT write-with-response
and ~50ms pacing for short commands; animation uploads use ~70ms inter-chunk pacing
(orionparrott). Full init throttles ritual commands at ~60ms
(`INIT_THROTTLE_MS`).

## Envelope

```
FE EF AA 55 | len_lo len_hi | seq_hi seq_lo 00 00 00 | payload | crc_lo crc_hi
```

- `len` = seq(2) + zeros(3) + payload + crc(2)
- CRC = truncated uint16 **sum** of length bytes + content (not CRC-16)

Long-form animation chunks replace the seq field with a `00 8b` marker (see below).

Fixture (brightness 0, seq `0x0101`):

```
feefaa550900010100000074007f00
```

## Session keystone

1. First packet: JSON `{"Command":"Device\/SetUTC","Utc":…,"Time":"YYYY-MM-DD HH:MM:SS"}`
   with sequence **`0x0001`**.
2. Immediately bump sequence so the high byte becomes **`0x01`** (`0x0101`, then `0x0102`…).
3. Without that bump the stack ACKs writes but the display driver ignores them.

## Commands implemented in this package

| Helper | Wire payload | Status |
| --- | --- | --- |
| `setUtc` | JSON SetUTC | Implemented |
| `syncTime` | `18 …` | Implemented |
| `setBrightness` | `74 BB` | Implemented (BLE-verified on Ditoo fw 306007 via futpib) |
| `lighting` | `45 01 RR GG BB BRI 00 01` | Implemented (decoded; hardware TBD on Ditoo) |
| `clockChannel` / `cloudChannel` | `45 00` / `45 02` | Implemented |
| `setStartupChannel` | `8a 01 CC` | Implemented (NV boot channel; Orion-validated) |
| `playSlot` | `45 04 N` | Implemented (**Signal** presets; Custom-slot select still open) |
| `setVolume` / `getVolume` | `08 VV` / `09` | Implemented (futpib; volume 0–16; get parses notify) |
| `setPlayStatus` | `0a 01` / `0a 00` | Implemented (futpib play/pause) |
| `keyboardBacklight` | `23` + mode | Implemented (futpib next=0/prev=1/toggle=2) |
| `setDateTime` | `18` + Y%100,Y/100,M,D,h,m,s | Implemented (futpib layout; distinct from init `syncTime`) |
| `setLanguage` | `bd 26` + index | Implemented (futpib language map) |
| `setClockFace` / `getClockFace` | `bd 14` LE16 / `bd 15` | Implemented (futpib) |
| `modeLight` / `Hot` / `Special` / `Music` | `45` + futpib payloads | Implemented |
| `setAlarm` | `43` + 10-byte body | Implemented (futpib alarm.rs fixture) |
| `queryState` | `46` | Implemented (notify parser maps reply) |
| `registerController` | `4f` + UUID snippet | Implemented (full init) |
| `deviceInfo` | `ba 01` | Implemented (full init) |
| `sessionUnlock` | `bd 2f 02` then `31` | Implemented (full init; **once only**) |
| `imagePreamble` / `staticImage` | `bd 31` / `9f` + `0x44` | Implemented (Orion BLE path) |
| `animationAnnounce` / `Chunk` / `Commit` | `0x8b` | Implemented (Orion BLE path; streamed playback) |
| Text | render → `0x44` / `0x8b` | Implemented as pixel rasterization (no native BLE text opcode cited) |

## Static image (`0x44`)

Sources: [orionparrott/divoom-protocol `encoder.py`](https://github.com/orionparrott/divoom-protocol/blob/main/divoom_protocol/encoder.py),
[RomRider PROTOCOL.md](https://github.com/RomRider/node-divoom-timebox-evo/blob/master/PROTOCOL.md)
(structure), Orion Substack writeup.

Sequence:

1. Preamble: `bd 31 SLOT 01` then `9f CONFIRM` where `CONFIRM = (SLOT + 0xB1) & 0xff`.
   Slot starts at 0 and advances by **3** per image (iOS pattern).
2. Image packet payload:

```
44 00 0a 0a 04 aa | frameSize_le | F4 01 00 | color_count | palette RGB… | packed indices…
```

Critical BLE-generation details (Orion):

- `F4 01 00` is required (not zeros).
- Pixel indices are packed **LSB-first with no bit-reversal** (older hass-divoom
  bit-reversal is wrong for this generation).
- `frameSize` = 7 + paletteBytes + pixelBytes (from the `AA` marker).

## Animation (`0x8b`)

Sources: [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol)
`commands.py` + `aa_frame.py`; RomRider AA frame format.

Divoom's documented layout (docin.divoom-gz.com; used by
[andreas-mausch/divoom-ditoo-pro-controller](https://github.com/andreas-mausch/divoom-ditoo-pro-controller))
is `8b <control_word> <file_size u32 LE> [<offset_id u16 LE> <≤256 bytes>]`.
Orion's captures read the same bytes as `slot / num_chunks / chunk_idx`, which
only lines up for single-chunk files — multi-chunk uploads then carried a bogus
size and no offsets, so the panel ignored them.

1. **Start** (normal envelope): `8b 00 <file_size u32 LE>`
2. **Data** (long-form, no session seq), one per 256-byte slice:

```
FE EF AA 55 | len | 00 8b | 01 <file_size u32 LE> <offset_id u16 LE> | data | crc
```

   The file body is concatenated AA frames (the `00 00` Orion saw at the start
   of chunk 0 is `offset_id = 0`):

```
AA | frame_len_le | time_ms_le | reuse_palette | ncolors | palette… | packed indices…
```

   `reuse_palette = 1` keeps the previous palette and appends `ncolors` new
   entries; the Divoom app sends the palette once, then `01 00` on every later frame.

3. **Trailer** (long-form): iOS sends one more data packet at
   `offset_id = num_chunks` carrying `00 0c 89 45 21 00 00 00 00 00`
   (not decoded; replayed verbatim).

**Validated upstream:** streamed playback renders immediately and loops after
disconnect. This client uses a shared ≤16-color palette + auto-gain. Fallback if
the panel stays blank: `anim --live` (frame-by-frame `0x44`).
**Still open upstream:** flash-persist of that upload into a Custom channel slot
across power-cycle (see Custom slots below).

## Text display

No dedicated BLE text opcode is documented in Orion's BLE decode or futpib's BLE
notes. futpib's CLI `static-text` / `scrolling-text` **rasterize fonts to 16×16
frames** and send them as image/animation payloads (Classic path exercised;
BLE image/animation/text transfer marked unverified there).

This library follows that supported approach: a tiny built-in 3×5 glyph set
renders ASCII into RGB frames for `staticImage` / `uploadAnimationFromFrames`.
Do not invent a native text opcode until a capture cites one.

## Notify / response parser

Notify characteristic traffic commonly uses **Classic SPP framing** even over BLE:

```
01 | len_lo len_hi | 04 CC 55 | body… | crc_lo crc_hi | 02
```

(with `0x01`/`0x02`/`0x03` escaping inside the body).

Decoded response commands (Orion `docs/opcode-interrogation.md`):

| Cmd | Meaning |
| --- | --- |
| `0x33` | Universal seq-echo ACK (`04 33 55 <seq> 00 00 00 <seq+0x95> 00`) |
| `0x46` | State dump — channel@0, Lighting RGB@3–5, brightness@6 (dup@10) |
| `0x44` / `0x45` | Image / channel ACKs (RomRider Classic notes) |
| `0xf7` | Async heartbeat (`"Nob"` token) — ignore when correlating |

The parser also accepts modern `FE EF AA 55` envelopes if present.
`DitooClient` emits raw `notification` buffers and parsed `response` objects;
`queryState()` sends `0x46` and drains parsed replies after a settle window.

## Init strategies

### Minimal (default — Ditoo-oriented)

Matches the practical path used by [futpib/divoom-ditoo-pro-controller](https://github.com/futpib/divoom-ditoo-pro-controller):

1. Connect + subscribe notify
2. SetUTC + keystone bump
3. Short delay (~1s)
4. Optional `syncTime` + read-only volume primer
5. Control / media commands

```ts
await client.connect(id); // initMode defaults to "minimal"
// or: await client.initSession({ mode: "minimal" });
```

### Full iOS-verbatim (~30 commands) — implemented

Required for reliable image/animation unlock on Backpack M / TimeBox-Evo per
[Orion Parrott](https://orionparrott.substack.com/p/i-taught-claude-to-control-an-led) /
[orionparrott/divoom-protocol `client.init_session`](https://github.com/orionparrott/divoom-protocol/blob/main/divoom_protocol/client.py).

Exact order (do not invent / reorder):

1. `setUtc` (seq `0x0001` → bump `0x0101`)
2. `syncTime` (`0x18`)
3. Throttled ritual queries (~60ms), in Orion order — see
   `FULL_INIT_QUERY_PAYLOADS` in `src/init.ts` (`bd 1f 01`, `8e 00`, …, `76`)
4. `registerController` (`0x4f` + 16-char controller UUID snippet)
5. `76` / `27 02` / `5f 15 0b`
6. Opaque 88-byte **font blob** (`FONT_BLOB` from Orion `_font_blob.py`, HCI
   2026-05-17) + 10-byte **init tail** (`9b 01 4e 6f 62 02 41 04 00 00`)
7. ~1s pause (`INIT_DEVICEINFO_PAUSE_MS`)
8. `deviceInfo` (`ba 01`) + second `registerController`
9. `76` / `27 02`
10. Final unlock: `bd 2f 02` then `31` — **never re-send** after init
    (immediate BLE disconnect if repeated)

```ts
await client.connect(id, { initMode: "full" });
// or after connect without init:
await client.initSession({ mode: "full" });
```

Packet builders: `buildFullInitSteps(session)` / `commands.sessionUnlock`.
Controller UUID: `new DitooSession(uuid)` or auto `randomUUID()`.

## Custom slots / flash-persist

Documented and implemented:

| Capability | Opcode | Notes |
| --- | --- | --- |
| Persistent **boot channel** | `8a 01 CC` (`setStartupChannel`) | Survives power-cycle; Orion-validated. `CC` ∈ Clock…Custom3 (`CHANNEL.*`) |
| Streamed animation upload | `0x8b` announce/chunks/commit | Renders immediately; see Animation section |
| Signal preset play | `45 04 N` (`playSlot`) | Built-in Signal library slots 0–11 |

**Not decoded upstream — intentionally not invented here:**

- Flash-persist of an uploaded animation into Custom 1/2/3 so it survives
  power-cycle as a stored Custom slot. Orion README *Open questions*: uploads
  render; iOS “save to Custom slot forever” likely sends extra undecoded
  commit/save commands around the upload
  ([orionparrott/divoom-protocol README](https://github.com/orionparrott/divoom-protocol#open-questions),
  CHANGELOG Unreleased).
- Direct slot selection **within** Custom 1/2/3. `0x45 0x04 N` is Signal-only;
  Custom-channel select opcode unidentified.
- Speculative live channel switches (`0x45 0x05` “appears to” Custom 1 in Orion
  open questions) — too weak to ship as a stable API.

Practical combo that **is** sourced: upload for live streamed playback, then
`setStartupChannel(CHANNEL.CUSTOM_1)` if you only need the panel to *boot into*
the Custom channel (content still depends on what the firmware already has in
that channel).

## Still missing / TODO

- [x] Full iOS init sequence port (`initSession({ mode: "full" })`)
- [ ] Hardware smoke of image/animation/text / full init on a physical Ditoo (macOS)
- [ ] Flash-persist of uploaded animations to Custom slots (open decode upstream)
- [ ] Custom-channel slot select opcode (open decode upstream)
- [ ] Optional Classic RFCOMM transport for Linux
- [ ] Native BLE text opcode — **only if a capture documents one**

## Sources

- [futpib/divoom-ditoo-pro-controller](https://github.com/futpib/divoom-ditoo-pro-controller) — RFCOMM + BLE, Ditoo brightness/volume on fw 306007; text via rasterization; BLE media unverified there
- [Orion Parrott BLE writeup](https://orionparrott.substack.com/p/i-taught-claude-to-control-an-led) — envelope, keystone, image/animation
- [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol) — MIT Python reference (`0x44`, `0x8b`, AA frames, notify opcodes, full iOS init, font blob)
- [orionparrott/divoom-protocol `_font_blob.py`](https://github.com/orionparrott/divoom-protocol/blob/main/divoom_protocol/_font_blob.py) — 88-byte init blob provenance
- [orionparrott/divoom-protocol `client.init_session`](https://github.com/orionparrott/divoom-protocol/blob/main/divoom_protocol/client.py) — exact ~30-command order + pacing
- [Andreas Mausch SPP blog](https://andreas-mausch.de/blog/2023-08-14-divoom-ditoo-pro/) — Classic reverse-eng
- [RomRider/node-divoom-timebox-evo PROTOCOL.md](https://github.com/RomRider/node-divoom-timebox-evo/blob/master/PROTOCOL.md) — older Classic image / receive format
