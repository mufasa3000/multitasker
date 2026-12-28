// AC-1.5 end to end: deleting a project through the web app removes everything it held, on every
// surface — the web pages, MCP, the stored file copies and every database table.
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import { fakeLinearReader, linearIssue } from "./fake-linear.ts";
import { connectTestClient, type TestClient } from "./mcp-harness.ts";
import { createWebHarness } from "./web-harness.ts";

const fakeReader = fakeLinearReader({
  issues: { "ABC-123": linearIssue("ABC-123"), "ABC-456": linearIssue("ABC-456") },
}).reader;

const TABLES = ["todos", "notes", "files", "links", "slack_threads"] as const;

let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

describe("AC-1.5: deleting a project removes it everywhere", () => {
  test("the project and everything in it is gone from the web, MCP, the data directory and the database", async () => {
    const h = createWebHarness({ linear: fakeReader });
    const { services, db } = h;
    const doomed = services.projects.create({ name: "Doomed project" });
    const survivor = services.projects.create({ name: "Survivor project" });

    // The doomed project holds one of everything.
    const withIssue = services.todos.create(doomed.id, { title: "Open todo", details: "" });
    services.todos.toggle(services.todos.create(doomed.id, { title: "Done todo" }).id);
    services.notes.create(doomed.id, { kind: "note", title: "A note", body: "Some words" });
    services.notes.create(doomed.id, {
      kind: "transcript",
      title: "A transcript",
      body: "Alice: hi",
      meetingDate: "2026-01-14",
    });
    const file = await services.files.upload(doomed.id, {
      originalName: "spec.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("the spec"),
      description: "The spec",
    });
    services.links.create(doomed.id, {
      url: "https://example.com/doc",
      title: "Doc",
      description: "Why it matters",
    });
    await services.todos.attachIssue(
      withIssue.id,
      "https://linear.app/acme/issue/ABC-123/fix-login",
    );
    services.slackThreads.recordCheck([
      {
        channelId: "C1",
        threadTs: "1768467600.000100",
        latestTs: "1768467600.000100",
        channelName: "#doomed",
        permalink: "https://acme.slack.com/archives/C1/p1768467600000100",
        title: "Doomed thread",
        summary: "Needs a reply",
        projectId: doomed.id,
      },
    ]);
    // The survivor must be untouched by the delete.
    const survivorTodo = services.todos.create(survivor.id, { title: "Survivor todo" });
    await services.todos.attachIssue(survivorTodo.id, "https://linear.app/acme/issue/ABC-456");

    const countRows = (table: string, projectId: string): number =>
      db
        .query<{ n: number }, [string]>(`SELECT COUNT(*) AS n FROM ${table} WHERE project_id = ?`)
        .get(projectId)?.n ?? -1;
    const storedPath = join(h.config.dataDir, "files", file.storageKey);
    const attachedIssues = (): string[] =>
      db
        .query<{ identifier: string }, []>(
          "SELECT identifier FROM todo_linear_issues ORDER BY identifier",
        )
        .all()
        .map((row) => row.identifier);
    for (const table of TABLES) expect(countRows(table, doomed.id)).toBeGreaterThan(0);
    expect(attachedIssues()).toEqual(["ABC-123", "ABC-456"]);
    expect((await stat(storedPath)).isFile()).toBe(true);

    // The page offers the confirm flow, then the delete request goes through.
    const page = await (await h.get(`/projects/${doomed.id}`)).text();
    expect(page).toContain(`hx-post="/projects/${doomed.id}/delete"`);
    expect(page).toContain("hx-confirm=");
    const res = await h.htmxPost(`/projects/${doomed.id}/delete`);
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Redirect")).toBe("/");

    // Web: gone from the list and the page is a 404; the survivor remains.
    const list = await (await h.get("/")).text();
    expect(list).not.toContain("Doomed project");
    expect(list).toContain("Survivor project");
    expect((await h.get(`/projects/${doomed.id}`)).status).toBe(404);

    // MCP, over the same services: not listed, and the overview is a not-found error.
    client = await connectTestClient(services, h.config);
    const listed = await client.callTool("list_projects");
    expect(listed.isError).toBeFalsy();
    const listedText = JSON.stringify(listed.content);
    expect(listedText).not.toContain(doomed.id);
    expect(listedText).toContain(survivor.id);
    const overview = await client.callTool("get_project_overview", { project_id: doomed.id });
    expect(overview.isError).toBe(true);
    expect(JSON.stringify(overview.content)).toMatch(/no project with id/i);

    // Storage: the stored copy is deleted from the data directory.
    expect(
      await stat(storedPath).then(
        () => true,
        () => false,
      ),
    ).toBe(false);
    expect(await h.fileStore.exists(file.storageKey)).toBe(false);

    // Database: no rows remain for the project, and the survivor's rows are intact.
    for (const table of TABLES) expect(countRows(table, doomed.id)).toBe(0);
    expect(countRows("todos", survivor.id)).toBe(1);
    expect(attachedIssues()).toEqual(["ABC-456"]);
    expect(
      db
        .query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM projects WHERE id = ?")
        .get(doomed.id)?.n,
    ).toBe(0);
  });
});
