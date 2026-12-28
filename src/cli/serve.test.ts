import { afterEach, expect, test } from "bun:test";
import { makeTempDir } from "../../test/helpers.ts";

const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const SERVE_PATH = new URL("./serve.ts", import.meta.url).pathname;

interface Run {
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
}
const running: Run[] = [];
afterEach(() => {
  for (const { proc } of running.splice(0)) proc.kill();
});

function spawnServe(env: Record<string, string>, args: string[] = ["--cwd", REPO_ROOT]): Run {
  const proc = Bun.spawn([process.execPath, ...args, SERVE_PATH], {
    cwd: makeTempDir(),
    env: { PATH: process.env.PATH ?? "", HOME: makeTempDir(), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const run = { proc };
  running.push(run);
  return run;
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined) throw new Error("no port assigned");
  return port;
}

test("exits 1 with the configuration error on stderr when config is invalid", async () => {
  const { proc } = spawnServe({
    MULTITASKER_DATA_DIR: makeTempDir(),
    MULTITASKER_PORT: "not-a-port",
  });
  const [code, stderr] = await Promise.all([proc.exited, proc.stderr.text()]);
  expect(code).toBe(1);
  expect(stderr).toContain("Invalid configuration: MULTITASKER_PORT");
});

test("refuses to start when the working directory is not the repository (FR-8)", async () => {
  const { proc } = spawnServe({ MULTITASKER_DATA_DIR: makeTempDir() }, []);
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    proc.stdout.text(),
    proc.stderr.text(),
  ]);
  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain(
    `Multitasker must be started with the repository as working directory: bun --cwd ${REPO_ROOT.replace(/\/$/, "")} ${SERVE_PATH}`,
  );
});

test("refuses a data directory inside the repository (FR-8)", async () => {
  const { proc } = spawnServe({ MULTITASKER_DATA_DIR: `${REPO_ROOT}data` });
  const [code, stderr] = await Promise.all([proc.exited, proc.stderr.text()]);
  expect(code).toBe(1);
  expect(stderr).toContain("MULTITASKER_DATA_DIR must be outside the repository");
});

test("exits 1 naming the port when it is already in use", async () => {
  const blocker = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  try {
    const port = String(blocker.port);
    const { proc } = spawnServe({ MULTITASKER_DATA_DIR: makeTempDir(), MULTITASKER_PORT: port });
    const [code, stderr] = await Promise.all([proc.exited, proc.stderr.text()]);
    expect(code).toBe(1);
    expect(stderr).toContain(`port ${port} is already in use`);
  } finally {
    await blocker.stop(true);
  }
});

async function firstLine(proc: Run["proc"]): Promise<string> {
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (!out.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    out += decoder.decode(chunk.value);
  }
  reader.releaseLock();
  return out;
}

test("starts, prints its URL on stdout and serves htmx on loopback", async () => {
  const port = await freePort();
  const dataDir = makeTempDir();
  const { proc } = spawnServe({ MULTITASKER_DATA_DIR: dataDir, MULTITASKER_PORT: String(port) });

  const out = await firstLine(proc);
  expect(out).toContain(`http://127.0.0.1:${String(port)}`);
  expect(out).toContain("Linear: not configured");

  const res = await fetch(`http://127.0.0.1:${String(port)}/static/htmx.min.js`);
  expect(res.status).toBe(200);
  expect(await Bun.file(`${dataDir}/multitasker.db`).exists()).toBe(true);
});

test("wires Linear when a key is configured and never prints the key", async () => {
  const port = await freePort();
  const { proc } = spawnServe({
    MULTITASKER_DATA_DIR: makeTempDir(),
    MULTITASKER_PORT: String(port),
    LINEAR_API_KEY: "lin_api_secret_value",
  });

  const out = await firstLine(proc);
  expect(out).toContain("Linear: configured");
  expect(out).not.toContain("lin_api_secret_value");
});
