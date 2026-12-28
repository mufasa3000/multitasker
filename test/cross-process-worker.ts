/**
 * Spawned by test/cross-process.test.ts (AC-5.2): a separate process that creates todos through
 * the real services against a shared data directory.
 *
 * Usage: bun test/cross-process-worker.ts <dataDir> <projectId> <label> <count>
 *
 * Prints "ready" once its database is open, waits for stdin to close (the start signal, so that
 * several workers write at the same time), creates <count> todos titled "<label> <n>", then
 * prints one JSON line: { created, failures: string[] }.
 */
import { buildRuntime } from "../src/cli/runtime.ts";
import { memoryKeyStore } from "./fake-linear.ts";
import { loadConfig } from "../src/config/config.ts";

const [dataDir, projectId, label, countArg] = process.argv.slice(2);
if (dataDir === undefined || projectId === undefined || label === undefined) {
  throw new Error("usage: cross-process-worker.ts <dataDir> <projectId> <label> <count>");
}
const count = Number(countArg);

const { db, services } = await buildRuntime(
  loadConfig({ MULTITASKER_DATA_DIR: dataDir }, dataDir),
  {
    keyStore: memoryKeyStore().store,
  },
);
console.log("ready");
await Bun.stdin.text();

let created = 0;
const failures: string[] = [];
for (let n = 1; n <= count; n++) {
  try {
    services.todos.create(projectId, { title: `${label} ${String(n)}` });
    created++;
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
}
db.close();
console.log(JSON.stringify({ created, failures }));
