// NFR Performance: with 50 projects (the Unassigned inbox included), one holding 500 todos (20 of
// them with an attached Linear issue, cache fresh), 100 notes, 100 files and 100 links, the project
// page and the MCP overview answer within 500 ms and a todo toggle, add or edit within 200 ms, each
// at the 95th percentile over 50 runs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import { buildRuntime, type Runtime } from "../src/cli/runtime.ts";
import { memoryKeyStore } from "./fake-linear.ts";
import { loadConfig } from "../src/config/config.ts";
import type { LinearReader } from "../src/sources/linear/types.ts";
import { createApp } from "../src/ui/app.tsx";
import { makeTempDir } from "./helpers.ts";
import { connectTestClient, type TestClient } from "./mcp-harness.ts";

const RUNS = 50;
const WARMUP_RUNS = 3;
const PORT = 4310;
const OWN_HOST = `127.0.0.1:${String(PORT)}`;

/** Answers from memory, so attached issues are fresh after attaching and never reach Linear. */
const fakeReader: LinearReader = {
  getIssue: (identifier) =>
    Promise.resolve({
      identifier,
      url: `https://linear.app/acme/issue/${identifier}`,
      title: `Issue ${identifier}`,
      status: "In Progress",
      stateType: "started",
      assignee: "Sam",
      priority: "medium",
      fetchedAt: new Date().toISOString(),
    }),
  listMyOpenIssues: () => Promise.resolve([]),
  listMyTeams: () => Promise.resolve([]),
};

let runtime: Runtime;
let app: Hono;
let mcp: TestClient;
let projectId: string;
let todoIds: string[];

beforeAll(async () => {
  const config = loadConfig(
    {
      MULTITASKER_DATA_DIR: makeTempDir(),
      MULTITASKER_PORT: String(PORT),
      // Only switches Linear on: the reader below is a fake, so this key is never sent anywhere.
      LINEAR_API_KEY: "lin_api_fake_for_perf",
    },
    "/",
  );
  runtime = await buildRuntime(config, {
    makeReader: () => fakeReader,
    keyStore: memoryKeyStore().store,
  });
  app = createApp(runtime.services, config);
  const { services } = runtime;

  for (let n = 1; n <= 48; n++) services.projects.create({ name: `Project ${String(n)}` });
  projectId = services.projects.create({ name: "Big project" }).id;

  todoIds = [];
  for (let n = 1; n <= 500; n++) {
    const todo = services.todos.create(projectId, {
      title: `Todo ${String(n)}`,
      details: `Details for todo ${String(n)}. `.repeat(5),
    });
    todoIds.push(todo.id);
    if (n % 3 === 0) services.todos.toggle(todo.id);
  }
  for (let n = 1; n <= 100; n++) {
    services.notes.create(projectId, {
      kind: n % 2 === 0 ? "transcript" : "note",
      title: `Note ${String(n)}`,
      body: `Line ${String(n)} of a synthetic note.\n`.repeat(50),
      meetingDate: n % 2 === 0 ? "2026-01-15" : null,
    });
  }
  for (let n = 1; n <= 100; n++) {
    await services.files.upload(projectId, {
      originalName: `file-${String(n)}.txt`,
      mediaType: "text/plain",
      bytes: new TextEncoder().encode(`Synthetic file ${String(n)}\n`),
      description: `What file ${String(n)} is about`,
    });
  }
  for (let n = 1; n <= 100; n++) {
    services.links.create(projectId, {
      url: `https://example.com/doc/${String(n)}`,
      title: `Link ${String(n)}`,
      description: `Why link ${String(n)} matters`,
    });
  }
  for (const [index, todoId] of todoIds.slice(0, 20).entries()) {
    await services.todos.attachIssue(
      todoId,
      `https://linear.app/acme/issue/ABC-${String(index + 1)}`,
    );
  }

  mcp = await connectTestClient(runtime.services, config);
}, 60_000);

afterAll(async () => {
  await mcp.close();
  runtime.db.close();
});

/** Run `action` WARMUP_RUNS + RUNS times and return the 95th-percentile duration of the RUNS. */
async function p95(action: (run: number) => Promise<void>): Promise<number> {
  for (let run = 0; run < WARMUP_RUNS; run++) await action(run);
  const durations: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const started = performance.now();
    await action(run);
    durations.push(performance.now() - started);
  }
  durations.sort((a, b) => a - b);
  return durations[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
}

describe("NFR performance on the seeded data set", () => {
  test("the data set matches the NFR", async () => {
    const overview = await runtime.services.overview.get(projectId);
    expect(runtime.services.projects.list()).toHaveLength(50);
    expect(overview.todos).toHaveLength(500);
    expect(overview.notes).toHaveLength(100);
    expect(overview.files).toHaveLength(100);
    expect(overview.links).toHaveLength(100);
    const issues = overview.todos.flatMap((todo) => todo.linearIssue ?? []);
    expect(issues).toHaveLength(20);
    expect(issues.every((issue) => issue.state === "fresh")).toBe(true);
  });

  test("project page GET p95 < 500 ms", async () => {
    const ms = await p95(async () => {
      const res = await app.request(`/projects/${projectId}`, { headers: { Host: OWN_HOST } });
      expect(res.status).toBe(200);
      const html = await res.text();
      for (const item of ["Todo 500", "Note 100", "file-100.txt", "Link 100"]) {
        expect(html).toContain(item);
      }
    });
    expect(ms).toBeLessThan(500);
  });

  test("MCP get_project_overview p95 < 500 ms", async () => {
    const ms = await p95(async () => {
      const result = await mcp.callTool("get_project_overview", { project_id: projectId });
      expect(result.isError).toBeFalsy();
      expect(JSON.stringify(result.content)).toContain("Todo 500");
    });
    expect(ms).toBeLessThan(500);
  });

  test("todo toggle POST p95 < 200 ms", async () => {
    const ms = await p95(async (run) => {
      const res = await app.request(`/todos/${todoIds[run % todoIds.length] ?? ""}/toggle`, {
        method: "POST",
        headers: { Host: OWN_HOST, Origin: `http://${OWN_HOST}`, "HX-Request": "true" },
      });
      expect(res.status).toBe(200);
      await res.text();
    });
    expect(ms).toBeLessThan(200);
  });

  test("todo add POST p95 < 200 ms", async () => {
    const before = new Set(runtime.services.todos.list(projectId).map((todo) => todo.id));
    const ms = await p95(async (run) => {
      const res = await app.request(`/projects/${projectId}/todos`, {
        method: "POST",
        headers: { Host: OWN_HOST, Origin: `http://${OWN_HOST}`, "HX-Request": "true" },
        body: new URLSearchParams({ title: `Added todo ${String(run)}`, details: "Added in perf" }),
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("Added todo");
    });
    // Keep the data set at its NFR size for the other measurements.
    for (const todo of runtime.services.todos.list(projectId)) {
      if (!before.has(todo.id)) runtime.services.todos.remove(todo.id);
    }
    expect(runtime.services.todos.list(projectId)).toHaveLength(500);
    expect(ms).toBeLessThan(200);
  });

  test("todo edit POST p95 < 200 ms", async () => {
    const ms = await p95(async (run) => {
      const id = todoIds[run % todoIds.length] ?? "";
      const res = await app.request(`/todos/${id}`, {
        method: "POST",
        headers: { Host: OWN_HOST, Origin: `http://${OWN_HOST}`, "HX-Request": "true" },
        body: new URLSearchParams({
          title: `Edited todo ${String(run)}`,
          details: "Edited in perf",
        }),
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(`Edited todo ${String(run)}`);
    });
    expect(ms).toBeLessThan(200);
  });
});
