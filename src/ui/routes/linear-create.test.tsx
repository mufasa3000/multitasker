import { describe, expect, test } from "bun:test";
import {
  TEAM,
  fakeLinearReader,
  fakeLinearWriter,
  linearIssue,
} from "../../../test/fake-linear.ts";
import { createWebHarness } from "../../../test/web-harness.ts";
import { LinearFetchError } from "../../sources/linear/types.ts";

/** A harness with a saved key, fakes for Linear and one todo on a project page. */
function setup(teams = fakeLinearReader().outcomes.teams) {
  const reader = fakeLinearReader({ issues: { "XYZ-900": linearIssue("XYZ-900") }, teams });
  const writer = fakeLinearWriter();
  const h = createWebHarness({ linear: reader.reader, linearWriter: writer.writer });
  const projectId = h.services.projects.create({ name: "Alpha" }).id;
  const todo = h.services.todos.create(projectId, { title: "Ship it", priority: "low" });
  const create = (fields: Record<string, string> = {}) =>
    h.htmxPost(`/todos/${todo.id}/create-linear-issue`, {
      title: "Ship it",
      details: "",
      project_id: projectId,
      ...fields,
    });
  return { h, writer, projectId, todo, create };
}

const rowOf = (html: string, id: string) =>
  new RegExp(`<li id="todo-${id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";

describe("settings: the team for new issues", () => {
  test("lists the user's teams and saves the chosen one", async () => {
    const { h } = setup();
    const before = await (await h.get("/settings")).text();
    expect(before).toContain("No team chosen yet.");
    expect(before).toContain(`<option value="${TEAM.id}">Consumer Growth (CON)</option>`);

    const response = await h.post("/settings/linear-team", { team_id: TEAM.id });
    expect(response.status).toBe(303);
    const after = await (await h.get("/settings")).text();
    expect(after).toContain("New issues go to <strong>Consumer Growth</strong> (CON).");
    expect(after).toContain(`<option value="${TEAM.id}" selected="">`);
  });

  test("says why the teams couldn't be loaded; no section without a key", async () => {
    const { h } = setup(new LinearFetchError("network", "Linear is unreachable"));
    expect(await (await h.get("/settings")).text()).toContain(
      "Couldn&#39;t load your Linear teams — Linear is unreachable",
    );
    expect(await (await createWebHarness().get("/settings")).text()).not.toContain("New issues");
  });
});

describe("todo: Create Linear issue", () => {
  test("the edit form offers it only while the todo has no issue", async () => {
    const { h, projectId, todo } = setup();
    await h.post("/settings/linear-team", { team_id: TEAM.id });
    const page = async () => rowOf(await (await h.get(`/projects/${projectId}`)).text(), todo.id);
    expect(await page()).toContain(`hx-post="/todos/${todo.id}/create-linear-issue"`);
    await h.services.linearCreate.createIssue(todo.id);
    expect(await page()).not.toContain("Create Linear issue");
  });

  test("saves the edit, creates the issue from it and shows it on the todo", async () => {
    const { h, writer, todo, create } = setup();
    await h.post("/settings/linear-team", { team_id: TEAM.id });
    const response = await create({ title: "Ship it today", details: "Carefully" });
    expect(response.status).toBe(200);
    expect(response.headers.get("HX-Retarget")).toBe("#todo-list");
    expect(writer.created).toEqual([
      { teamId: TEAM.id, title: "Ship it today", description: "Carefully", priority: "low" },
    ]);
    expect(rowOf(await response.text(), todo.id)).toContain("XYZ-900 · In Progress · Ada");
  });

  test("without a team: the row re-renders with the form open and the reason (422)", async () => {
    const { writer, todo, create } = setup();
    const response = await create();
    expect(response.status).toBe(422);
    const row = await response.text();
    expect(row).toStartWith(`<li id="todo-${todo.id}"`);
    expect(row).toContain("Choose a team for new Linear issues in Settings");
    expect(row).toContain('<details open="" class="todo-edit">');
    expect(writer.created).toEqual([]);
  });

  test("a Linear failure shows its reason (502) and attaches nothing", async () => {
    const { h, writer, todo, create } = setup();
    await h.post("/settings/linear-team", { team_id: TEAM.id });
    writer.outcomes.create = new LinearFetchError(
      "forbidden",
      "the API key may not create issues (it needs the Create issues permission)",
    );
    const response = await create();
    expect(response.status).toBe(502);
    expect(await response.text()).toContain(
      "Couldn&#39;t create the Linear issue — the API key may not create issues",
    );
    expect(h.services.todos.get(todo.id).linearIssue).toBeNull();
  });
});
