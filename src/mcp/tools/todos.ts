import { z } from "zod";
import type { Todo, TodoWithProject } from "../../domain/types.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import { SOURCES_INSTRUCTION, errorResult, okJson, toolErrorFrom } from "../results.ts";
import type { RegisterTools } from "../server.ts";
import { LINEAR_ISSUE_DESCRIPTION, toLinearIssueResult } from "./linear-issue-result.ts";

// Field rules (required title, length limits, trimming) live in the domain schemas; the tool
// schemas only shape the input so the service can report domain messages like "title is required".
const PriorityInputSchema = z
  .enum(["low", "medium", "high"])
  .describe('How important the todo is: "high", "medium" or "low".');

const AddTodoInputSchema = z.object({
  project_id: z.string().describe("ID of the project to add the todo to."),
  title: z.string().describe("Short title of the todo (1-500 characters)."),
  details: z.string().optional().describe("Optional plain-text details (up to 20,000 characters)."),
  priority: PriorityInputSchema.optional().describe(
    'Priority: "high", "medium" or "low". Omit for "medium".',
  ),
});

const UpdateTodoInputSchema = z.object({
  todo_id: z.string().describe("ID of the todo to update."),
  title: z.string().optional().describe("New title (1-500 characters). Omit to keep."),
  details: z
    .string()
    .nullable()
    .optional()
    .describe("New details; null clears them. Omit to keep."),
  done: z.boolean().optional().describe("true marks the todo done, false not done. Omit to keep."),
  priority: PriorityInputSchema.optional().describe(
    'New priority: "high", "medium" or "low". Omit to keep.',
  ),
  project_id: z
    .string()
    .optional()
    .describe(
      'ID of the project to move the todo to (from list_projects; "Unassigned" is the inbox). ' +
        "Omit to keep.",
    ),
});

const LIST_LIMIT_DEFAULT = 100;
const LIST_LIMIT_MAX = 200;

const ListTodosInputSchema = z.object({
  project_ids: z
    .array(z.string())
    .optional()
    .describe("Only todos of these projects (IDs from list_projects). Omit for every project."),
  include_done: z
    .boolean()
    .optional()
    .describe("true also lists done todos, after the open ones. Default false."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIST_LIMIT_MAX)
    .optional()
    .describe(
      `Maximum todos to return (1-${String(LIST_LIMIT_MAX)}, default ${String(LIST_LIMIT_DEFAULT)}).`,
    ),
  cursor: z
    .string()
    .optional()
    .describe(
      "nextCursor from a previous list_todos call with the same filter, to get the next page.",
    ),
});

const toTodoResult = ({ id, projectId, title, details, done, priority }: Todo) => ({
  id,
  projectId,
  title,
  details,
  done,
  priority,
});

const toListedTodo = (todo: TodoWithProject) => ({
  id: todo.id,
  projectId: todo.projectId,
  projectName: todo.projectName,
  title: todo.title,
  priority: todo.priority,
  done: todo.done,
  hasDetails: todo.details !== null,
  linearIssue: toLinearIssueResult(todo.linearIssue),
});

export const registerTodoTools: RegisterTools = (server, { services }) => {
  server.registerTool(
    "add_todo",
    {
      title: "Add todo",
      description:
        "Add an open todo to a project. Use it to turn conversations, notes or transcripts into " +
        'tracked work. Set priority "high" for urgent or blocking work, "low" for nice-to-haves. ' +
        "Returns the created todo as JSON: { id, projectId, title, details, done, priority }. " +
        SOURCES_INSTRUCTION,
      inputSchema: AddTodoInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ project_id: projectId, title, details, priority }) => {
      try {
        return okJson(toTodoResult(services.todos.create(projectId, { title, details, priority })));
      } catch (err) {
        return toolErrorFrom(err);
      }
    },
  );

  server.registerTool(
    "update_todo",
    {
      title: "Update todo",
      description:
        "Change a todo's title, details, done state or priority, or move it to another project " +
        'with project_id, e.g. out of the "Unassigned" inbox once it is clear which project it ' +
        "belongs to. Only the supplied fields change; if any is invalid, nothing changes. " +
        "Returns the updated todo as JSON: { id, projectId, title, details, done, priority }. " +
        SOURCES_INSTRUCTION,
      inputSchema: UpdateTodoInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    ({ todo_id: todoId, project_id: projectId, ...patch }) => {
      try {
        if (projectId === undefined) {
          return okJson(toTodoResult(services.todos.update(todoId, patch)));
        }
        // Look both up first so an unknown todo or project changes nothing; the update then
        // validates the fields before the move.
        services.todos.get(todoId);
        services.projects.get(projectId);
        services.todos.update(todoId, patch);
        return okJson(toTodoResult(services.todos.move(todoId, projectId)));
      } catch (err) {
        return toolErrorFrom(err);
      }
    },
  );

  server.registerTool(
    "list_todos",
    {
      title: "List todos across projects",
      description:
        "List todos across every project (or the given ones), the way the owner's dashboard shows " +
        "them: open first, then by priority (high, medium, low), then oldest first. Use it to " +
        'answer "what should I work on?" or to find a todo\'s ID. Done todos are left out unless ' +
        'include_done is true. Todos in the "Unassigned" inbox are not yet filed under a ' +
        "project. Details are not included (hasDetails says whether there are any); use " +
        "get_project_overview for them. " +
        LINEAR_ISSUE_DESCRIPTION +
        " Returns JSON: { todos: [{ id, projectId, projectName, title, priority, done, " +
        "hasDetails, linearIssue }], total, nextCursor } where nextCursor is null on the last page.",
      inputSchema: ListTodosInputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    ({ project_ids: projectIds, include_done: includeDone = false, limit, cursor }) => {
      const offset = decodeCursor(cursor);
      if (offset === null) {
        return errorResult("cursor is invalid; omit it to start from the first todo");
      }
      try {
        const todos = services.todos.listAcross({ projectIds, includeDone });
        const end = offset + (limit ?? LIST_LIMIT_DEFAULT);
        return okJson({
          todos: todos.slice(offset, end).map(toListedTodo),
          total: todos.length,
          nextCursor: end < todos.length ? encodeCursor(end) : null,
        });
      } catch (err) {
        return toolErrorFrom(err);
      }
    },
  );
};
