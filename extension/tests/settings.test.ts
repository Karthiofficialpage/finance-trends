import { describe, expect, it } from "vitest";
import { clampNearMiss, clampWatch, normalizeSettings, optsSuffix } from "../src/shared";

describe("X5 near-miss setting", () => {
  it("defaults to 2 pts for old saved settings", () => {
    expect(normalizeSettings({ targetTolerance: true }).nearMiss).toBe(2);
  });
  it("clamps to 0-25 in 0.25-pt steps", () => {
    expect([clampNearMiss(-3), clampNearMiss(99), clampNearMiss("3.1"), clampNearMiss("abc")]).toEqual([0, 25, 3, 2]);
  });
  it("labels the rule set", () => {
    expect(optsSuffix({ targetTolerance: true, nearMiss: 3.5, openingWatch: 0 })).toBe(" + X5 ±3.5");
    expect(optsSuffix({ targetTolerance: false, nearMiss: 3.5, openingWatch: 0 })).toBe("");
    expect(optsSuffix({ targetTolerance: true, nearMiss: 2, openingWatch: 30 })).toBe(" + X5 ±2 + E4 30 min");
  });
});

describe("E5 fair value gap setting", () => {
  it("is off for old saved settings and keeps a saved choice", () => {
    expect(normalizeSettings({ targetTolerance: true }).fairValueGap).toBe(false);
    expect(normalizeSettings({ fairValueGap: true }).fairValueGap).toBe(true);
    expect(normalizeSettings({ fairValueGap: "yes" }).fairValueGap).toBe(false);
  });
  it("labels the rule set", () => {
    expect(optsSuffix({ targetTolerance: false, nearMiss: 2, openingWatch: 0, fairValueGap: true })).toBe(" + E5 FVG");
  });
});

describe("E6 wait after a failure setting", () => {
  it("is off for old saved settings and keeps a saved choice", () => {
    expect(normalizeSettings({ targetTolerance: true }).failWait).toBe(false);
    expect(normalizeSettings({ failWait: true }).failWait).toBe(true);
  });
  it("labels the rule set", () => {
    expect(optsSuffix({ targetTolerance: false, nearMiss: 2, openingWatch: 0, failWait: true })).toBe(" + E6 wait");
  });
});

describe("E4 opening watch setting", () => {
  it("defaults to 30 min for old saved settings", () => {
    expect(normalizeSettings({ targetTolerance: true }).openingWatch).toBe(30);
    expect(normalizeSettings({ openingWatch: 0 }).openingWatch).toBe(0);
  });
  it("clamps to whole minutes from 0 to 180", () => {
    expect([clampWatch(-5), clampWatch(999), clampWatch("44.6"), clampWatch("abc")]).toEqual([0, 180, 45, 30]);
  });
});
