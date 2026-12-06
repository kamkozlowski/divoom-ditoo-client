/**
 * Upload a GIF as a streamed 0x8b animation (should loop on-device after disconnect).
 *
 *   npm run build && node examples/anim.mjs
 *   GIF=examples/whatsapp-pulse.gif node examples/anim.mjs
 *
 * If the panel stays blank, use CLI: npx ditoo anim <gif> --live
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DitooClient, framesFromGif } from "../dist/index.js";

const root = dirname(fileURLToPath(import.meta.url));
const gifPath = process.env.GIF ?? join(root, "test-anim.gif");

const devices = await DitooClient.discover({ timeoutMs: 8000, stopOnFirst: true });
if (devices.length === 0) {
  console.error("No Ditoo / Divoom BLE devices found.");
  process.exit(1);
}

const target = devices[0];
console.log(`Using ${target.name} (${target.id})`);

const { frames, frameTimeMs } = framesFromGif(gifPath);
console.log(`GIF frames: ${frames.length}`);

const client = new DitooClient();
await client.connect(target.id, { initMode: "full" });
await client.setBrightness(80);
await client.uploadAnimationFromFrames(0, frames, { frameTimeMs });

console.log("Animation uploaded (device should loop it).");
await client.disconnect();

process.exit(0);
