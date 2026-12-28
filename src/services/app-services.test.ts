import { expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { loadConfig } from "../config/config.ts";
import { fakeLinearReader, linearDeps, linearIssue } from "../../test/fake-linear.ts";
import type { LinearReader } from "../sources/linear/types.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createServices } from "./app-services.ts";

function setup(env: Record<string, string> = {}, linear: LinearReader | null = null) {
  const dir = makeTempDir();
  const config = loadConfig({ MULTITASKER_DATA_DIR: dir, ...env }, dir);
  const services = createServices({
    db: openTestDb(dir),
    files: createFileStore(config.filesDir, sequentialIds("k")),
    ids: sequentialIds("x"),
    clock: fixedClock("2026-03-01T10:00:00.000Z"),
    config,
    linear: linearDeps(linear).deps,
  });
  return { services, config };
}

const storedFiles = (filesDir: string): string[] =>
  existsSync(filesDir) ? readdirSync(filesDir) : [];

test("wires working projects, todos and overview services", async () => {
  const { services } = setup();
  const project = services.projects.create({ name: "Alpha" });
  const todo = services.todos.create(project.id, { title: "A" });
  const overview = await services.overview.get(project.id);
  expect(overview.todos).toEqual([todo]);
  expect(services.projects.list().find((p) => p.id === project.id)).toMatchObject({
    openTodoCount: 1,
  });
});

test("wires notes, files and links into the overview", async () => {
  const { services } = setup();
  const project = services.projects.create({ name: "Alpha" });
  const note = services.notes.create(project.id, { kind: "note", title: "N", body: "B" });
  const file = await services.files.upload(project.id, {
    originalName: "a.txt",
    mediaType: "text/plain",
    bytes: new Uint8Array([65]),
    description: "File",
  });
  const link = services.links.create(project.id, {
    url: "https://example.com",
    title: "L",
    description: "D",
  });
  const overview = await services.overview.get(project.id);
  expect(overview.notes.map((n) => n.id)).toEqual([note.id]);
  expect(overview.files).toEqual([file]);
  expect(overview.links).toEqual([link]);
});

test("the files service uses the configured upload limit", async () => {
  const { services } = setup({ MULTITASKER_UPLOAD_LIMIT_MB: "1" });
  const project = services.projects.create({ name: "Alpha" });
  const error = await services.files
    .upload(project.id, {
      originalName: "big.bin",
      mediaType: "",
      bytes: new Uint8Array(1024 * 1024 + 1),
      description: "Big",
    })
    .catch((caught: unknown) => caught);
  expect(error).toMatchObject({ code: "too_large", message: "file is larger than the 1 MB limit" });
});

test("removing a project deletes the stored copies of files uploaded to it (AC-1.5, AC-7.7)", async () => {
  const { services, config } = setup();
  const alpha = services.projects.create({ name: "Alpha" });
  const beta = services.projects.create({ name: "Beta" });
  const upload = (projectId: string, name: string) =>
    services.files.upload(projectId, {
      originalName: name,
      mediaType: "text/plain",
      bytes: new TextEncoder().encode(name),
      description: name,
    });
  const a1 = await upload(alpha.id, "a1.txt");
  const a2 = await upload(alpha.id, "a2.txt");
  const b1 = await upload(beta.id, "b1.txt");

  await services.projects.remove(alpha.id);

  expect(storedFiles(config.filesDir)).toEqual([b1.storageKey]);
  expect(() => services.files.get(a1.id)).toThrow();
  expect(() => services.files.get(a2.id)).toThrow();
  expect(services.files.list(beta.id)).toEqual([b1]);
});

test("wires Linear sync and todo issues without a reader as not configured (AC-10.8)", async () => {
  const { services } = setup();
  const project = services.projects.create({ name: "Alpha" });
  const todo = services.todos.create(project.id, { title: "A" });
  const attached = await services.todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");
  expect(attached.linearIssue).toMatchObject({
    state: "not_configured",
    reason: "Linear not configured",
  });
  expect(services.linearSync.configured()).toBe(false);
  expect(await services.linearSync.sync({ force: true })).toMatchObject({ imported: 0 });
});

test("wires the configured Linear reader into todos and Linear sync", async () => {
  const fake = fakeLinearReader({
    issues: { "ABC-1": linearIssue("ABC-1", { title: "T" }) },
    mine: [linearIssue("ABC-2", { title: "Mine" })],
  });
  const { services } = setup({}, fake.reader);
  const project = services.projects.create({ name: "Alpha" });
  const todo = services.todos.create(project.id, { title: "A" });
  const attached = await services.todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");
  expect(attached.linearIssue).toMatchObject({ state: "fresh", snapshot: { title: "T" } });
  expect(services.linearSync.configured()).toBe(true);
  expect(await services.linearSync.sync()).toMatchObject({ imported: 1 });
  const inbox = services.projects.inbox();
  expect(services.todos.list(inbox.id).map((t) => t.title)).toEqual(["Mine"]);
  expect(fake.calls).toEqual(["getIssue:ABC-1", "listMyOpenIssues"]);
});
