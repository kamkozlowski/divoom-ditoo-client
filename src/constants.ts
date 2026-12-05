/** Divoom ISSC UART-style GATT service (modern BLE generation). */
export const SERVICE_UUID = "49535343-fe7d-4ae5-8fa9-9fafd205e455";

/**
 * Write characteristic used by the official app for display/control traffic.
 * Do not use the advertised ACA3 characteristic — it is inert on this generation.
 */
export const WRITE_CHAR_UUID = "49535343-8841-43f4-a8d4-ecbe34729bb3";

/** Notify characteristic — device ACKs and state replies land here. */
export const NOTIFY_CHAR_UUID = "49535343-1e4d-4bd9-ba61-23c647249616";

/** App-layer BLE write chunk size matching iOS / community captures. */
export const CHUNK_SIZE = 138;

/** Conservative pacing between acknowledged GATT writes (ms). */
export const WRITE_PACING_MS = 50;

/**
 * iOS init inter-command throttle (ms). Faster overflows the device command
 * buffer (orionparrott/divoom-protocol `INIT_THROTTLE_S = 0.06`).
 */
export const INIT_THROTTLE_MS = 60;

/**
 * Pause before `deviceInfo` (`0xba 01`) in the full iOS init (ms).
 * Capture had ~10s UI delay; 1s is enough in practice (Orion).
 */
export const INIT_DEVICEINFO_PAUSE_MS = 1000;

/** Names / prefixes commonly advertised by Ditoo / Divoom BLE radios. */
export const DEVICE_NAME_HINTS = [
  "Ditoo",
  "DitooPro",
  "DitooPro-Light",
  "Divoom",
  "TimeBox",
  "Backpack",
] as const;

export const CHANNEL = {
  CLOCK: 0x00,
  LIGHTING: 0x01,
  CLOUD: 0x02,
  SIGNAL: 0x03,
  CUSTOM_1: 0x04,
  CUSTOM_2: 0x05,
  CUSTOM_3: 0x06,
} as const;

export type ChannelId = (typeof CHANNEL)[keyof typeof CHANNEL];
