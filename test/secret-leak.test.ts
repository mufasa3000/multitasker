// NFR Security: the Linear API key is never displayed or returned. A unique sentinel key is
// configured and every surface that could echo it is exercised: the web app (pages, fragments
// and error responses), every MCP tool and its descriptions, and both entry points' startup output.
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { buildRuntime, type Runtime } from "../src/cli/runtime.ts";
import { loadConfig, type Config } from "../src/config/config.ts";
import {
  LinearFetchError,
  type LinearReader,
  type LinearWriter,
} from "../src/sources/linear/types.ts";
import { createApp } from "../src/ui/app.tsx";
import { linearIssue, memoryKeyStore } from "./fake-linear.ts";
import { makeTempDir } from "./helpers.ts";
import { connectTestClient, type TestClient } from "./mcp-harness.ts";

const SENTINEL = "lin_api_SENTINEL_7f3a";
const REPO = join(import.meta.dir, "..");
const HOST = "127.0.0.1:4310";

const SNAPSHOT = linearIssue("ABC-1", { title: "Ship it" });

/**
 * A reader that behaves like the real one for the cases that matter: it succeeds, fails with a
 * classified error, and fails with an unclassified error whose message embeds the key (as an HTTP
 * client echoing its request headers would).
 */
function fakeReader(apiKey: string): LinearReader {
  return {
    getIssue: (identifier) => {
      if (identifier === "ABC-1") return Promise.resolve(SNAPSHOT);
      if (identifier === "ABC-2") {
        return Promise.reject(new LinearFetchError("unauthorized", "Linear rejected the key"));
      }
      return Promise.reject(new Error(`request failed, Authorization: ${apiKey}`));
    },
    listMyOpenIssues: () => Promise.reject(new Error(`request failed, Authorization: ${apiKey}`)),
    listMyTeams: () => Promise.reject(new Error(`request failed, Authorization: ${apiKey}`)),
  };
}

/** A writer whose failure embeds the key, as an HTTP client echoing its headers would. */
function fakeWriter(apiKey: string): LinearWriter {
  return {
    createMyIssue: () => Promise.reject(new Error(`request failed, Authorization: ${apiKey}`)),
  };
}

const runtimes: Runtime[] = [];
const clients: TestClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const runtime of runtimes.splice(0)) runtime.db.close();
});

async function setup() {
  const config: Config = loadConfig(
    { MULTITASKER_DATA_DIR: makeTempDir(), LINEAR_API_KEY: SENTINEL },
    "/home/test",
    REPO,
  );
  expect(config.linearApiKey).toBe(SENTINEL);
  const runtime = await buildRuntime(config, {
    makeReader: fakeReader,
    makeWriter: fakeWriter,
    keyStore: memoryKeyStore().store,
  });
  // A team for new issues, so creating one reaches the writer.
  runtime.db.run("INSERT INTO app_state (key, value) VALUES ('linear_create_team', ?)", [
    JSON.stringify({ id: "team-1", key: "CON", name: "Consumer" }),
  ]);
  runtimes.push(runtime);
  return { config, runtime, app: createApp(runtime.services, config) };
}

async function seed(runtime: Runtime) {
  const project = runtime.services.projects.create({ name: "Alpha", description: "d" });
  const note = runtime.services.notes.create(project.id, {
    kind: "note",
    title: "Plan",
    body: "Some body",
  });
  const todo = runtime.services.todos.create(project.id, { title: "Do it" });
  // ABC-1 loads, ABC-2 fails with a classified error, ABC-3 with an error embedding the key.
  for (const key of ["ABC-1", "ABC-2", "ABC-3"]) {
    const withIssue = runtime.services.todos.create(project.id, { title: `Issue ${key}` });
    await runtime.services.todos.attachIssue(withIssue.id, `https://linear.app/acme/issue/${key}`);
  }
  // The import fails with an error whose message embeds the key.
  await runtime.services.linearSync.sync({ force: true });
  const file = await runtime.services.files.upload(project.id, {
    originalName: "a.txt",
    mediaType: "text/plain",
    bytes: new TextEncoder().encode("file text"),
    description: "a file",
  });
  return { project, note, todo, file };
}

/** Seeded todos whose issue is ABC-3: its fetch fails with an error embedding the key. */
const leakyIssueTodo = (runtime: Runtime) =>
  runtime.services.todos.listAcross().find((todo) => todo.linearIssue?.identifier === "ABC-3");

/** Everything a client could see of a web response: status, headers and body. */
async function visible(response: Response): Promise<string> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
  return `${String(response.status)}\n${headers}\n${await response.text()}`;
}

describe("web app never shows the Linear API key", () => {
  test("pages, fragments and error responses", async () => {
    const { app, runtime } = await setup();
    const { project, note, todo } = await seed(runtime);
    expect(leakyIssueTodo(runtime)?.linearIssue?.state).toBe("couldnt_load");
    const send = (method: "GET" | "POST", path: string, htmx: boolean, form?: object) => {
      const headers: Record<string, string> = { Host: HOST };
      if (method === "POST") headers.Origin = `http://${HOST}`;
      if (htmx) headers["HX-Request"] = "true";
      return Promise.resolve(
        app.request(path, {
          method,
          headers,
          redirect: "manual",
          body: form === undefined ? undefined : new URLSearchParams(Object.entries(form)),
        }),
      );
    };

    const responses = [
      await send("GET", "/", false),
      await send("GET", `/?project=${project.id}`, false),
      await send("GET", "/static/app.js", false),
      await send("GET", `/projects/${project.id}`, false),
      await send("GET", "/projects/inbox", false),
      await send("GET", `/notes/${note.id}`, false),
      // 404s, full page and fragment
      await send("GET", "/projects/missing", false),
      await send("GET", "/notes/missing", true),
      await send("GET", "/no-such-page", false),
      // 422s, full page and fragment
      await send("POST", "/projects", false, { name: "" }),
      await send("POST", "/projects", true, { name: "" }),
      await send("POST", "/todos", true, { project_id: "", title: "x", view: "dashboard" }),
      // Linear sync: in the background (nothing due: 204) and forced, from every kind of page
      await send("POST", "/linear/sync", true, { view: "dashboard", projects: "" }),
      await send("POST", "/linear/sync", true, { force: "1", view: "dashboard", projects: "" }),
      await send("POST", "/linear/sync", true, { project_id: project.id }),
      await send("POST", "/linear/sync", true, { force: "1", project_id: project.id }),
      await send("POST", "/linear/sync", true, { force: "1", project_id: "inbox" }),
      await send("POST", "/linear/sync", false, { force: "1", view: "dashboard", projects: "" }),
      // Attaching from the todo edit form: rejected URL (422) and an issue already attached (409)
      await send("POST", `/todos/${todo.id}`, true, {
        title: "Do it",
        linear_url: "https://linear.app/acme/project/roadmap-abc123",
      }),
      await send("POST", `/todos/${todo.id}`, true, {
        title: "Do it",
        linear_url: "https://linear.app/acme/issue/ABC-3",
      }),
      // Settings: the key (from the environment) and the team list, which fails embedding the key
      await send("GET", "/settings", false),
      await send("POST", "/settings/linear-team", false, { team_id: "team-1" }),
      await send("POST", "/settings/linear-key", false, { api_key: "lin_api_other" }),
      // Creating an issue, which fails embedding the key (502)
      await send("POST", `/todos/${todo.id}/create-linear-issue`, true, { title: "Do it" }),
    ];
    const statuses = new Set(responses.map((r) => r.status));
    for (const status of [200, 204, 303, 404, 409, 422, 502]) {
      expect(statuses.has(status)).toBe(true);
    }
    const seen = await Promise.all(responses.map(visible));
    for (const text of seen) expect(text).not.toContain(SENTINEL);
    // The failures that embedded the key were shown, as the generic reason.
    expect(seen.some((text) => text.includes("Couldn&#39;t fetch — Linear request failed"))).toBe(
      true,
    );
    expect(seen.some((text) => text.includes("couldn&#39;t load — Linear request failed"))).toBe(
      true,
    );
    expect(
      seen.some((text) =>
        text.includes("Couldn&#39;t create the Linear issue — Linear request failed"),
      ),
    ).toBe(true);
  });

  test("cached issues and the import status hold the Linear values, never the key", async () => {
    const { runtime } = await setup();
    const { project } = await seed(runtime);
    const todos = JSON.stringify(runtime.services.todos.list(project.id));
    for (const shown of ["ABC-1", "Ship it", "Linear rejected the key", "Linear request failed"]) {
      expect(todos).toContain(shown);
    }
    expect(todos).not.toContain(SENTINEL);
    const status = runtime.services.linearSync.status();
    expect(status.importError).toBe("Linear request failed");
    expect(JSON.stringify(status)).not.toContain(SENTINEL);
  });
});

describe("MCP tools never return the Linear API key", () => {
  test("tool descriptions, schemas and the results of every tool", async () => {
    const { config, runtime } = await setup();
    const { project, note, todo, file } = await seed(runtime);
    const snapshot = runtime.services.snapshots.create({
      title: "S",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-02",
      body: "B",
    });
    const client = await connectTestClient(runtime.services, config);
    clients.push(client);

    const tools = await client.listTools();
    expect(JSON.stringify(tools)).not.toContain(SENTINEL);

    // Valid and failing calls for every tool; a new tool must be added here.
    const calls: Record<string, Record<string, unknown>[]> = {
      list_projects: [{}],
      list_todos: [{}, { include_done: true }, { project_ids: ["missing"] }],
      get_project_overview: [{ project_id: project.id }, { project_id: "missing" }],
      add_todo: [
        { project_id: project.id, title: "New" },
        { project_id: "missing", title: "x" },
      ],
      update_todo: [
        { todo_id: todo.id, done: true },
        { todo_id: "missing", done: true },
      ],
      add_note: [
        { project_id: project.id, kind: "note", title: "N", body: "B" },
        { project_id: project.id, kind: "note", title: "", body: "B" },
      ],
      get_note: [{ note_id: note.id }, { note_id: "missing" }],
      update_note: [
        { note_id: note.id, body: "Changed" },
        { note_id: "missing", body: "x" },
      ],
      get_file_content: [{ file_id: file.id }, { file_id: "missing" }],
      save_snapshot: [
        { title: "S", period_start: "2026-01-01", period_end: "2026-01-02", body: "B" },
        { title: "S", period_start: "2026-01-03", period_end: "2026-01-02", body: "B" },
      ],
      list_snapshots: [{}, { cursor: "bad" }],
      get_snapshot: [{ snapshot_id: snapshot.id }, { snapshot_id: "missing" }],
      save_slack_threads: [
        {
          threads: [
            {
              channel_id: "C1",
              thread_ts: "1767225600.000100",
              latest_ts: "1767225600.000100",
              channel_name: "#alpha",
              permalink: "https://acme.slack.com/archives/C1/p1767225600000100",
              title: "T",
              summary: "S",
            },
          ],
        },
        { threads: [{ channel_id: "C1", thread_ts: "bad" }] },
      ],
      list_slack_threads: [{}, { cursor: "bad" }],
      update_slack_thread: [
        { slack_thread_id: "missing", done: true },
        { slack_thread_id: "missing", project_id: project.id },
      ],
    };
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(calls).sort());

    for (const [name, argsList] of Object.entries(calls)) {
      for (const args of argsList) {
        const result = await client.callTool(name, args);
        expect(JSON.stringify(result)).not.toContain(SENTINEL);
      }
    }
    const overview = JSON.stringify(
      await client.callTool("get_project_overview", { project_id: project.id }),
    );
    expect(overview).toContain("Issue ABC-1");
  });
});

describe("entry points never print the Linear API key at startup", () => {
  async function run(entry: string, env: Record<string, string>, cwd = REPO) {
    const proc = Bun.spawn([process.execPath, entry], {
      cwd,
      env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), LINEAR_API_KEY: SENTINEL, ...env },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    await proc.stdin.end();
    return proc;
  }

  async function freePort(): Promise<number> {
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
    const port = probe.port;
    await probe.stop(true);
    if (port === undefined) throw new Error("no port assigned");
    return port;
  }

  const MCP = join(REPO, "src/cli/mcp.ts");
  const SERVE = join(REPO, "src/cli/serve.ts");

  test("mcp.ts, on a normal start and on configuration errors", async () => {
    const dataDir = makeTempDir();
    const cases: Record<string, string>[] = [
      { MULTITASKER_DATA_DIR: dataDir },
      { MULTITASKER_DATA_DIR: dataDir, MULTITASKER_PORT: "not-a-port" },
      { MULTITASKER_DATA_DIR: "relative/dir" },
      { MULTITASKER_DATA_DIR: join(REPO, "data") },
    ];
    for (const env of cases) {
      const proc = await run(MCP, env);
      const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
      await proc.exited;
      expect(stdout).not.toContain(SENTINEL);
      expect(stderr).not.toContain(SENTINEL);
    }
    const refused = await run(MCP, { MULTITASKER_DATA_DIR: dataDir }, makeTempDir());
    const [out, err] = await Promise.all([refused.stdout.text(), refused.stderr.text()]);
    expect(out + err).not.toContain(SENTINEL);
  }, 30_000);

  test("serve.ts, on a normal start and on errors", async () => {
    const port = await freePort();
    const proc = await run(SERVE, {
      MULTITASKER_DATA_DIR: makeTempDir(),
      MULTITASKER_PORT: String(port),
    });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let out = "";
    while (!out.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      out += decoder.decode(chunk.value);
    }
    const page = await fetch(`http://127.0.0.1:${String(port)}/`);
    const served = `${[...page.headers].join("\n")}\n${await page.text()}`;
    proc.kill();
    await proc.exited;
    expect(out).toContain("Linear: configured");
    expect(out).not.toContain(SENTINEL);
    expect(served).not.toContain(SENTINEL);

    const failingEnvs: Record<string, string>[] = [
      { MULTITASKER_DATA_DIR: makeTempDir(), MULTITASKER_PORT: "not-a-port" },
      { MULTITASKER_DATA_DIR: "relative/dir" },
    ];
    for (const env of failingEnvs) {
      const failing = await run(SERVE, env);
      const [stdout, stderr] = await Promise.all([failing.stdout.text(), failing.stderr.text()]);
      expect(stdout + stderr).not.toContain(SENTINEL);
    }
    const refused = await run(SERVE, { MULTITASKER_DATA_DIR: makeTempDir() }, makeTempDir());
    const [stdout, stderr] = await Promise.all([refused.stdout.text(), refused.stderr.text()]);
    expect(stdout + stderr).not.toContain(SENTINEL);
    expect(stderr).toContain("Multitasker must be started");
  }, 30_000);
});
