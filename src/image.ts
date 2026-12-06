/**
 * `0x44` static image encoder — palette + indexed pixels.
 *
 * Ported from [orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol)
 * `encoder.py` (MIT). Inner layout verified against iOS HCI captures for the
 * modern BLE generation (Backpack M / TimeBox-Evo / Ditoo BLE path).
 *
 * Wire payload (before FE EF AA 55 wrapping):
 *
 * ```
 * 44 00 0a 0a 04 aa  [frameSize_lo frameSize_hi]  F4 01 00  [color_count]
 * [palette RGB…]  [LSB-first packed pixel indices — no bit-reversal]
 * ```
 *
 * `frameSize` = 7 + paletteBytes + pixelBytes (counts from the `AA` marker).
 * The `F4 01 00` triad is required — zeros are silently ignored by the panel.
 */

export type Rgb = readonly [number, number, number];

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** Build a 16×16 solid-color frame (256 RGB tuples). */
export function solidFrame(r: number, g: number, b: number): Rgb[] {
  const rr = clampByte(r);
  const gg = clampByte(g);
  const bb = clampByte(b);
  // Unique tuple per pixel — shared references break later in-place edits / encoders.
  return Array.from({ length: 256 }, () => [rr, gg, bb] as const);
}
/**
 * Encode 256 RGB tuples into a `0x44` image payload (not yet envelope-wrapped).
 */
export function encodeImage(pixels: ReadonlyArray<Rgb>): Buffer {
  if (pixels.length !== 256) {
    throw new Error(`expected 256 pixels (16×16), got ${pixels.length}`);
  }

  const palette: Rgb[] = [];
  const indexMap = new Map<number, number>();
  const indices: number[] = [];

  for (const [r0, g0, b0] of pixels) {
    const r = clampByte(r0);
    const g = clampByte(g0);
    const b = clampByte(b0);
    const key = (r << 16) | (g << 8) | b;
    let idx = indexMap.get(key);
    if (idx === undefined) {
      if (palette.length >= 256) {
        throw new Error("image has more than 256 unique colors — quantize first");
      }
      idx = palette.length;
      indexMap.set(key, idx);
      palette.push([r, g, b]);
    }
    indices.push(idx);
  }

  const paletteSize = palette.length;
  const bitsPerPixel =
    paletteSize > 1 ? Math.max(1, Math.ceil(Math.log2(paletteSize))) : 1;

  const pixelBytes = Buffer.alloc(Math.ceil((256 * bitsPerPixel) / 8));
  let currentByte = 0;
  let bitPos = 0;
  let out = 0;
  for (const idx of indices) {
    for (let i = 0; i < bitsPerPixel; i++) {
      if ((idx >> i) & 1) {
        currentByte |= 1 << bitPos;
      }
      bitPos += 1;
      if (bitPos === 8) {
        pixelBytes[out++] = currentByte;
        currentByte = 0;
        bitPos = 0;
      }
    }
  }
  if (bitPos > 0) {
    pixelBytes[out++] = currentByte;
  }
  const packedPixels = pixelBytes.subarray(0, out);

  const paletteBytes = Buffer.alloc(paletteSize * 3);
  for (let i = 0; i < paletteSize; i++) {
    const [r, g, b] = palette[i]!;
    paletteBytes[i * 3] = r;
    paletteBytes[i * 3 + 1] = g;
    paletteBytes[i * 3 + 2] = b;
  }

  const frameSize = 7 + paletteBytes.length + packedPixels.length;
  return Buffer.concat([
    Buffer.from([0x44, 0x00, 0x0a, 0x0a, 0x04, 0xaa]),
    Buffer.from([frameSize & 0xff, (frameSize >> 8) & 0xff, 0xf4, 0x01, 0x00, paletteSize & 0xff]),
    paletteBytes,
    packedPixels,
  ]);
}
