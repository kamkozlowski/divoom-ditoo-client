/**
 * Static image + short text smoke (needs a physical Ditoo + Bluetooth permission).
 *
 *   npm run build && node examples/image.mjs
 */
import { DitooClient, solidFrame } from "../dist/index.js";

const devices = await DitooClient.discover({ timeoutMs: 8000 });
if (devices.length === 0) {
  console.error("No Ditoo/Divoom BLE devices found");
  process.exit(1);
}

console.log(
  "Found:",
  devices.map((d) => `${d.name} (${d.id}, rssi=${d.rssi})`).join(", "),
);

const client = new DitooClient();
client.on("response", (parsed) => {
  console.log("response:", parsed.kind, parsed.command?.toString(16));
});

await client.connect(devices[0].id);
await client.setBrightness(60);
await client.staticImage(solidFrame(0, 180, 255));
await client.displayText("OK", { fg: [255, 255, 255], bg: [0, 40, 80] });
const state = await client.queryState();
console.log(
  "queryState replies:",
  state.map((s) => ({ kind: s.kind, channel: s.state?.channel, bri: s.state?.brightness })),
);
await client.disconnect();

process.exit(0);
