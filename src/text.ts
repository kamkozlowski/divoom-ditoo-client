/**
 * Text display via pixel rasterization (not a native BLE text opcode).
 *
 * Community BLE reverse-engineering ([orionparrott/divoom-protocol](https://github.com/orionparrott/divoom-protocol),
 * Orion's Substack writeup) does **not** document a dedicated scrolling/static
 * text opcode for the modern BLE generation. [futpib/divoom-ditoo-pro-controller](https://github.com/futpib/divoom-ditoo-pro-controller)
 * implements CLI text by rasterizing glyphs to 16×16 frames and uploading them
 * as image/animation payloads — and notes that image/animation/text over BLE
 * are not yet hardware-validated on that project.
 *
 * This module follows that supported path: a tiny built-in 3×5 glyph set
 * renders ASCII into RGB frames suitable for `0x44` (static) or `0x8b`
 * (scrolling animation). No invented wire opcodes.
 */

import type { Rgb } from "./image.js";
import { solidFrame } from "./image.js";

/** 3×5 glyphs — rows top→bottom, bits left→right (bit 2 = leftmost). */
const GLYPHS: Record<string, number[]> = {
  " ": [0, 0, 0, 0, 0],
  A: [0b010, 0b101, 0b111, 0b101, 0b101],
  B: [0b110, 0b101, 0b110, 0b101, 0b110],
  C: [0b011, 0b100, 0b100, 0b100, 0b011],
  D: [0b110, 0b101, 0b101, 0b101, 0b110],
  E: [0b111, 0b100, 0b110, 0b100, 0b111],
  F: [0b111, 0b100, 0b110, 0b100, 0b100],
  G: [0b011, 0b100, 0b101, 0b101, 0b011],
  H: [0b101, 0b101, 0b111, 0b101, 0b101],
  I: [0b111, 0b010, 0b010, 0b010, 0b111],
  J: [0b001, 0b001, 0b001, 0b101, 0b010],
  K: [0b101, 0b101, 0b110, 0b101, 0b101],
  L: [0b100, 0b100, 0b100, 0b100, 0b111],
  M: [0b101, 0b111, 0b111, 0b101, 0b101],
  N: [0b101, 0b111, 0b111, 0b111, 0b101],
  O: [0b010, 0b101, 0b101, 0b101, 0b010],
  P: [0b110, 0b101, 0b110, 0b100, 0b100],
  Q: [0b010, 0b101, 0b101, 0b111, 0b011],
  R: [0b110, 0b101, 0b110, 0b101, 0b101],
  S: [0b011, 0b100, 0b010, 0b001, 0b110],
  T: [0b111, 0b010, 0b010, 0b010, 0b010],
  U: [0b101, 0b101, 0b101, 0b101, 0b111],
  V: [0b101, 0b101, 0b101, 0b101, 0b010],
  W: [0b101, 0b101, 0b111, 0b111, 0b101],
  X: [0b101, 0b101, 0b010, 0b101, 0b101],
  Y: [0b101, 0b101, 0b010, 0b010, 0b010],
  Z: [0b111, 0b001, 0b010, 0b100, 0b111],
  "0": [0b111, 0b101, 0b101, 0b101, 0b111],
  "1": [0b010, 0b110, 0b010, 0b010, 0b111],
  "2": [0b111, 0b001, 0b111, 0b100, 0b111],
  "3": [0b111, 0b001, 0b111, 0b001, 0b111],
  "4": [0b101, 0b101, 0b111, 0b001, 0b001],
  "5": [0b111, 0b100, 0b111, 0b001, 0b111],
  "6": [0b111, 0b100, 0b111, 0b101, 0b111],
  "7": [0b111, 0b001, 0b010, 0b010, 0b010],
  "8": [0b111, 0b101, 0b111, 0b101, 0b111],
  "9": [0b111, 0b101, 0b111, 0b001, 0b111],
  "!": [0b010, 0b010, 0b010, 0b000, 0b010],
  "?": [0b111, 0b001, 0b010, 0b000, 0b010],
  ".": [0b000, 0b000, 0b000, 0b000, 0b010],
  ":": [0b000, 0b010, 0b000, 0b010, 0b000],
  "-": [0b000, 0b000, 0b111, 0b000, 0b000],
  "+": [0b000, 0b010, 0b111, 0b010, 0b000],
  "=": [0b000, 0b111, 0b000, 0b111, 0b000],
  "*": [0b101, 0b010, 0b111, 0b010, 0b101],
  "/": [0b001, 0b001, 0b010, 0b100, 0b100],
  "#": [0b101, 0b111, 0b101, 0b111, 0b101],
  "'": [0b010, 0b010, 0b000, 0b000, 0b000],
  '"': [0b101, 0b101, 0b000, 0b000, 0b000],
};

const GLYPH_W = 3;
const GLYPH_H = 5;
const GLYPH_GAP = 1;

export interface TextRenderOptions {
  /** Foreground RGB (default white). */
  fg?: Rgb;
  /** Background RGB (default black). */
  bg?: Rgb;
  /** Vertical offset of the 5-row glyph band (default 5 → roughly centered). */
  y?: number;
}

function resolveGlyph(ch: string): number[] {
  const upper = ch.toUpperCase();
  return GLYPHS[upper] ?? GLYPHS["?"]!;
}

/** Rasterize `text` into a wide bitmap (columns of 5-bit glyph rows), then crop. */
function layoutColumns(text: string): number[][] {
  const columns: number[][] = [];
  for (let i = 0; i < text.length; i++) {
    const glyph = resolveGlyph(text[i]!);
    for (let col = 0; col < GLYPH_W; col++) {
      const column: number[] = [];
      for (let row = 0; row < GLYPH_H; row++) {
        column.push((glyph[row]! >> (GLYPH_W - 1 - col)) & 1);
      }
      columns.push(column);
    }
    if (i < text.length - 1) {
      columns.push(Array.from({ length: GLYPH_H }, () => 0));
    }
  }
  return columns;
}

function paintWindow(
  columns: number[][],
  offset: number,
  fg: Rgb,
  bg: Rgb,
  y: number,
): Rgb[] {
  const pixels = solidFrame(bg[0], bg[1], bg[2]);
  const ink: Rgb = [fg[0], fg[1], fg[2]];
  for (let x = 0; x < 16; x++) {
    const col = columns[offset + x];
    if (!col) {
      continue;
    }
    for (let row = 0; row < GLYPH_H; row++) {
      if (!col[row]) {
        continue;
      }
      const py = y + row;
      if (py < 0 || py >= 16) {
        continue;
      }
      // Copy RGB so frames never share mutable color refs with options.fg.
      pixels[py * 16 + x] = [ink[0], ink[1], ink[2]];
    }
  }
  return pixels;
}

/**
 * Render a short string into a single 16×16 RGB frame (left-aligned, clipped).
 * Suitable for `staticImage` / `0x44`.
 */
export function renderStaticText(text: string, options: TextRenderOptions = {}): Rgb[] {
  if (!text) {
    throw new Error("text must not be empty");
  }
  const fg = options.fg ?? ([255, 255, 255] as const);
  const bg = options.bg ?? ([0, 0, 0] as const);
  const y = options.y ?? 5;
  const columns = layoutColumns(text);
  return paintWindow(columns, 0, fg, bg, y);
}

export interface ScrollingTextOptions extends TextRenderOptions {
  /** Milliseconds per scroll step (default 120). */
  frameTimeMs?: number;
  /** Extra blank columns after the text before clearing (default 8). */
  tailPadding?: number;
}

/**
 * Build scrolling frames for `displayScrollingText` (uploaded as one `0x8b` animation).
 * Each frame shifts the glyph band one pixel left.
 */
export function renderScrollingText(
  text: string,
  options: ScrollingTextOptions = {},
): { frames: Rgb[][]; frameTimeMs: number } {
  if (!text) {
    throw new Error("text must not be empty");
  }
  const fg = options.fg ?? ([255, 255, 255] as const);
  const bg = options.bg ?? ([0, 0, 0] as const);
  const y = options.y ?? 5;
  const frameTimeMs = options.frameTimeMs ?? 120;
  const tailPadding = options.tailPadding ?? 8;

  // Short lead-in (from the right) + trail so the band clears the 16px window.
  const leadIn = 8;
  const columns: number[][] = [];
  for (let i = 0; i < leadIn; i++) {
    columns.push(Array.from({ length: GLYPH_H }, () => 0));
  }
  columns.push(...layoutColumns(text));
  for (let i = 0; i < GLYPH_GAP + tailPadding; i++) {
    columns.push(Array.from({ length: GLYPH_H }, () => 0));
  }

  const frames: Rgb[][] = [];
  const steps = Math.max(1, columns.length - 15);
  for (let offset = 0; offset < steps; offset++) {
    frames.push(paintWindow(columns, offset, fg, bg, y));
  }
  frames.push(solidFrame(bg[0], bg[1], bg[2]));
  return { frames, frameTimeMs };
}
