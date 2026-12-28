import { describe, expect, test } from "bun:test";
import { fakeLinearReader, linearIssue } from "../../../test/fake-linear.ts";
import { SOURCES_INSTRUCTION } from "../results.ts";
import {
  LINEAR_ISSUE_RESULTS,
  connect,
  jsonOf,
  pastedIssueUrl,
  projectWithLinearIssues,
  realServices,
  textOf,
} from "./tool-test-kit.ts";

async function withProject() {
  const { services, config } = realServices();
  const project = services.projects.create({ name: "Alpha" });
  const client = await connect(services, config);
  return { services, project, client };
}

describe("add_todo", () => {
  test("creates the todo in the project and returns it with its ID (AC-4.1)", async () => {
    const { services, project, client } = await withProject();

    const result = await client.callTool("add_todo", {
      project_id: project.id,
      title: "Write report",
      details: "By Friday",
    });

    const created = jsonOf(result);
    const [stored] = services.todos.list(project.id);
    expect(stored).toMatchObject({ title: "Write report", details: "By Friday", done: false });
    expect(created).toEqual({
      id: stored?.id,
      projectId: project.id,
      title: "Write report",
      details: "By Friday",
      done: false,
      priority: "medium",
    });
  });

  test("details are optional", async () => {
    const { project, client } = await withProject();

    const created = jsonOf(
      await client.callTool("add_todo", { project_id: project.id, title: "T" }),
    );

    expect(created).toMatchObject({ title: "T", details: null, done: false });
  });

  test("a whitespace-only title saves nothing and reports that the title is required (AC-4.3)", async () => {
    const { services, project, client } = await withProject();

    const result = await client.callTool("add_todo", { project_id: project.id, title: "   " });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("title is required");
    expect(services.todos.list(project.id)).toEqual([]);
  });

  test("an unknown project returns an error result and the server keeps answering", async () => {
    const { client } = await withProject();

    const result = await client.callTool("add_todo", { project_id: "nope", title: "T" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No project with ID "nope"');
    expect(jsonOf(await client.callTool("list_projects", {}))).toHaveLength(2);
  });

  test("a too-long title is rejected with the limit", async () => {
    const { project, client } = await withProject();

    const result = await client.callTool("add_todo", {
      project_id: project.id,
      title: "x".repeat(501),
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("title must be at most 500 characters");
  });

  test("description ends with the Sources instruction and annotations are honest (AC-4.4)", async () => {
    const { client } = await withProject();

    const tool = (await client.listTools()).find((t) => t.name === "add_todo");

    expect(tool?.description?.endsWith(SOURCES_INSTRUCTION)).toBe(true);
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tool?.inputSchema.required?.slice().sort()).toEqual(["project_id", "title"]);
  });
});

describe("add_todo priority", () => {
  test("accepts a priority and returns it (AC-16.1)", async () => {
    const { services, project, client } = await withProject();

    const created = jsonOf(
      await client.callTool("add_todo", { project_id: project.id, title: "T", priority: "high" }),
    );

    expect(created).toMatchObject({ title: "T", priority: "high" });
    expect(services.todos.list(project.id)[0]?.priority).toBe("high");
  });

  test("advertises priority as an optional low/medium/high enum", async () => {
    const { client } = await withProject();

    const tool = (await client.listTools()).find((t) => t.name === "add_todo");

    expect(tool?.inputSchema.properties?.priority).toMatchObject({
      enum: ["low", "medium", "high"],
    });
  });

  test("an unknown priority is rejected and nothing is saved (AC-12.5)", async () => {
    const { services, project, client } = await withProject();

    const result = await client.callTool("add_todo", {
      project_id: project.id,
      title: "T",
      priority: "urgent",
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("priority");
    expect(services.todos.list(project.id)).toEqual([]);
  });
});

describe("update_todo", () => {
  test("changes only the supplied fields and returns the new state (AC-4.2)", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "Old", details: "Keep me" });

    const result = await client.callTool("update_todo", { todo_id: todo.id, title: "New" });

    const expected = {
      id: todo.id,
      projectId: project.id,
      title: "New",
      details: "Keep me",
      done: false,
      priority: "medium",
    };
    expect(jsonOf(result)).toEqual(expected);
    expect(services.todos.get(todo.id)).toMatchObject(expected);
  });

  test("marks a todo done and not done", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "T", details: "D" });

    const done = jsonOf(await client.callTool("update_todo", { todo_id: todo.id, done: true }));
    expect(done).toMatchObject({ title: "T", details: "D", done: true });
    expect(services.todos.get(todo.id).done).toBe(true);

    const undone = jsonOf(await client.callTool("update_todo", { todo_id: todo.id, done: false }));
    expect(undone).toMatchObject({ done: false });
  });

  test("changes the priority and keeps it when omitted (AC-16.2)", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "T", priority: "high" });

    const lowered = jsonOf(
      await client.callTool("update_todo", { todo_id: todo.id, priority: "low" }),
    );
    expect(lowered).toMatchObject({ title: "T", priority: "low" });

    const renamed = jsonOf(await client.callTool("update_todo", { todo_id: todo.id, title: "U" }));
    expect(renamed).toMatchObject({ title: "U", priority: "low" });
    expect(services.todos.get(todo.id).priority).toBe("low");
  });

  test("details can be replaced or cleared with null", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "T", details: "D" });

    const replaced = jsonOf(
      await client.callTool("update_todo", { todo_id: todo.id, details: "New details" }),
    );
    expect(replaced).toMatchObject({ details: "New details" });

    const cleared = jsonOf(
      await client.callTool("update_todo", { todo_id: todo.id, details: null }),
    );
    expect(cleared).toMatchObject({ title: "T", details: null });
    expect(services.todos.get(todo.id).details).toBeNull();
  });

  test("a whitespace-only title saves nothing and reports that the title is required (AC-4.3)", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "Keep", details: "D" });

    const result = await client.callTool("update_todo", {
      todo_id: todo.id,
      title: " ",
      details: "changed",
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("title is required");
    expect(services.todos.get(todo.id)).toMatchObject({ title: "Keep", details: "D" });
  });

  test("an unknown todo returns an error result and the server keeps answering", async () => {
    const { client } = await withProject();

    const result = await client.callTool("update_todo", { todo_id: "nope", done: true });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No todo with ID "nope"');
    expect(jsonOf(await client.callTool("list_projects", {}))).toHaveLength(2);
  });

  test("a non-boolean done is rejected by input validation", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "T" });

    const result = await client.callTool("update_todo", { todo_id: todo.id, done: "yes" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("done");
    expect(services.todos.get(todo.id).done).toBe(false);
  });

  test("description ends with the Sources instruction and annotations are honest (AC-4.4)", async () => {
    const { client } = await withProject();

    const tool = (await client.listTools()).find((t) => t.name === "update_todo");

    expect(tool?.description?.endsWith(SOURCES_INSTRUCTION)).toBe(true);
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(tool?.inputSchema.required).toEqual(["todo_id"]);
  });
});

describe("update_todo project_id (003)", () => {
  test("moves a todo out of the Unassigned inbox into a project", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create("inbox", { title: "Triage me", details: "D" });

    const result = await client.callTool("update_todo", {
      todo_id: todo.id,
      project_id: project.id,
    });

    expect(jsonOf(result)).toEqual({
      id: todo.id,
      projectId: project.id,
      title: "Triage me",
      details: "D",
      done: false,
      priority: "medium",
    });
    expect(services.todos.get(todo.id).projectId).toBe(project.id);
    expect(services.todos.list("inbox")).toEqual([]);
  });

  test("moves a todo back into the inbox", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create(project.id, { title: "T" });

    const result = await client.callTool("update_todo", { todo_id: todo.id, project_id: "inbox" });

    expect(jsonOf(result)).toMatchObject({ id: todo.id, projectId: "inbox" });
    expect(services.todos.list("inbox").map((t) => t.id)).toEqual([todo.id]);
  });

  test("moves and changes other fields in one call", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create("inbox", { title: "Old" });

    const result = await client.callTool("update_todo", {
      todo_id: todo.id,
      project_id: project.id,
      title: "New",
      priority: "high",
      done: true,
    });

    const expected = { projectId: project.id, title: "New", priority: "high", done: true };
    expect(jsonOf(result)).toMatchObject(expected);
    expect(services.todos.get(todo.id)).toMatchObject(expected);
  });

  test("an imported Linear issue stays attached when its todo is moved", async () => {
    const fake = fakeLinearReader({ mine: [linearIssue("ABC-9", { title: "From Linear" })] });
    const { services, config } = realServices({ linear: fake.reader });
    const project = services.projects.create({ name: "Alpha" });
    await services.linearSync.sync({ force: true });
    const [imported] = services.todos.list("inbox");
    if (imported === undefined) throw new Error("expected an imported todo");
    const client = await connect(services, config);

    await client.callTool("update_todo", { todo_id: imported.id, project_id: project.id });

    const listed = jsonOf(await client.callTool("list_todos", { project_ids: [project.id] }));
    expect(listed).toMatchObject({
      todos: [
        {
          id: imported.id,
          projectId: project.id,
          projectName: "Alpha",
          title: "From Linear",
          linearIssue: { identifier: "ABC-9", state: "fresh" },
        },
      ],
      total: 1,
    });
  });

  test("an unknown project is an error result and changes nothing", async () => {
    const { services, client } = await withProject();
    const todo = services.todos.create("inbox", { title: "Keep" });

    const result = await client.callTool("update_todo", {
      todo_id: todo.id,
      project_id: "nope",
      title: "Changed",
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No project with ID "nope"');
    expect(services.todos.get(todo.id)).toMatchObject({ projectId: "inbox", title: "Keep" });
  });

  test("an invalid field is an error result and the todo is not moved", async () => {
    const { services, project, client } = await withProject();
    const todo = services.todos.create("inbox", { title: "Keep" });

    const result = await client.callTool("update_todo", {
      todo_id: todo.id,
      project_id: project.id,
      title: "  ",
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("title is required");
    expect(services.todos.get(todo.id)).toMatchObject({ projectId: "inbox", title: "Keep" });
  });

  test("an unknown todo is reported as such, even with an unknown project", async () => {
    const { client } = await withProject();

    const result = await client.callTool("update_todo", { todo_id: "nope", project_id: "nada" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No todo with ID "nope"');
  });

  test("advertises project_id as optional and says it moves todos out of Unassigned", async () => {
    const { client } = await withProject();

    const tool = (await client.listTools()).find((t) => t.name === "update_todo");

    expect(tool?.inputSchema.properties).toHaveProperty("project_id");
    expect(tool?.inputSchema.required).toEqual(["todo_id"]);
    expect(tool?.description).toContain("project_id");
    expect(tool?.description).toContain("Unassigned");
  });
});

describe("list_todos", () => {
  async function withTwoProjects() {
    const { services, config } = realServices();
    const alpha = services.projects.create({ name: "Alpha" });
    const beta = services.projects.create({ name: "Beta" });
    const client = await connect(services, config);
    return { services, alpha, beta, client };
  }

  test("lists open todos of every project, highest priority first, with project names (AC-16.5)", async () => {
    const { services, alpha, beta, client } = await withTwoProjects();
    const low = services.todos.create(alpha.id, { title: "Low", priority: "low" });
    const high = services.todos.create(beta.id, { title: "High", priority: "high", details: "d" });
    const medium = services.todos.create(alpha.id, { title: "Medium" });
    const done = services.todos.create(beta.id, { title: "Done", priority: "high" });
    services.todos.toggle(done.id);

    const result = jsonOf(await client.callTool("list_todos", {}));

    expect(result).toEqual({
      todos: [
        {
          id: high.id,
          projectId: beta.id,
          projectName: "Beta",
          title: "High",
          priority: "high",
          done: false,
          hasDetails: true,
          linearIssue: null,
        },
        {
          id: medium.id,
          projectId: alpha.id,
          projectName: "Alpha",
          title: "Medium",
          priority: "medium",
          done: false,
          hasDetails: false,
          linearIssue: null,
        },
        {
          id: low.id,
          projectId: alpha.id,
          projectName: "Alpha",
          title: "Low",
          priority: "low",
          done: false,
          hasDetails: false,
          linearIssue: null,
        },
      ],
      total: 3,
      nextCursor: null,
    });
  });

  test("returns each todo's Linear issue in every state, from the cache, or null (003)", async () => {
    const { client, project, linearCalls } = await projectWithLinearIssues();
    const callsBefore = [...linearCalls];

    const result = jsonOf(await client.callTool("list_todos", {})) as {
      todos: { title: string; projectId: string; linearIssue: unknown }[];
    };

    expect(result.todos.map((t) => [t.title, t.projectId, t.linearIssue])).toEqual([
      ["Fresh", project.id, LINEAR_ISSUE_RESULTS.fresh],
      ["Stale", project.id, LINEAR_ISSUE_RESULTS.stale],
      ["Couldn't load", project.id, LINEAR_ISSUE_RESULTS.couldntLoad],
      ["No issue", project.id, null],
    ]);
    expect(linearCalls).toEqual(callsBefore);
  });

  test("an attached issue without a key is listed as not_configured (003)", async () => {
    const { services, alpha, client } = await withTwoProjects();
    const todo = services.todos.create(alpha.id, { title: "T" });
    await services.todos.attachIssue(todo.id, pastedIssueUrl("ABC-4"));

    const result = jsonOf(await client.callTool("list_todos", {})) as {
      todos: { linearIssue: unknown }[];
    };

    expect(result.todos.map((t) => t.linearIssue)).toEqual([
      {
        identifier: "ABC-4",
        url: pastedIssueUrl("ABC-4"),
        title: null,
        status: null,
        assignee: null,
        state: "not_configured",
        reason: "Linear not configured",
        fetchedAt: null,
      },
    ]);
  });

  test("lists inbox todos with the Unassigned project name", async () => {
    const { services, client } = await withTwoProjects();
    const todo = services.todos.create("inbox", { title: "Triage me" });

    const result = jsonOf(await client.callTool("list_todos", { project_ids: ["inbox"] }));

    expect(result).toMatchObject({
      todos: [{ id: todo.id, projectId: "inbox", projectName: "Unassigned" }],
      total: 1,
    });
  });

  test("filters by project and can include done todos", async () => {
    const { services, alpha, beta, client } = await withTwoProjects();
    services.todos.create(alpha.id, { title: "A" });
    const open = services.todos.create(beta.id, { title: "B" });
    const done = services.todos.create(beta.id, { title: "C" });
    services.todos.toggle(done.id);

    const result = jsonOf(
      await client.callTool("list_todos", { project_ids: [beta.id], include_done: true }),
    ) as { todos: { id: string; done: boolean }[]; total: number };

    expect(result.todos.map((t) => [t.id, t.done])).toEqual([
      [open.id, false],
      [done.id, true],
    ]);
    expect(result.total).toBe(2);
  });

  test("pages with limit and cursor", async () => {
    const { services, alpha, client } = await withTwoProjects();
    const ids = ["1", "2", "3"].map((title) => services.todos.create(alpha.id, { title }).id);

    const first = jsonOf(await client.callTool("list_todos", { limit: 2 })) as {
      todos: { id: string }[];
      total: number;
      nextCursor: string | null;
    };
    expect(first.todos.map((t) => t.id)).toEqual(ids.slice(0, 2));
    expect(first.total).toBe(3);
    expect(typeof first.nextCursor).toBe("string");

    const second = jsonOf(
      await client.callTool("list_todos", { limit: 2, cursor: first.nextCursor }),
    ) as { todos: { id: string }[]; nextCursor: string | null };
    expect(second.todos.map((t) => t.id)).toEqual(ids.slice(2));
    expect(second.nextCursor).toBeNull();
  });

  test("an invalid cursor or unknown project is an error result", async () => {
    const { client } = await withTwoProjects();

    const badCursor = await client.callTool("list_todos", { cursor: "not-a-cursor" });
    expect(badCursor.isError).toBe(true);
    expect(textOf(badCursor)).toBe("cursor is invalid; omit it to start from the first todo");

    const unknown = await client.callTool("list_todos", { project_ids: ["nope"] });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toBe('No project with ID "nope"');
  });

  test("is annotated read-only and idempotent with only optional inputs", async () => {
    const { client } = await withTwoProjects();

    const tool = (await client.listTools()).find((t) => t.name === "list_todos");

    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(tool?.inputSchema.required ?? []).toEqual([]);
    expect(tool?.description).toContain("priority");
    expect(tool?.description).toContain("linearIssue");
  });
});
