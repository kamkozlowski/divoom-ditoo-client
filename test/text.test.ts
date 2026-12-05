import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderScrollingText, renderStaticText } from "../src/text.ts";

describe("text rasterization", () => {
  it("renders a 16×16 static frame", () => {
    const pixels = renderStaticText("HI", {
      fg: [255, 0, 0],
      bg: [0, 0, 0],
    });
    assert.equal(pixels.length, 256);
    assert.ok(pixels.some(([r, g, b]) => r === 255 && g === 0 && b === 0));
    assert.ok(pixels.some(([r, g, b]) => r === 0 && g === 0 && b === 0));
  });

  it("builds multiple scrolling frames", () => {
    const { frames, frameTimeMs } = renderScrollingText("AB", { frameTimeMs: 80 });
    assert.ok(frames.length > 1);
    assert.equal(frameTimeMs, 80);
    assert.equal(frames[0]!.length, 256);
  });

  it("rejects empty text", () => {
    assert.throws(() => renderStaticText(""));
    assert.throws(() => renderScrollingText(""));
  });
});
