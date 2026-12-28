import { expect, test } from "bun:test";
import { join } from "node:path";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { fakeLinearReader, linearIssue } from "../../test/fake-linear.ts";
import type { LinearReader } from "../sources/linear/types.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createFilesRepo } from "../storage/files-repo.ts";
import { createLinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import { createLinksRepo } from "../storage/links-repo.ts";
import { createNotesRepo } from "../storage/notes-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createSlackThreadsRepo } from "../storage/slack-threads-repo.ts";
import { createTodosRepo } from "../storage/todos-repo.ts";
import { createFilesService } from "./files.ts";
import { createLinksService } from "./links.ts";
import { createNotesService } from "./notes.ts";
import { createOverviewService } from "./overview.ts";
import { createProjectsService } from "./projects.ts";
import { createSlackThreadsService } from "./slack-threads.ts";
import { createTodosService } from "./todos.ts";

function setup(reader: LinearReader | null = null) {
  const dir = makeTempDir();
  const db = openTestDb(dir);
  const clock = fixedClock("2026-03-01T10:00:00.000Z");
  const ids = sequentialIds("x");
  const store = createFileStore(join(dir, "files"), sequentialIds("k"));
  const projects = createProjectsService({
    repo: createProjectsRepo(db),
    files: store,
    ids,
    clock,
  });
  const todos = createTodosService({
    repo: createTodosRepo(db, { linearConfigured: () => reader !== null }),
    issues: createLinearIssuesRepo(db),
    ids,
    clock,
    reader: () => reader,
    timeoutMs: 5_000,
  });
  const notes = createNotesService({ repo: createNotesRepo(db), ids, clock });
  const files = createFilesService({
    repo: createFilesRepo(db),
    files: store,
    ids,
    clock,
    uploadLimitBytes: 1024,
  });
  const links = createLinksService({ repo: createLinksRepo(db), ids, clock });
  const slackThreads = createSlackThreadsService({
    repo: createSlackThreadsRepo(db),
    projects,
    ids,
    clock,
  });
  const overview = createOverviewService({ projects, todos, notes, files, links, slackThreads });
  return { projects, todos, notes, files, links, slackThreads, overview };
}

test("overview returns the project with its todos, notes, files, links and Slack threads (AC-9.1)", async () => {
  const { projects, todos, notes, files, links, slackThreads, overview } = setup();
  const project = projects.create({ name: "Alpha", description: "d" });
  const a = todos.create(project.id, { title: "A" });
  const b = todos.create(project.id, { title: "B" });
  todos.toggle(a.id);
  const n1 = notes.create(project.id, { kind: "note", title: "N1", body: "secret body" });
  const n2 = notes.create(project.id, {
    kind: "transcript",
    title: "N2",
    body: "x",
    meetingDate: "2026-11-20",
  });
  const f1 = await files.upload(project.id, {
    originalName: "a.txt",
    mediaType: "text/plain",
    bytes: new Uint8Array([65]),
    description: "File A",
  });
  const l1 = links.create(project.id, {
    url: "https://example.com",
    title: "Example",
    description: "Link",
  });
  const thread = (threadTs: string, projectId: string) => ({
    channelId: "C1",
    threadTs,
    latestTs: threadTs,
    channelName: "#alpha",
    permalink: "https://acme.slack.com/archives/C1/p1",
    title: `Thread ${threadTs}`,
    summary: "Asks for a review",
    projectId,
  });
  const other = projects.create({ name: "Other" });
  const {
    threads: [handled, open],
  } = slackThreads.recordCheck([
    thread("1700000000.000001", project.id),
    thread("1700000000.000002", project.id),
    thread("1700000000.000003", other.id),
  ]);
  if (handled === undefined || open === undefined) throw new Error("expected two threads");
  slackThreads.setDone(handled.thread.id, true);

  const result = await overview.get(project.id);

  expect(result.project).toEqual(project);
  expect(result.todos.map((t) => t.id)).toEqual([b.id, a.id]);
  expect(result.notes.map((n) => n.id)).toEqual([n2.id, n1.id]);
  expect(result.notes[0]).toMatchObject({ kind: "transcript", meetingDate: "2026-11-20" });
  expect(result.notes[1]).not.toHaveProperty("body");
  expect(result.files).toEqual([f1]);
  expect(result.links).toEqual([l1]);
  expect(result.slackThreads.map((t) => t.id)).toEqual([open.thread.id, handled.thread.id]);
  expect(Object.keys(result).sort()).toEqual([
    "files",
    "links",
    "notes",
    "project",
    "slackThreads",
    "todos",
  ]);
});

test("overview for an unknown project rejects with not_found (AC-3.3)", async () => {
  const { overview } = setup();
  const error = await overview.get("nope").catch((caught: unknown) => caught);
  expect(error).toMatchObject({ code: "not_found", message: 'No project with ID "nope"' });
});

test("overview todos carry their cached Linear issue without calling Linear", async () => {
  const fake = fakeLinearReader({
    issues: { "ABC-1": linearIssue("ABC-1", { title: "Fix login" }) },
  });
  const { projects, todos, overview } = setup(fake.reader);
  const project = projects.create({ name: "Alpha" });
  const todo = todos.create(project.id, { title: "Login" });
  await todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");

  const result = await overview.get(project.id);

  expect(result.todos[0]?.linearIssue).toMatchObject({
    identifier: "ABC-1",
    state: "fresh",
    snapshot: { title: "Fix login" },
  });
  expect(fake.calls).toEqual(["getIssue:ABC-1"]);
});
