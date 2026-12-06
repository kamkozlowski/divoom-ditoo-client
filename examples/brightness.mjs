/**
 * Example: discover a Ditoo over BLE, connect, set brightness.
 *
 *   npm run build
 *   node examples/brightness.mjs
 *
 * On macOS, grant Bluetooth permission to your terminal / Node process.
 */
import { DitooClient } from "../dist/index.js";

const devices = await DitooClient.discover({ timeoutMs: 10000 });
if (devices.length === 0) {
  console.error("No Ditoo / Divoom BLE devices found.");
  process.exit(1);
}

console.log("Found:");
for (const d of devices) {
  console.log(`  ${d.name}  id=${d.id}  rssi=${d.rssi}`);
}

const target = devices[0];
const client = new DitooClient();
client.on("notification", (buf) => {
  console.log("notify:", buf.toString("hex"));
});

console.log(`Connecting to ${target.name}…`);
await client.connect(target.id);
console.log("Connected + session unlocked. Setting brightness to 40…");
await client.setBrightness(40);
console.log("Done.");
await client.disconnect();

process.exit(0);
