import type { Todo, TodoPriority } from "./types.ts";

/** Every priority, in display order: highest first. */
export const TODO_PRIORITIES = ["high", "medium", "low"] as const satisfies readonly TodoPriority[];

export const DEFAULT_PRIORITY: TodoPriority = "medium";

export const PRIORITY_LABELS: Record<TodoPriority, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export interface TodoCounts {
  open: Record<TodoPriority, number>;
  openTotal: number;
  done: number;
}

/** Open todos per priority, all open todos, and done todos. */
export function summarizeTodos(todos: readonly Pick<Todo, "priority" | "done">[]): TodoCounts {
  const counts: TodoCounts = { open: { high: 0, medium: 0, low: 0 }, openTotal: 0, done: 0 };
  for (const todo of todos) {
    if (todo.done) {
      counts.done += 1;
    } else {
      counts.open[todo.priority] += 1;
      counts.openTotal += 1;
    }
  }
  return counts;
}
