import { describe, expect, it } from "vitest";
import { clampNearMiss, normalizeSettings, x5Suffix } from "../src/shared";

describe("X5 near-miss setting", () => {
  it("defaults to 2 pts for old saved settings", () => {
    expect(normalizeSettings({ targetTolerance: true }).nearMiss).toBe(2);
  });
  it("clamps to 0-25 in 0.25-pt steps", () => {
    expect([clampNearMiss(-3), clampNearMiss(99), clampNearMiss("3.1"), clampNearMiss("abc")]).toEqual([0, 25, 3, 2]);
  });
  it("labels the rule set", () => {
    expect(x5Suffix({ targetTolerance: true, nearMiss: 3.5 })).toBe(" + X5 ±3.5");
    expect(x5Suffix({ targetTolerance: false, nearMiss: 3.5 })).toBe("");
  });
});
