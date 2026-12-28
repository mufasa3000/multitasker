import { homedir } from "node:os";
import { loadConfig } from "../config/config.ts";
import { systemClock } from "../domain/clock.ts";
import { startServer } from "../ui/server.ts";
import { assertRepoWorkingDirectory, buildRuntime, describeLinear, REPO_ROOT } from "./runtime.ts";

async function main(): Promise<void> {
  assertRepoWorkingDirectory(import.meta.path);
  // Imported only now: Bun resolves the UI's JSX runtime from the working directory, which in
  // any other directory would fail with an unhelpful module error before the check above runs.
  const { createApp } = await import("../ui/app.tsx");
  const config = loadConfig(process.env, homedir(), REPO_ROOT);
  const { services } = await buildRuntime(config);
  const server = startServer(config, createApp(services, config, systemClock));
  console.log(
    `Multitasker is running at http://${server.hostname ?? "127.0.0.1"}:${String(server.port)}` +
      ` (Linear: ${describeLinear(services)})`,
  );
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
