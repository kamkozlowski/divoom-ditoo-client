/**
 * Sync date/time, set language, poke clock face, query state.
 *
 *   npm run build && node examples/datetime-clock.mjs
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

const now = new Date();
await client.setDateTime(now);
console.log("Date/time set to", now.toISOString());

await client.setLanguage("en");
console.log("Language: en");

await client.setClockFace(1);
console.log("Clock face set to 1.");

try {
  const id = await client.getClockFace();
  console.log("Clock face reply:", id);
} catch (err) {
  console.warn("getClockFace:", err instanceof Error ? err.message : err);
}

await client.clock();
const state = await client.queryState();
console.log(
  "queryState:",
  state.map((s) => ({ kind: s.kind, channel: s.state?.channel, bri: s.state?.brightness })),
);

await client.disconnect();

process.exit(0);
