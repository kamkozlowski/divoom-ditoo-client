import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deviceMatchesFilter, type DiscoveredDevice } from "../src/client.ts";

const sample: DiscoveredDevice = {
  id: "2fd24c615633ac6e93489212c4727ebf",
  address: "2fd24c615633ac6e93489212c4727ebf",
  name: "DitooPro-Light",
  rssi: -40,
};

describe("deviceMatchesFilter", () => {
  it("accepts all devices when match is omitted", () => {
    assert.equal(deviceMatchesFilter(sample), true);
  });

  it("matches id and name substrings case-insensitively", () => {
    assert.equal(deviceMatchesFilter(sample, "DitooPro"), true);
    assert.equal(deviceMatchesFilter(sample, "2fd24c"), true);
    assert.equal(deviceMatchesFilter(sample, "LIGHT"), true);
    assert.equal(deviceMatchesFilter(sample, "backpack"), false);
  });
});
