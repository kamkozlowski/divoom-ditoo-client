/**
 * Static + scrolling text (rasterized 3×5 glyphs → 0x44 frames).
 *
 *   npm run build && node examples/text.mjs
 */
import { DitooClient } from "../dist/index.js";

const devices = await DitooClient.discover({ timeoutMs: 8000, stopOnFirst: true });
if (devices.length === 0) {
  console.error("No Ditoo / Divoom BLE devices found.");
  process.exit(1);
}

const target = devices[0];
console.log(`Using ${target.name} (${target.id})`);

const client = new DitooClient();
await client.connect(target.id);
await client.setBrightness(50);

await client.displayText("HI", { fg: [255, 255, 255], bg: [0, 40, 80] });
console.log("Static text sent — waiting 1.5s…");
await new Promise((r) => setTimeout(r, 1500));

console.log("Scrolling “HELLO” (frame-by-frame; takes a few seconds)…");
await client.displayScrollingText("HELLO", {
  fg: [255, 220, 0],
  bg: [0, 20, 40],
  frameTimeMs: 100,
});

console.log("Done.");
await client.disconnect();

process.exit(0);
