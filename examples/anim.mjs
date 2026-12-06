/**
 * Upload a GIF as a streamed 0x8b animation (usually loops on-device).
 *
 *   npm run build && node examples/anim.mjs
 *
 * Uses initMode "full" — more reliable for animation unlock on some panels.
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DitooClient, framesFromGif } from "../dist/index.js";

const root = dirname(fileURLToPath(import.meta.url));
const gifPath = join(root, "test-anim.gif");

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
await client.setBrightness(50);
await client.uploadAnimationFromFrames(0, frames, { frameTimeMs });

console.log("Animation uploaded (device should loop it).");
await client.disconnect();

process.exit(0);
