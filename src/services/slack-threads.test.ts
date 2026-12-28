import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError } from "../domain/errors.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createSlackThreadsRepo } from "../storage/slack-threads-repo.ts";
import { createProjectsService } from "./projects.ts";
import { createSlackThreadsService } from "./slack-threads.ts";

const NOW = "2026-12-18T08:00:00.000Z";

function setup() {
  const dir = makeTempDir();
  const db = openTestDb(dir);
  const clock = fixedClock(NOW);
  const ids = sequentialIds("s");
  const projects = createProjectsService({
    repo: createProjectsRepo(db),
    files: createFileStore(join(dir, "files"), sequentialIds("k")),
    ids,
    clock,
  });
  const service = createSlackThreadsService({
    repo: createSlackThreadsRepo(db),
    projects,
    ids,
    clock,
  });
  return { clock, projects, service, inbox: projects.inbox() };
}

const report = (overrides: Record<string, unknown> = {}) => ({
  channelId: "C0123ABCD",
  threadTs: "1797579207.303329",
  latestTs: "1797580119.919629",
  channelName: "#growth",
  permalink: "https://acme.slack.com/archives/C0123ABCD/p1797579207303329",
  title: "Ada asks for the status of the login bug",
  summary: "Wants to know whether to escalate.",
  priority: "high",
  ...overrides,
});

function domainErrorOf(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("expected a DomainError");
}

describe("recordCheck", () => {
  test("adds a new thread, open and in the inbox, and remembers when the check happened", () => {
    const { service, inbox } = setup();
    expect(service.lastCheckAt()).toBeNull();

    const result = service.recordCheck([report({ title: "  Status? " })]);

    expect(result.checkedAt).toBe(NOW);
    expect(result.threads.map((t) => t.outcome)).toEqual(["added"]);
    expect(result.threads[0]?.thread).toEqual({
      id: "s1",
      projectId: inbox.id,
      channelId: "C0123ABCD",
      threadTs: "1797579207.303329",
      latestTs: "1797580119.919629",
      channelName: "#growth",
      permalink: "https://acme.slack.com/archives/C0123ABCD/p1797579207303329",
      title: "Status?",
      summary: "Wants to know whether to escalate.",
      priority: "high",
      done: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(service.lastCheckAt()).toBe(NOW);
  });

  test("files a new thread under the reported project, but never moves a tracked one", () => {
    const { service, projects, inbox } = setup();
    const alpha = projects.create({ name: "Alpha" });
    const beta = projects.create({ name: "Beta" });

    const [added] = service.recordCheck([report({ projectId: alpha.id })]).threads;
    expect(added?.thread.projectId).toBe(alpha.id);

    const id = added?.thread.id ?? "";
    service.move(id, inbox.id);
    const [again] = service.recordCheck([report({ projectId: beta.id })]).threads;
    expect(again?.outcome).toBe("updated");
    expect(service.get(id).projectId).toBe(inbox.id);
  });

  test("reporting a tracked thread again refreshes it instead of adding another", () => {
    const { service } = setup();
    service.recordCheck([report()]);

    const [again] = service.recordCheck([
      report({ title: "New title", priority: "low", latestTs: "1797590000.000001" }),
    ]).threads;

    expect(again?.outcome).toBe("updated");
    expect(service.list().map((t) => [t.title, t.priority, t.latestTs])).toEqual([
      ["New title", "low", "1797590000.000001"],
    ]);
  });

  test("a done thread reopens only on activity after the latest it had", () => {
    const { service } = setup();
    const [added] = service.recordCheck([report()]).threads;
    const id = added?.thread.id ?? "";
    service.setDone(id, true);

    const [same] = service.recordCheck([report({ title: "Same activity" })]).threads;
    expect(same?.outcome).toBe("still_done");
    expect(service.get(id)).toMatchObject({ done: true, title: "Same activity" });

    // An older latest ts (e.g. a stale read) neither reopens it nor winds its activity back.
    service.recordCheck([report({ latestTs: "1797579300.000000" })]);
    expect(service.get(id)).toMatchObject({ done: true, latestTs: "1797580119.919629" });

    const [newer] = service.recordCheck([report({ latestTs: "1797580119.919630" })]).threads;
    expect(newer?.outcome).toBe("reopened");
    expect(service.get(id)).toMatchObject({ done: false, latestTs: "1797580119.919630" });
  });

  test("an empty check is recorded: nothing needs the owner", () => {
    const { clock, service } = setup();
    service.recordCheck([]);
    clock.advance(60_000);

    expect(service.recordCheck([])).toEqual({ checkedAt: "2026-12-18T08:01:00.000Z", threads: [] });
    expect(service.lastCheckAt()).toBe("2026-12-18T08:01:00.000Z");
  });

  test("one invalid thread rejects the whole check, naming it; nothing is saved", () => {
    const { service } = setup();
    const cases: [unknown, string][] = [
      [
        [report(), report({ threadTs: "1797579208.000000", permalink: "https://evil.example/x" })],
        "threads[1]: permalink must be a Slack link (https://<workspace>.slack.com/archives/...)",
      ],
      [
        [report({ permalink: "http://acme.slack.com/archives/C1/p1" })],
        "threads[0]: permalink must be a Slack link (https://<workspace>.slack.com/archives/...)",
      ],
      [
        [report({ threadTs: "yesterday" })],
        "threads[0]: thread ts must be a Slack message ts such as 1797579207.303329",
      ],
      [
        [report({ latestTs: "1797579207.303328" })],
        "threads[0]: latest ts must not be before thread ts",
      ],
      [
        [report({ channelId: "#growth" })],
        "threads[0]: channel ID must be a Slack channel ID such as C0123ABCD",
      ],
      [[report({ summary: " " })], "threads[0]: summary is required"],
      [[report({ projectId: "nope" })], 'threads[0]: no project with ID "nope"'],
      [
        [report(), report({ title: "Again" })],
        "threads[1]: channel C0123ABCD thread 1797579207.303329 is already in this check; report each thread once",
      ],
      ["not a list", "threads must be a list"],
    ];
    for (const [input, message] of cases) {
      const error = domainErrorOf(() => service.recordCheck(input));
      expect(error.code).toBe("validation");
      expect(error.message).toBe(message);
    }
    expect(service.list({ includeDone: true })).toEqual([]);
    expect(service.lastCheckAt()).toBeNull();
  });
});

describe("list, setDone and move", () => {
  test("lists open first, then by priority, then the latest activity first", () => {
    const { service } = setup();
    const thread = (title: string, threadTs: string, priority: string) =>
      report({ title, threadTs, latestTs: threadTs, priority });
    service.recordCheck([
      thread("Old high", "1797000000.000000", "high"),
      thread("Low", "1797500000.000000", "low"),
      thread("New high", "1797400000.000000", "high"),
      thread("Handled", "1797600000.000000", "high"),
    ]);
    const handled = service.list().find((t) => t.title === "Handled");
    service.setDone(handled?.id ?? "", true);

    expect(service.list().map((t) => t.title)).toEqual(["New high", "Old high", "Low"]);
    expect(service.list({ includeDone: true }).map((t) => t.title)).toEqual([
      "New high",
      "Old high",
      "Low",
      "Handled",
    ]);
  });

  test("filters by project and carries the project's name", () => {
    const { service, projects, inbox } = setup();
    const alpha = projects.create({ name: "Alpha" });
    service.recordCheck([
      report({ title: "In Alpha", projectId: alpha.id }),
      report({ title: "In the inbox", threadTs: "1797579208.000000" }),
    ]);

    expect(service.list({ projectIds: [alpha.id] }).map((t) => t.title)).toEqual(["In Alpha"]);
    expect(service.list({ projectIds: [inbox.id] })[0]?.projectName).toBe("Unassigned");
    expect(service.list({ projectIds: [] })).toHaveLength(2);
  });

  test("move files a thread under any project; unknown threads and projects are not found", () => {
    const { service, projects } = setup();
    const alpha = projects.create({ name: "Alpha" });
    const [added] = service.recordCheck([report()]).threads;
    const id = added?.thread.id ?? "";

    expect(service.move(id, alpha.id).projectId).toBe(alpha.id);
    expect(domainErrorOf(() => service.move(id, "nope")).code).toBe("not_found");
    expect(service.get(id).projectId).toBe(alpha.id);
    expect(domainErrorOf(() => service.setDone("nope", true)).message).toBe(
      'No Slack thread with ID "nope"',
    );
  });

  test("deleting a project deletes its threads", async () => {
    const { service, projects } = setup();
    const alpha = projects.create({ name: "Alpha" });
    service.recordCheck([report({ projectId: alpha.id })]);

    await projects.remove(alpha.id);

    expect(service.list({ includeDone: true })).toEqual([]);
  });
});
