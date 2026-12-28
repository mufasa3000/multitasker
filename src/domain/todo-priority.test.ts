import { describe, expect, test } from "bun:test";
import { PRIORITY_LABELS, TODO_PRIORITIES, summarizeTodos } from "./todo-priority.ts";

describe("todo priority", () => {
  test("priorities are listed in display order, highest first, each with a label", () => {
    expect(TODO_PRIORITIES).toEqual(["high", "medium", "low"]);
    expect(PRIORITY_LABELS).toEqual({ high: "High", medium: "Medium", low: "Low" });
  });

  test("summarizeTodos counts open todos per priority and done todos (AC-13.3)", () => {
    expect(
      summarizeTodos([
        { priority: "high", done: false },
        { priority: "high", done: true },
        { priority: "low", done: false },
        { priority: "medium", done: false },
        { priority: "medium", done: false },
      ]),
    ).toEqual({ open: { high: 1, medium: 2, low: 1 }, openTotal: 4, done: 1 });
  });

  test("summarizeTodos of nothing is all zeros", () => {
    expect(summarizeTodos([])).toEqual({
      open: { high: 0, medium: 0, low: 0 },
      openTotal: 0,
      done: 0,
    });
  });
});
