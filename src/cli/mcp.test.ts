import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { linearDeps } from "../../test/fake-linear.ts";
import { fixedClock, makeTempDir, sequentialIds } from "../../test/helpers.ts";
import { ensureDataDir, loadConfig } from "../config/config.ts";
import { createServices } from "../services/app-services.ts";
import { openDatabase } from "../storage/db.ts";
import { createFileStore } from "../storage/file-store.ts";

const entry = join(import.meta.dir, "mcp.ts");
const REPO = join(import.meta.dir, "../..");
const FIXTURES = join(import.meta.dir, "../../test/fixtures");

/** A data dir with one project holding a malformed PDF and a PDF with a text layer. */
async function seedPdfs(dataDir: string) {
  const config = loadConfig({ MULTITASKER_DATA_DIR: dataDir }, dataDir);
  ensureDataDir(config);
  const db = openDatabase(config.dbPath);
  const services = createServices({
    db,
    files: createFileStore(config.filesDir, sequentialIds("k")),
    ids: sequentialIds("seed"),
    clock: fixedClock("2026-03-01T10:00:00.000Z"),
    config,
    linear: linearDeps(null).deps,
  });
  const project = services.projects.create({ name: "Alpha" });
  const upload = (originalName: string, bytes: Uint8Array) =>
    services.files.upload(project.id, {
      originalName,
      mediaType: "application/pdf",
      bytes,
      description: originalName,
    });
  // A broken cross-reference table makes pdf.js log "Indexing all PDF objects" while parsing.
  const broken = await upload("broken.pdf", new TextEncoder().encode("%PDF-1.4\nnot really"));
  const text = await upload("text.pdf", new Uint8Array(readFileSync(join(FIXTURES, "text.pdf"))));
  db.close();
  return { broken, text };
}

const JsonRpcMessageSchema = z.object({ jsonrpc: z.literal("2.0") }).loose();
const ToolResponseSchema = z.object({
  id: z.number(),
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  }),
});

/**
 * Talk raw JSON-RPC to the stdio server so every byte it writes to stdout can be checked.
 * Resolves once a response for each request ID has arrived, then closes stdin.
 */
async function exchange(env: Record<string, string>, requests: { id: number; body: object }[]) {
  const proc = Bun.spawn([process.execPath, entry], {
    cwd: REPO,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), ...env },
  });
  const send = (message: object): void => {
    void proc.stdin.write(`${JSON.stringify(message)}\n`);
    void proc.stdin.flush();
  };
  const pending = new Set(requests.map((r) => r.id));
  let stdout = "";
  const decoder = new TextDecoder();
  const reader = proc.stdout.getReader();

  send({
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "stdout-check", version: "1.0.0" },
    },
  });
  pending.add(0);
  let initialized = false;
  while (pending.size > 0) {
    const { done, value } = await reader.read();
    if (done) break;
    stdout += decoder.decode(value, { stream: true });
    for (const line of stdout.split("\n").slice(0, -1)) {
      const parsed = z.object({ id: z.number() }).safeParse(JSON.parse(line));
      if (parsed.success) pending.delete(parsed.data.id);
    }
    if (!initialized && !pending.has(0)) {
      initialized = true;
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      for (const { id, body } of requests) send({ jsonrpc: "2.0", id, ...body });
    }
  }
  await proc.stdin.end();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    stdout += decoder.decode(value, { stream: true });
  }
  const [stderr] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, unanswered: [...pending] };
}

async function runWithClosedStdin(env: Record<string, string>, cwd: string = REPO) {
  const proc = Bun.spawn([process.execPath, entry], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), ...env },
  });
  await proc.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

describe("cli/mcp.ts", () => {
  test("writes nothing to stdout before protocol input and logs startup to stderr", async () => {
    const dataDir = makeTempDir();
    const { stdout, stderr } = await runWithClosedStdin({ MULTITASKER_DATA_DIR: dataDir });
    expect(stdout).toBe("");
    expect(stderr).toContain("multitasker MCP server");
  });

  test("reports on stderr whether Linear is configured, never the key itself", async () => {
    const withKey = await runWithClosedStdin({
      MULTITASKER_DATA_DIR: makeTempDir(),
      LINEAR_API_KEY: "lin_api_secret_value",
    });
    expect(withKey.stderr).toContain("Linear: configured");
    expect(withKey.stderr).not.toContain("lin_api_secret_value");

    const withoutKey = await runWithClosedStdin({ MULTITASKER_DATA_DIR: makeTempDir() });
    expect(withoutKey.stderr).toContain("Linear: not configured");
  });

  test("refuses to start outside the repository, with a stderr message and empty stdout (FR-8)", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, ".env"), "LINEAR_API_KEY=decoy\n");
    const { stdout, stderr, exitCode } = await runWithClosedStdin(
      { MULTITASKER_DATA_DIR: makeTempDir() },
      dir,
    );
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(
      `Multitasker must be started with the repository as working directory: bun --cwd ${REPO} ${entry}`,
    );
    expect(stderr).not.toContain("MCP server started");
  });

  test("refuses a data directory inside the repository, with empty stdout (FR-8)", async () => {
    const { stdout, stderr, exitCode } = await runWithClosedStdin({
      MULTITASKER_DATA_DIR: join(REPO, "data"),
    });
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("MULTITASKER_DATA_DIR must be outside the repository");
  });

  test("invalid configuration exits 1 with a stderr message and empty stdout", async () => {
    const { stdout, stderr, exitCode } = await runWithClosedStdin({
      MULTITASKER_DATA_DIR: makeTempDir(),
      MULTITASKER_PORT: "not-a-port",
    });
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Invalid configuration");
  });

  test("speaks MCP over stdio: handshake succeeds and list_projects answers", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: REPO,
      env: { PATH: process.env.PATH ?? "", MULTITASKER_DATA_DIR: makeTempDir() },
      stderr: "ignore",
    });
    const client = new Client(
      { name: "test", version: "1.0.0" },
      { versionNegotiation: { mode: "auto" } },
    );
    try {
      await client.connect(transport);
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("list_projects");
      const result = await client.callTool({ name: "list_projects", arguments: {} });
      expect(result.isError).toBeFalsy();
      // Only the built-in Unassigned inbox exists in a new data directory.
      expect(result.content).toEqual([
        { type: "text", text: expect.stringContaining('"name": "Unassigned"') as string },
      ]);
    } finally {
      await client.close();
    }
  });

  test("the stdout guard sends console.log, info and debug to stderr", async () => {
    const guard = join(import.meta.dir, "stdout-guard.ts");
    const script = `await import(${JSON.stringify(guard)}); console.log("L"); console.info("I"); console.debug("D");`;
    const proc = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain("L\n");
    expect(stderr).toContain("I\n");
    expect(stderr).toContain("D\n");
  });

  test("the stdout guard is the first import of the entry point, before any module that may log", () => {
    const source = readFileSync(entry, "utf8");
    const firstImport = source.split("\n").find((line) => line.startsWith("import "));
    expect(firstImport).toBe('import "./stdout-guard.ts";');
  });

  test("PDF parsing never writes to stdout: every stdout line is a JSON-RPC message", async () => {
    const dataDir = makeTempDir();
    const { broken, text } = await seedPdfs(dataDir);
    const call = (fileId: string) => ({
      method: "tools/call",
      params: { name: "get_file_content", arguments: { file_id: fileId } },
    });

    const { stdout, unanswered } = await exchange({ MULTITASKER_DATA_DIR: dataDir }, [
      { id: 1, body: call(broken.id) },
      { id: 2, body: call(text.id) },
      { id: 3, body: { method: "tools/list" } },
    ]);

    expect(unanswered).toEqual([]);
    const lines = stdout.split("\n").filter((line) => line !== "");
    const messages = lines.map((line) => JsonRpcMessageSchema.parse(JSON.parse(line)));
    expect(messages).toHaveLength(lines.length);
    expect(stdout.endsWith("\n")).toBe(true);

    const responses = new Map(
      messages.flatMap((m) => {
        const parsed = ToolResponseSchema.safeParse(m);
        return parsed.success ? [[parsed.data.id, parsed.data.result] as const] : [];
      }),
    );
    const brokenResult = responses.get(1);
    expect(brokenResult?.isError).toBeFalsy();
    expect(JSON.parse(brokenResult?.content[0]?.text ?? "")).toMatchObject({
      id: broken.id,
      contentAvailable: false,
      reason: "PDF could not be read",
    });
    expect(responses.get(2)?.content[1]?.text).toContain("Synthetic fixture text");
  });
});
