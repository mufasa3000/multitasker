import { DomainError, notFound } from "../domain/errors.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import { parseLinearUrl } from "../domain/linear-url.ts";
import type { Todo } from "../domain/types.ts";
import {
  LinearUrlSchema,
  TodoInputSchema,
  TodoPatchSchema,
  parseInput,
} from "../domain/validation.ts";
import type { LinearReader } from "../sources/linear/types.ts";
import type { LinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import type { TodosRepo } from "../storage/todos-repo.ts";
import { fetchWithin, recordIssueFetch } from "./linear-fetch.ts";
import type { TodosService } from "./types.ts";

export interface TodosDeps {
  repo: TodosRepo;
  issues: LinearIssuesRepo;
  ids: IdGenerator;
  clock: Clock;
  /** The current key's reader; `null` while no Linear API key is configured. */
  reader: () => LinearReader | null;
  /** How long to wait for Linear before giving up on a fetch. */
  timeoutMs: number;
}

const NOT_AN_ISSUE_URL =
  "URL must be a Linear issue URL (https://linear.app/<workspace>/issue/ABC-123)";
const ISSUES_ONLY = "Only Linear issue URLs can be attached to a todo";

export function createTodosService({
  repo,
  issues,
  ids,
  clock,
  reader,
  timeoutMs,
}: TodosDeps): TodosService {
  const require = (id: string): Todo => {
    const todo = repo.find(id);
    if (todo === null) throw notFound("todo", id);
    return todo;
  };

  const requireProject = (projectId: string): void => {
    if (!repo.projectExists(projectId)) throw notFound("project", projectId);
  };

  /** The issue identifier a pasted URL points at; anything but an issue URL is rejected. */
  const issueIdentifier = (input: unknown): { url: string; identifier: string } => {
    const url = parseInput(LinearUrlSchema, input);
    const target = parseLinearUrl(url);
    if (target === null) throw new DomainError("validation", NOT_AN_ISSUE_URL, "url");
    if (target.kind !== "issue") throw new DomainError("validation", ISSUES_ONLY, "url");
    return { url, identifier: target.key };
  };

  return {
    list(projectId) {
      requireProject(projectId);
      return repo.list(projectId);
    },

    listAcross({ projectIds = [], includeDone = true } = {}) {
      for (const projectId of projectIds) requireProject(projectId);
      return repo.listAcross({
        projectIds: projectIds.length === 0 ? null : projectIds,
        includeDone,
      });
    },

    get: require,

    create(projectId, input) {
      const { title, details, priority } = parseInput(TodoInputSchema, input);
      return repo.transaction(() => {
        requireProject(projectId);
        const now = clock.now().toISOString();
        const todo: Todo = {
          id: ids(),
          projectId,
          title,
          details,
          done: false,
          priority,
          linearIssue: null,
          createdAt: now,
          updatedAt: now,
        };
        repo.insert(todo);
        return todo;
      });
    },

    update(id, patch) {
      const changes = parseInput(TodoPatchSchema, patch);
      return repo.transaction(() => {
        const existing = require(id);
        const todo: Todo = {
          ...existing,
          title: changes.title ?? existing.title,
          details: changes.details === undefined ? existing.details : changes.details,
          done: changes.done ?? existing.done,
          priority: changes.priority ?? existing.priority,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(todo);
        return todo;
      });
    },

    toggle(id) {
      return repo.transaction(() => {
        const existing = require(id);
        const todo: Todo = {
          ...existing,
          done: !existing.done,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(todo);
        return todo;
      });
    },

    remove(id) {
      repo.transaction(() => {
        require(id);
        repo.delete(id);
      });
    },

    move(id, projectId) {
      return repo.transaction(() => {
        const existing = require(id);
        requireProject(projectId);
        const todo: Todo = { ...existing, projectId, updatedAt: clock.now().toISOString() };
        repo.update(todo);
        return todo;
      });
    },

    async attachIssue(id, input) {
      const { url, identifier } = issueIdentifier(input);
      const isNew = repo.transaction(() => {
        const existing = require(id);
        if (existing.linearIssue?.identifier === identifier) return false;
        const owner = issues.findOwner(identifier);
        if (owner !== null) {
          throw new DomainError(
            "conflict",
            `${identifier} is already attached to “${owner.todoTitle}” in ${owner.projectName}`,
            "url",
          );
        }
        const now = clock.now().toISOString();
        issues.attach({
          todoId: id,
          identifier,
          url,
          snapshot: null,
          lastError: null,
          lastAttemptAt: null,
          retryNotBefore: null,
          createdAt: now,
          updatedAt: now,
        });
        issues.markSeen(identifier, now);
        repo.update({ ...existing, updatedAt: now });
        return true;
      });

      const linear = reader();
      if (isNew && linear !== null) {
        const attemptedAt = clock.now().toISOString();
        const outcome = await fetchWithin(() => linear.getIssue(identifier), timeoutMs);
        issues.transaction(() =>
          recordIssueFetch({ issues, todos: repo }, id, identifier, outcome, attemptedAt),
        );
      }
      return require(id);
    },

    detachIssue(id) {
      return repo.transaction(() => {
        const existing = require(id);
        if (existing.linearIssue === null) return existing;
        issues.detach(id);
        const todo: Todo = { ...existing, linearIssue: null, updatedAt: clock.now().toISOString() };
        repo.update(todo);
        return todo;
      });
    },
  };
}
