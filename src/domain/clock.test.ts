import { describe, expect, test } from "bun:test";
import { systemClock } from "./clock.ts";

describe("systemClock", () => {
  test("returns the current time", () => {
    const before = Date.now();
    const now = systemClock.now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});
