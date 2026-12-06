export { DitooClient, deviceMatchesFilter } from "./client.js";
export type {
  ConnectOptions,
  DiscoverOptions,
  DiscoveredDevice,
  InitSessionOptions,
} from "./client.js";

export { DitooSession } from "./session.js";
export { buildPacket, buildSppPacket, chunkPacket } from "./packet.js";
export * as commands from "./commands.js";
export {
  LANGUAGE_CODES,
  languageIndex,
  parseClockFaceReply,
} from "./commands.js";
export type {
  AlarmOptions,
  KeyboardBacklightAction,
  LanguageCode,
} from "./commands.js";
export {
  CHANNEL,
  CHUNK_SIZE,
  DEVICE_NAME_HINTS,
  INIT_DEVICEINFO_PAUSE_MS,
  INIT_THROTTLE_MS,
  NOTIFY_CHAR_UUID,
  SERVICE_UUID,
  WRITE_CHAR_UUID,
  WRITE_PACING_MS,
} from "./constants.js";
export type { ChannelId } from "./constants.js";
export { CLASSIC_LIMITATIONS } from "./classic.js";

export { encodeImage, solidFrame } from "./image.js";
export type { Rgb } from "./image.js";

export { frameFromPng } from "./png.js";
export type { FrameFromPngOptions } from "./png.js";

export { frameFromImage } from "./load-image.js";
export type { FrameFromImageOptions } from "./load-image.js";

export { framesFromGif, framesFromPngSequence } from "./gif.js";
export type {
  AnimationFrames,
  FramesFromGifOptions,
  FramesFromPngSequenceOptions,
} from "./gif.js";

export { FRAME_SIZE, blendOverBg, rgbaToFrame16 } from "./resample.js";
export type { ResampleOptions } from "./resample.js";

export {
  DEFAULT_ANIMATION_MAX_COLORS,
  DEFAULT_CHUNK_PAYLOAD_SIZE,
  INNER_STREAM_PREFIX,
  encodeAnimationStream,
  encodeFrame,
  packIndices,
  splitIntoChunks,
} from "./aa-frame.js";
export type { EncodeAnimationStreamOptions, EncodeFrameOptions } from "./aa-frame.js";

export { gainFrame, prepareAnimationFrames, quantizeFrame } from "./quantize.js";

export { NotifyParser, parseStateBody, tryParseNotifyFrame } from "./notify.js";
export type { DeviceState, NotifyKind, ParsedNotify } from "./notify.js";

export { renderScrollingText, renderStaticText } from "./text.js";
export type { ScrollingTextOptions, TextRenderOptions } from "./text.js";

export {
  FONT_BLOB,
  INIT_TAIL,
} from "./font-blob.js";
export {
  FULL_INIT_POST_REGISTER_PAYLOADS,
  FULL_INIT_PRE_UNLOCK_PAYLOADS,
  FULL_INIT_QUERY_PAYLOADS,
  buildFullInitSteps,
  fullInitPayloadOpcodes,
} from "./init.js";
export type { InitMode, InitStep } from "./init.js";
