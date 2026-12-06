/**
 * Load examples/test-icon.png and send as a static 16×16 image.
 *
 *   npm run build && node examples/png-image.mjs
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DitooClient, frameFromImage } from "../dist/index.js";

const root = dirname(fileURLToPath(import.meta.url));
const icon = join(root, "test-icon.png");

const devices = await DitooClient.discover({ timeoutMs: 8000, stopOnFirst: true });
if (devices.length === 0) {
  console.error("No Ditoo / Divoom BLE devices found.");
  process.exit(1);
}

const target = devices[0];
console.log(`Using ${target.name} (${target.id})`);

const pixels = frameFromImage(icon);
const client = new DitooClient();
await client.connect(target.id);
await client.setBrightness(50);
await client.staticImage(pixels);

console.log(`Sent ${icon}`);
await client.disconnect();

process.exit(0);
