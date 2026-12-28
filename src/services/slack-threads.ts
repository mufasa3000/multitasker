import type { Clock } from "../domain/clock.ts";
import { DomainError, notFound } from "../domain/errors.ts";
import type { IdGenerator } from "../domain/ids.ts";
import { isLaterTs } from "../domain/slack-thread.ts";
import type { SlackThread } from "../domain/types.ts";
import {
  SlackCheckInputSchema,
  SlackThreadInputSchema,
  parseInput,
  type SlackThreadInput,
} from "../domain/validation.ts";
import type { SlackThreadsRepo } from "../storage/slack-threads-repo.ts";
import type {
  ProjectsService,
  SlackCheckResult,
  SlackThreadOutcome,
  SlackThreadsService,
} from "./types.ts";

export interface SlackThreadsDeps {
  repo: SlackThreadsRepo;
  /** Where new threads are filed when the report names no project. */
  projects: Pick<ProjectsService, "inbox">;
  ids: IdGenerator;
  clock: Clock;
}

export function createSlackThreadsService({
  repo,
  projects,
  ids,
  clock,
}: SlackThreadsDeps): SlackThreadsService {
  const require = (id: string): SlackThread => {
    const thread = repo.find(id);
    if (thread === null) throw notFound("Slack thread", id);
    return thread;
  };

  /** Every reported thread parsed, each named by its index; a thread may be reported once. */
  const parseCheck = (input: unknown): SlackThreadInput[] => {
    const items = parseInput(SlackCheckInputSchema, input);
    const seen = new Set<string>();
    return items.map((item, index) => {
      const at = `threads[${String(index)}]`;
      const thread = parseInput(SlackThreadInputSchema, item, at);
      const key = `${thread.channelId} ${thread.threadTs}`;
      if (seen.has(key)) {
        throw new DomainError(
          "validation",
          `${at}: channel ${thread.channelId} thread ${thread.threadTs} is already in this check; report each thread once`,
          "threads",
        );
      }
      seen.add(key);
      if (thread.projectId !== null && !repo.projectExists(thread.projectId)) {
        throw new DomainError(
          "validation",
          `${at}: no project with ID "${thread.projectId}"`,
          "threads",
        );
      }
      return thread;
    });
  };

  /** Add the reported thread, or refresh the tracked one, reopening it on newer activity. */
  const record = (
    report: SlackThreadInput,
    now: string,
    inboxId: string,
  ): { thread: SlackThread; outcome: SlackThreadOutcome } => {
    const { projectId, ...fields } = report;
    const existing = repo.findByKey(report.channelId, report.threadTs);
    if (existing === null) {
      const thread: SlackThread = {
        id: ids(),
        projectId: projectId ?? inboxId,
        ...fields,
        done: false,
        createdAt: now,
        updatedAt: now,
      };
      repo.insert(thread);
      return { thread, outcome: "added" };
    }
    const isNewer = isLaterTs(report.latestTs, existing.latestTs);
    const thread: SlackThread = {
      ...existing,
      ...fields,
      latestTs: isNewer ? report.latestTs : existing.latestTs,
      done: existing.done && !isNewer,
      updatedAt: now,
    };
    repo.update(thread);
    if (!existing.done) return { thread, outcome: "updated" };
    return { thread, outcome: thread.done ? "still_done" : "reopened" };
  };

  return {
    list: ({ projectIds = [], includeDone = false } = {}) =>
      repo.list({ projectIds: projectIds.length === 0 ? null : projectIds, includeDone }),

    get: require,

    recordCheck(input): SlackCheckResult {
      const reports = parseCheck(input);
      const checkedAt = clock.now().toISOString();
      const inboxId = projects.inbox().id;
      return repo.transaction(() => {
        const threads = reports.map((report) => record(report, checkedAt, inboxId));
        repo.setLastCheckAt(checkedAt);
        return { checkedAt, threads };
      });
    },

    lastCheckAt: () => repo.lastCheckAt(),

    setDone(id, done) {
      return repo.transaction(() => {
        const thread = { ...require(id), done, updatedAt: clock.now().toISOString() };
        repo.update(thread);
        return thread;
      });
    },

    move(id, projectId) {
      return repo.transaction(() => {
        const existing = require(id);
        if (!repo.projectExists(projectId)) throw notFound("project", projectId);
        const thread = { ...existing, projectId, updatedAt: clock.now().toISOString() };
        repo.update(thread);
        return thread;
      });
    },
  };
}
