/**
 * Volume get/set + play/pause smoke.
 *
 *   npm run build && node examples/volume.mjs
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

await client.setVolume(6);
console.log("Volume set to 6.");

try {
  const v = await client.getVolume();
  console.log("Volume reply:", v);
} catch (err) {
  console.warn("getVolume: no reply —", err instanceof Error ? err.message : err);
}

await client.play();
console.log("Play.");
await new Promise((r) => setTimeout(r, 800));
await client.pause();
console.log("Pause.");

await client.disconnect();

process.exit(0);
