// Story 5 across real processes: two writers on one data dir (AC-5.2), the web app and an MCP
// session seeing each other's writes (AC-5.1), and the MCP server launched the way Claude launches
// it, from an unrelated directory holding a decoy .env (AC-5.3, AC-3.4).
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { buildRuntime, type Runtime } from "../src/cli/runtime.ts";
import { memoryKeyStore } from "./fake-linear.ts";
import { loadConfig } from "../src/config/config.ts";
import { createApp } from "../src/ui/app.tsx";
import { makeTempDir } from "./helpers.ts";

const REPO = join(import.meta.dir, "..");
const MCP_ENTRY = join(REPO, "src/cli/mcp.ts");
const WORKER = join(import.meta.dir, "cross-process-worker.ts");
const PORT = 4310;
const OWN_HOST = `127.0.0.1:${String(PORT)}`;

/**
 * A launch-directory .env that must never be read. Besides pointing elsewhere it holds an
 * invalid setting, so a server that loaded it would exit at startup instead of answering.
 */
const DECOY_ENV = [
  "MULTITASKER_DATA_DIR=/decoy",
  "LINEAR_API_KEY=decoy",
  "MULTITASKER_MCP_TEXT_LIMIT_CHARS=decoy",
].join("\n");

const runtimes: Runtime[] = [];
const clients: Client[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const runtime of runtimes.splice(0)) runtime.db.close();
});

/** Services (and the web app) of this test process on `dataDir`. */
async function openLocal(dataDir: string) {
  const config = loadConfig({ MULTITASKER_DATA_DIR: dataDir, MULTITASKER_PORT: String(PORT) }, "/");
  const runtime = await buildRuntime(config, { keyStore: memoryKeyStore().store });
  runtimes.push(runtime);
  return { ...runtime, app: createApp(runtime.services, config) };
}

function dirWithEnv(contents: string): string {
  const dir = makeTempDir();
  writeFileSync(join(dir, ".env"), `${contents}\n`);
  return dir;
}

/** The launch form documented in README.md: `bun --cwd <repo> <repo>/src/cli/mcp.ts`. */
const documentedArgs = (cwdDir = REPO) => ["--cwd", cwdDir, MCP_ENTRY];

/** Connect a real MCP client over stdio, as Claude Code / Claude Desktop do. */
async function connectMcp(options: { cwd: string; args: string[]; env: Record<string, string> }) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: options.args,
    cwd: options.cwd,
    env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), ...options.env },
    stderr: "ignore",
  });
  const client = new Client(
    { name: "cross-process-test", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(transport);
  clients.push(client);
  return client;
}

const ToolTextSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })).min(1),
});

async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = ToolTextSchema.parse(await client.callTool({ name, arguments: args }));
  return JSON.parse(result.content[0]?.text ?? "") as unknown;
}

const ProjectListSchema = z.array(z.object({ id: z.string(), name: z.string() }));
const OverviewSchema = z.object({ todos: z.array(z.object({ title: z.string() })) });
const TodoSchema = z.object({ id: z.string(), title: z.string() });

/** Start the MCP entry point with stdin closed and return what it logged to stderr. */
async function startupLog(options: { cwd: string; args: string[]; env: Record<string, string> }) {
  const proc = Bun.spawn([process.execPath, ...options.args], {
    cwd: options.cwd,
    env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), ...options.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  await proc.stdin.end();
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  return { stderr, exitCode };
}

describe("two processes writing at once (AC-5.2)", () => {
  const WorkerResultSchema = z.object({ created: z.number(), failures: z.array(z.string()) });

  function spawnWorker(dataDir: string, projectId: string, label: string) {
    return Bun.spawn([process.execPath, WORKER, dataDir, projectId, label, "200"], {
      cwd: REPO,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  async function waitForReady(stdout: ReadableStream<Uint8Array>) {
    const reader = stdout.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("ready\n")) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`worker exited before it was ready: ${text}`);
      text += decoder.decode(value, { stream: true });
    }
    return { reader, decoder, text };
  }

  test("200 concurrent todo writes from each of two processes all succeed", async () => {
    const dataDir = makeTempDir();
    const local = await openLocal(dataDir);
    const project = local.services.projects.create({ name: "Shared" });

    const workers = [spawnWorker(dataDir, project.id, "A"), spawnWorker(dataDir, project.id, "B")];
    const pending = await Promise.all(workers.map((w) => waitForReady(w.stdout)));
    // Closing stdin is the start signal: both begin writing at the same moment.
    for (const worker of workers) await worker.stdin.end();

    const results = await Promise.all(
      workers.map(async (worker, index) => {
        const ready = pending[index];
        if (ready === undefined) throw new Error("missing worker stream");
        let out = ready.text;
        for (;;) {
          const { done, value } = await ready.reader.read();
          if (done) break;
          out += ready.decoder.decode(value, { stream: true });
        }
        const [stderr, exitCode] = await Promise.all([
          new Response(worker.stderr).text(),
          worker.exited,
        ]);
        expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
        const lastLine = out.trim().split("\n").at(-1) ?? "";
        return WorkerResultSchema.parse(JSON.parse(lastLine));
      }),
    );

    expect(results).toEqual([
      { created: 200, failures: [] },
      { created: 200, failures: [] },
    ]);
    const titles = new Set(local.services.todos.list(project.id).map((t) => t.title));
    expect(titles.size).toBe(400);
    for (const label of ["A", "B"]) {
      for (let n = 1; n <= 200; n++) expect(titles.has(`${label} ${String(n)}`)).toBe(true);
    }
  }, 30_000);
});

describe("web app and MCP session share data (AC-5.1)", () => {
  test("a todo added in the web app shows in Claude's next overview, and vice versa", async () => {
    const dataDir = makeTempDir();
    const web = await openLocal(dataDir);
    const project = web.services.projects.create({ name: "Website relaunch" });
    const mcp = await connectMcp({
      cwd: makeTempDir(),
      args: documentedArgs(),
      env: { MULTITASKER_DATA_DIR: dataDir },
    });

    const added = await web.app.request(`/projects/${project.id}/todos`, {
      method: "POST",
      headers: { Host: OWN_HOST, Origin: `http://${OWN_HOST}` },
      body: new URLSearchParams({ title: "Added in the web app" }),
      redirect: "manual",
    });
    expect(added.status).toBe(303);
    const overview = OverviewSchema.parse(
      await callJson(mcp, "get_project_overview", { project_id: project.id }),
    );
    expect(overview.todos.map((t) => t.title)).toContain("Added in the web app");

    const fromClaude = TodoSchema.parse(
      await callJson(mcp, "add_todo", { project_id: project.id, title: "Added by Claude" }),
    );
    const page = await web.app.request(`/projects/${project.id}`, { headers: { Host: OWN_HOST } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Added by Claude");
    expect(html).toContain(fromClaude.id);
  }, 20_000);
});

describe("MCP server launched as Claude launches it (AC-5.3, AC-3.4)", () => {
  test("from another directory with a decoy .env, it uses the explicitly configured data dir", async () => {
    const dataDir = makeTempDir();
    const web = await openLocal(dataDir);
    web.services.projects.create({ name: "Website relaunch" });
    web.services.projects.create({ name: "Billing" });

    const mcp = await connectMcp({
      cwd: dirWithEnv(DECOY_ENV),
      args: documentedArgs(),
      env: { MULTITASKER_DATA_DIR: dataDir },
    });

    const projects = ProjectListSchema.parse(await callJson(mcp, "list_projects"));
    const idAndName = ({ id, name }: { id: string; name: string }) => ({ id, name });
    expect(projects.map(idAndName)).toEqual(web.services.projects.list().map(idAndName));
    expect(projects.map((p) => p.name)).toEqual(["Unassigned", "Billing", "Website relaunch"]);
  }, 20_000);

  test("with the repository as --cwd, explicit env configures it and startup succeeds", async () => {
    const dataDir = makeTempDir();

    const { stderr, exitCode } = await startupLog({
      cwd: dirWithEnv(DECOY_ENV),
      args: documentedArgs(),
      env: { MULTITASKER_DATA_DIR: dataDir, LINEAR_API_KEY: "lin_api_explicit" },
    });

    expect(exitCode).toBe(0);
    expect(stderr).toContain(`data dir: ${dataDir}; Linear: configured`);
  }, 20_000);

  const REFUSAL = `Multitasker must be started with the repository as working directory: bun --cwd ${REPO} ${MCP_ENTRY}`;

  test("without --cwd it refuses to start instead of reading the launch directory's .env (FR-8)", async () => {
    const { stderr, exitCode } = await startupLog({
      cwd: dirWithEnv("LINEAR_API_KEY=decoy"),
      args: [MCP_ENTRY],
      env: { MULTITASKER_DATA_DIR: makeTempDir() },
    });

    expect(exitCode).toBe(1);
    expect(stderr).toContain(REFUSAL);
    expect(stderr).not.toContain("Linear: configured");
  }, 20_000);

  test("with --cwd pointing at another directory it refuses too (FR-8)", async () => {
    const { stderr, exitCode } = await startupLog({
      cwd: REPO,
      args: documentedArgs(dirWithEnv("LINEAR_API_KEY=decoy")),
      env: { MULTITASKER_DATA_DIR: makeTempDir() },
    });

    expect(exitCode).toBe(1);
    expect(stderr).toContain(REFUSAL);
  }, 20_000);
});
