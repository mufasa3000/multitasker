import { describe, expect, test } from "bun:test";
import { randomId } from "./ids.ts";

describe("randomId", () => {
  test("returns 12 lowercase base32 characters", () => {
    for (let i = 0; i < 200; i++) {
      expect(randomId()).toMatch(/^[a-z2-7]{12}$/);
    }
  });

  test("does not repeat", () => {
    const ids = new Set(Array.from({ length: 1_000 }, () => randomId()));
    expect(ids.size).toBe(1_000);
  });
});
