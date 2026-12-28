import { afterEach, expect, test } from "bun:test";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "../../test/helpers.ts";
import { loadConfig } from "../config/config.ts";
import { fakeLinearReader, linearIssue, memoryKeyStore } from "../../test/fake-linear.ts";
import {
  assertRepoWorkingDirectory,
  buildRuntime,
  describeLinear,
  REPO_ROOT,
  type Runtime,
  type RuntimeOptions,
} from "./runtime.ts";

const opened: Runtime[] = [];
afterEach(() => {
  for (const runtime of opened.splice(0)) runtime.db.close();
});

function configFor(env: Record<string, string>) {
  return loadConfig({ MULTITASKER_DATA_DIR: join(makeTempDir(), "data"), ...env }, "/home/x");
}

/** The runtime on an in-memory key store unless `options` gives one: tests never touch the keychain. */
async function build(config: ReturnType<typeof configFor>, options: RuntimeOptions = {}) {
  const runtime = await buildRuntime(config, { keyStore: memoryKeyStore().store, ...options });
  opened.push(runtime);
  return runtime;
}

test("creates the data directory and opens the database inside it (AC-5.8)", async () => {
  const config = configFor({});
  await build(config);
  expect(existsSync(config.dbPath)).toBe(true);
  expect(existsSync(config.filesDir)).toBe(true);
});

test("without a Linear API key there is no reader and issues show 'Linear not configured'", async () => {
  const runtime = await build(configFor({}), {
    makeReader: () => {
      throw new Error("reader must not be created without a key");
    },
  });
  expect(runtime.services.linearKey.source()).toBe("none");
  expect(describeLinear(runtime.services)).toBe("not configured");
  const project = runtime.services.projects.create({ name: "Alpha" });
  const todo = runtime.services.todos.create(project.id, { title: "A" });
  const attached = await runtime.services.todos.attachIssue(
    todo.id,
    "https://linear.app/acme/issue/ABC-1",
  );
  expect(attached.linearIssue?.state).toBe("not_configured");
  expect(runtime.services.linearSync.configured()).toBe(false);
});

test("a Linear API key creates a reader from that key and wires it into the services", async () => {
  const keys: string[] = [];
  const fake = fakeLinearReader({
    issues: { "ABC-1": linearIssue("ABC-1", { title: "Ship it" }) },
  });
  const runtime = await build(configFor({ LINEAR_API_KEY: "lin_api_test" }), {
    makeReader: (apiKey) => {
      keys.push(apiKey);
      return fake.reader;
    },
  });

  expect(keys).toEqual(["lin_api_test"]);
  expect(describeLinear(runtime.services)).toBe("configured by LINEAR_API_KEY");
  const project = runtime.services.projects.create({ name: "Alpha" });
  const todo = runtime.services.todos.create(project.id, { title: "A" });
  const attached = await runtime.services.todos.attachIssue(
    todo.id,
    "https://linear.app/acme/issue/ABC-1",
  );
  expect(attached.linearIssue?.state).toBe("fresh");
  expect(attached.linearIssue?.snapshot?.title).toBe("Ship it");
  expect(runtime.services.linearSync.configured()).toBe(true);
});

test("without LINEAR_API_KEY the key saved in the web app is used", async () => {
  const keys: string[] = [];
  const runtime = await build(configFor({}), {
    keyStore: memoryKeyStore("lin_api_saved").store,
    makeReader: (apiKey) => {
      keys.push(apiKey);
      return fakeLinearReader().reader;
    },
  });
  expect(keys).toEqual(["lin_api_saved"]);
  expect(describeLinear(runtime.services)).toBe("configured in the web app");
});

test("LINEAR_API_KEY wins: the saved key is not even read", async () => {
  const { store } = memoryKeyStore("lin_api_saved");
  const runtime = await build(configFor({ LINEAR_API_KEY: "lin_api_env" }), {
    keyStore: {
      ...store,
      get: () => Promise.reject(new Error("the saved key must not be read")),
    },
    makeReader: () => fakeLinearReader().reader,
  });
  expect(runtime.services.linearKey.source()).toBe("environment");
});

test("by default a key yields the real reader (no request is made)", async () => {
  const runtime = await build(configFor({ LINEAR_API_KEY: "lin_api_test" }));
  expect(runtime.services.linearSync.configured()).toBe(true);
});

test("services run on the system clock", async () => {
  const runtime = await build(configFor({}));
  const before = Date.now();
  const project = runtime.services.projects.create({ name: "Alpha" });
  const after = Date.now();
  const createdAt = new Date(project.createdAt).getTime();
  expect(createdAt).toBeGreaterThanOrEqual(before);
  expect(createdAt).toBeLessThanOrEqual(after);
});

test("REPO_ROOT is the directory holding package.json", () => {
  expect(existsSync(join(REPO_ROOT, "package.json"))).toBe(true);
});

test("the working directory check passes in the repository root, also through a symlink", () => {
  expect(() => {
    assertRepoWorkingDirectory("/x/serve.ts", REPO_ROOT);
  }).not.toThrow();
  const link = join(makeTempDir(), "repo-link");
  symlinkSync(REPO_ROOT, link);
  expect(() => {
    assertRepoWorkingDirectory("/x/serve.ts", link);
  }).not.toThrow();
});

test("the working directory check refuses any other directory and says how to start (FR-8)", () => {
  for (const cwd of [makeTempDir(), join(REPO_ROOT, "src")]) {
    expect(() => {
      assertRepoWorkingDirectory("/x/serve.ts", cwd);
    }).toThrow(
      `Multitasker must be started with the repository as working directory: bun --cwd ${REPO_ROOT} /x/serve.ts`,
    );
  }
});
