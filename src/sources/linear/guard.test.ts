// Read-only guard (CLAUDE.md principle 1): the Linear module exposes three reads and one write,
// creating an issue; only the web app's create-issue use case reaches the write (never MCP), and
// no other source file uses the Linear SDK directly.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const SRC_DIR = join(REPO_ROOT, "src");
const READER_PATH = "src/sources/linear/reader.ts";
const WRITER_PATH = "src/sources/linear/writer.ts";
const SDK_FILES = ["src/sources/linear/errors.ts", READER_PATH, WRITER_PATH];

/** Matches `from "@linear/sdk"`, `import "@linear/sdk/…"`, `import("@linear/sdk")`, `require(…)`. */
const SDK_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']@linear\/sdk(?:\/[^"']*)?["']/;
const MUTATION_CALL = /\.(?:create|update|delete|archive|unarchive|remove)[A-Z]\w*\s*\(/;
const MUTATION_CALLS = new RegExp(MUTATION_CALL.source, "g");

const sourceFiles = (): string[] =>
  readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => relative(REPO_ROOT, join(SRC_DIR, file)).split("\\").join("/"))
    .sort();

const importsSdk = (file: string): boolean =>
  SDK_IMPORT.test(readFileSync(join(REPO_ROOT, file), "utf8"));

const isTest = (file: string): boolean => /\.test\.tsx?$/.test(file);

const source = (file: string): string => readFileSync(join(REPO_ROOT, file), "utf8");

test("the Linear reader module exports only createLinearReader", async () => {
  expect(Object.keys(await import("./reader.ts"))).toEqual(["createLinearReader"]);
});

test("a reader exposes exactly getIssue, listMyOpenIssues and listMyTeams", async () => {
  const { createLinearReader } = await import("./reader.ts");
  const reader = createLinearReader("lin_api_dummy_key_for_guard_test");
  expect(Object.keys(reader).sort()).toEqual(["getIssue", "listMyOpenIssues", "listMyTeams"]);
});

test("the Linear writer module exports only createLinearWriter", async () => {
  expect(Object.keys(await import("./writer.ts"))).toEqual(["createLinearWriter"]);
});

test("a writer exposes exactly createMyIssue", async () => {
  const { createLinearWriter } = await import("./writer.ts");
  const writer = createLinearWriter("lin_api_dummy_key_for_guard_test");
  expect(Object.keys(writer)).toEqual(["createMyIssue"]);
});

test("only the Linear module's reader, writer and error mapping import @linear/sdk outside tests", () => {
  expect(sourceFiles().filter((file) => !isTest(file) && importsSdk(file))).toEqual(
    [...SDK_FILES].sort(),
  );
});

test("only the create-issue service calls the writer, and MCP never reaches it", () => {
  const callers = sourceFiles().filter(
    (file) =>
      !isTest(file) &&
      !file.startsWith("src/sources/linear/") &&
      /createMyIssue\b/.test(source(file)),
  );
  expect(callers).toEqual(["src/services/linear-create.ts"]);
  const mcp = sourceFiles().filter(
    (file) =>
      file.startsWith("src/mcp/") && /linearCreate|createMyIssue|LinearWriter/.test(source(file)),
  );
  expect(mcp).toEqual([]);
});

test("tests import @linear/sdk only inside src/sources/linear/", () => {
  const offenders = sourceFiles().filter(
    (file) => isTest(file) && importsSdk(file) && !file.startsWith("src/sources/linear/"),
  );
  expect(offenders).toEqual([]);
});

test("the import detector recognises every import form", () => {
  for (const line of [
    'import { LinearClient } from "@linear/sdk";',
    "import type { Issue } from '@linear/sdk';",
    'export { LinearClient } from "@linear/sdk";',
    'import "@linear/sdk/webhooks";',
    'const sdk = await import("@linear/sdk");',
    'const sdk = require("@linear/sdk");',
  ]) {
    expect(SDK_IMPORT.test(line)).toBe(true);
  }
  expect(SDK_IMPORT.test('const name = "@linear/sdk is banned";')).toBe(false);
});

test("the reader never calls an SDK mutation method; the writer calls only createIssue", () => {
  expect(MUTATION_CALL.exec(source(READER_PATH))).toBeNull();
  expect(MUTATION_CALL.exec(source("src/sources/linear/errors.ts"))).toBeNull();
  const writerCalls = [...source(WRITER_PATH).matchAll(MUTATION_CALLS)].map(([call]) =>
    call.replace(/\s*\($/, ""),
  );
  expect(writerCalls).toEqual([".createIssue"]);
  expect(MUTATION_CALL.test("client.createIssue({ title })")).toBe(true);
  expect(MUTATION_CALL.test("client.archiveProject(id)")).toBe(true);
});
