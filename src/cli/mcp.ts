// Must stay the first import: it routes console output away from stdout before anything loads.
import "./stdout-guard.ts";
import { homedir } from "node:os";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig, type Config } from "../config/config.ts";
import { createMcpServer } from "../mcp/server.ts";
import type { AppServices } from "../services/types.ts";
import { assertRepoWorkingDirectory, buildRuntime, describeLinear, REPO_ROOT } from "./runtime.ts";

// stdout carries protocol messages only: everything here logs to stderr.
async function main(): Promise<void> {
  let config: Config;
  let services: AppServices;
  try {
    assertRepoWorkingDirectory(import.meta.path);
    config = loadConfig(process.env, homedir(), REPO_ROOT);
    ({ services } = await buildRuntime(config));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  serveStdio(() => createMcpServer(services, config), {
    onerror: (error) => {
      console.error(`multitasker MCP error: ${error.message}`);
    },
  });
  console.error(
    `multitasker MCP server started on stdio (data dir: ${config.dataDir}; ` +
      `Linear: ${describeLinear(services)})`,
  );
}

await main();
