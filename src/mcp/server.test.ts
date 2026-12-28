import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../config/config.ts";
import type { AppServices } from "../services/types.ts";
import { connectTestClient, type TestClient } from "../../test/mcp-harness.ts";
import { SERVER_INSTRUCTIONS } from "./server.ts";

/** Every method throws: these tests only list tools or call unknown ones. */
function unusedServices(): AppServices {
  const unused = new Proxy(
    {},
    {
      get(_target, prop) {
        return () => {
          throw new Error(`unexpected service call: ${String(prop)}`);
        };
      },
    },
  );
  return {
    projects: unused,
    todos: unused,
    notes: unused,
    files: unused,
    links: unused,
    linearSync: unused,
    overview: unused,
  } as unknown as AppServices;
}

/**
 * Every tool the server may expose (AC-4.5); later units add theirs here. Feature 003 adds none:
 * attaching, detaching and importing Linear issues is web-only, and nothing writes to Linear.
 */
const ALLOWED_TOOLS = [
  "add_note",
  "add_todo",
  "get_file_content",
  "get_note",
  "get_project_overview",
  "get_snapshot",
  "list_projects",
  "list_slack_threads",
  "list_snapshots",
  "list_todos",
  "save_slack_threads",
  "save_snapshot",
  "update_note",
  "update_slack_thread",
  "update_todo",
];

const config = loadConfig({}, "/tmp/multitasker-test-home");
const open: TestClient[] = [];

async function connect(): Promise<TestClient> {
  const client = await connectTestClient(unusedServices(), config);
  open.push(client);
  return client;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

describe("MCP server shell", () => {
  test("lists exactly the allowed tools: no deletes, no project/file/link edits, no Linear attach/import (AC-4.5, 003)", async () => {
    const client = await connect();
    const names = (await client.listTools()).map((t) => t.name).sort();
    expect(names).toEqual(ALLOWED_TOOLS);
  });

  test("sends instructions on when and how to use it, naming only tools it has", async () => {
    const client = await connect();
    expect(client.instructions()).toBe(SERVER_INSTRUCTIONS);
    const named = SERVER_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
    expect(named.length).toBeGreaterThan(0);
    for (const tool of named) expect(ALLOWED_TOOLS).toContain(tool);
  });

  test("calling an unknown tool is rejected with the SDK's protocol error", async () => {
    const client = await connect();
    const error = await client.callTool("does_not_exist", {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/not found/);
  });

  test("the server keeps answering after an unknown tool call", async () => {
    const client = await connect();
    await client.callTool("does_not_exist", {}).catch(() => undefined);
    expect(await client.listTools()).toHaveLength(ALLOWED_TOOLS.length);
  });
});
