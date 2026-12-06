/**
 * Display modes: light → hot → special → music → clock channel.
 *
 *   npm run build && node examples/modes.mjs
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
await client.setBrightness(60);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("mode light (color)…");
await client.modeLight(2, 255, 40, 0, 80, true);
await pause(1500);

console.log("mode hot…");
await client.modeHot();
await pause(1500);

console.log("mode special 0…");
await client.modeSpecial(0);
await pause(1500);

console.log("mode music 0…");
await client.modeMusic(0);
await pause(1500);

console.log("clock channel…");
await client.clock();

console.log("Done.");
await client.disconnect();

process.exit(0);
