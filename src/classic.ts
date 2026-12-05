/**
 * Classic Bluetooth RFCOMM / SPP notes for Divoom Ditoo.
 *
 * Historical control path (Andreas Mausch / early futpib work) used Serial Port
 * Profile over Classic BT against the `DitooPro-Audio` identity. That path works
 * well on Linux with BlueZ RFCOMM, but is a poor fit on macOS:
 *
 * - Apple does not expose a general-purpose RFCOMM API comparable to BlueZ.
 * - CoreBluetooth covers BLE GATT only; Classic SPP needs IOBluetooth and is
 *   awkward from Node, often requiring native helpers or external CLI tools.
 * - Dual-mode Ditoo units advertise separate radios: `-Audio` (Classic) and
 *   `-Light` (BLE). Prefer the BLE identity on macOS.
 *
 * This package therefore targets BLE GATT (`@abandonware/noble`). The SPP frame
 * helper in `packet.ts` (`buildSppPacket`) exists for completeness / Linux
 * experimentation and is not wired into the default client.
 *
 * References:
 * - https://andreas-mausch.de/blog/2023-08-14-divoom-ditoo-pro/
 * - https://github.com/futpib/divoom-ditoo-pro-controller (RFCOMM + BLE)
 */

export const CLASSIC_LIMITATIONS = {
  macos: "No practical Node RFCOMM stack; use BLE GATT against the -Light radio.",
  linux: "BlueZ RFCOMM works; Classic framing uses 01…02 packets (see buildSppPacket).",
  preferredTransport: "ble" as const,
};
