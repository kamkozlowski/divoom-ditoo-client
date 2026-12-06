/**
 * Write alarm slot 0 for 07:30 Mon–Fri (repeat bitmask 62), then disable it.
 *
 *   npm run build && node examples/alarm.mjs
 *
 * WARNING: this writes a real alarm on the device. The script turns it off again.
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

const alarm = {
  index: 0,
  time: { hours: 7, minutes: 30 },
  repeat: 62, // Mon–Fri (futpib / Divoom bitmask)
  volume: 40,
};

await client.setAlarm({ ...alarm, enable: true });
console.log("Alarm ON 07:30 Mon–Fri (slot 0).");

await new Promise((r) => setTimeout(r, 500));

await client.setAlarm({ ...alarm, enable: false });
console.log("Alarm OFF (same slot/time).");

await client.disconnect();

process.exit(0);
