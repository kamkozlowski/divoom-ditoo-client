/**
 * Cycle keyboard backlight (next → prev → toggle).
 *
 *   npm run build && node examples/keyboard.mjs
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

for (const action of ["next", "prev", "toggle"]) {
  console.log(`keyboard ${action}…`);
  await client.keyboardBacklight(action);
  await new Promise((r) => setTimeout(r, 700));
}

console.log("Done.");
await client.disconnect();

process.exit(0);
