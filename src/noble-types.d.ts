/**
 * Minimal typings for `@abandonware/noble`.
 * The published package does not always ship complete TypeScript declarations.
 */
declare module "@abandonware/noble" {
  import { EventEmitter } from "node:events";

  export interface PeripheralAdvertisement {
    localName?: string;
    serviceUuids?: string[];
  }

  export interface Characteristic extends EventEmitter {
    uuid: string;
    properties: string[];
    subscribe(callback: (error?: Error | null) => void): void;
    unsubscribe(callback: (error?: Error | null) => void): void;
    write(
      data: Buffer,
      withoutResponse: boolean,
      callback?: (error?: Error | null) => void,
    ): void;
    on(event: "data", listener: (data: Buffer, isNotification: boolean) => void): this;
  }

  export interface Service {
    uuid: string;
    characteristics?: Characteristic[];
    discoverCharacteristics(
      characteristicUuids: string[],
      callback: (error: Error | null, characteristics: Characteristic[]) => void,
    ): void;
  }

  export interface Peripheral extends EventEmitter {
    id: string;
    uuid: string;
    address: string;
    addressType: string;
    connectable?: boolean;
    advertisement: PeripheralAdvertisement;
    rssi: number;
    services?: Service[];
    connect(callback: (error?: Error | null) => void): void;
    disconnect(callback?: (error?: Error | null) => void): void;
    discoverServices(
      serviceUuids: string[],
      callback: (error: Error | null, services: Service[]) => void,
    ): void;
    on(event: "disconnect", listener: () => void): this;
  }

  export interface Noble extends EventEmitter {
    state: string;
    startScanning(
      serviceUuids?: string[] | readonly string[],
      allowDuplicates?: boolean,
      callback?: (error?: Error | null) => void,
    ): void;
    stopScanning(callback?: () => void): void;
    on(event: "stateChange", listener: (state: string) => void): this;
    on(event: "discover", listener: (peripheral: Peripheral) => void): this;
    removeListener(event: string, listener: (...args: any[]) => void): this;
  }

  const noble: Noble;
  export default noble;
}
