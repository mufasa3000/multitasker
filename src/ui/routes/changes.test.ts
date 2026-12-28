import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createWebHarness } from "../../../test/web-harness.ts";
import { openDatabase, withWriteTransaction } from "../../storage/db.ts";

const version = async (h: ReturnType<typeof createWebHarness>): Promise<unknown> => {
  const response = await h.get("/changes");
  expect(response.status).toBe(200);
  const body = (await response.json()) as { version: unknown };
  return body.version;
};

describe("GET /changes", () => {
  test("the version stays put for the web app's own writes and changes when another process writes", async () => {
    const h = createWebHarness();
    const before = await version(h);
    expect(typeof before).toBe("number");

    await h.post("/projects", { name: "Own write" });
    expect(await version(h)).toBe(before);

    const other = openDatabase(join(h.config.dataDir, "test.db"));
    withWriteTransaction(other, () => {
      other.run(
        "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES ('p9', 'Other', 'other', 't', 't')",
      );
    });
    expect(await version(h)).not.toBe(before);
  });
});
