/**
 * Example: connect with the full iOS-verbatim init (~30 commands).
 *
 * Prefer `initMode: "full"` for Backpack M / TimeBox-Evo image & animation
 * unlock. Ditoo brightness / basic controls usually work with the default
 * `"minimal"` path (see examples/brightness.mjs).
 *
 *   npm run build
 *   node examples/init-full.mjs
 *
 * On macOS, grant Bluetooth permission to your terminal / Node process.
 */
import { DitooClient, solidFrame } from "../dist/index.js";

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
client.on("response", (parsed) => {
  console.log("response:", parsed.kind, parsed.command?.toString(16));
});

console.log(`Connecting to ${target.name} with initMode: "full"…`);
await client.connect(target.id, { initMode: "full" });
console.log("Full init complete. Setting brightness + solid frame…");

await client.setBrightness(50);
await client.staticImage(solidFrame(255, 0, 128));

console.log("Done.");
await client.disconnect();

process.exit(0);
