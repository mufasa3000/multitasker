import { describe, expect, test } from "bun:test";
import type { ProjectOverview } from "../../domain/types.ts";
import {
  LINEAR_ISSUE_RESULTS,
  connect,
  jsonOf,
  pastedIssueUrl,
  projectWithLinearIssues,
  realServices,
  textOf,
} from "./tool-test-kit.ts";

describe("list_projects", () => {
  test("returns every project with id, name, description and todo counts, the inbox first, then alphabetically (AC-3.1)", async () => {
    const { services, config } = realServices();
    const beta = services.projects.create({ name: "beta", description: "Second" });
    const alpha = services.projects.create({ name: "Alpha" });
    services.todos.create(beta.id, { title: "open one" });
    const done = services.todos.create(beta.id, { title: "done one" });
    services.todos.toggle(done.id);
    const client = await connect(services, config);

    const result = await client.callTool("list_projects", {});

    expect(jsonOf(result)).toEqual([
      {
        id: "inbox",
        name: "Unassigned",
        description: null,
        isInbox: true,
        openTodoCount: 0,
        doneTodoCount: 0,
        highPriorityOpenCount: 0,
      },
      {
        id: alpha.id,
        name: "Alpha",
        description: null,
        isInbox: false,
        openTodoCount: 0,
        doneTodoCount: 0,
        highPriorityOpenCount: 0,
      },
      {
        id: beta.id,
        name: "beta",
        description: "Second",
        isInbox: false,
        openTodoCount: 1,
        doneTodoCount: 1,
        highPriorityOpenCount: 0,
      },
    ]);
  });

  test("counts open high-priority todos per project (AC-16.4)", async () => {
    const { services, config } = realServices();
    const project = services.projects.create({ name: "Alpha" });
    services.todos.create(project.id, { title: "urgent", priority: "high" });
    services.todos.create(project.id, { title: "normal" });
    const client = await connect(services, config);

    expect(jsonOf(await client.callTool("list_projects", {}))).toMatchObject([
      { id: "inbox" },
      { openTodoCount: 2, highPriorityOpenCount: 1 },
    ]);
  });

  test("result text is pretty-printed JSON", async () => {
    const { services, config } = realServices();
    services.projects.create({ name: "Alpha" });
    const client = await connect(services, config);

    const text = textOf(await client.callTool("list_projects", {}));

    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));
  });

  test("returns only the Unassigned inbox when no project was created", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    expect(jsonOf(await client.callTool("list_projects", {}))).toMatchObject([
      { id: "inbox", name: "Unassigned" },
    ]);
  });

  test("lists the inbox first even before names that sort earlier, with its todo counts", async () => {
    const { services, config } = realServices();
    services.projects.create({ name: "Aardvark" });
    services.todos.create("inbox", { title: "Triage me", priority: "high" });
    const client = await connect(services, config);

    expect(jsonOf(await client.callTool("list_projects", {}))).toMatchObject([
      {
        id: "inbox",
        name: "Unassigned",
        isInbox: true,
        openTodoCount: 1,
        highPriorityOpenCount: 1,
      },
      { name: "Aardvark", isInbox: false },
    ]);
  });

  test("describes Unassigned as the inbox for todos not yet in a project, Linear imports included", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    const tool = (await client.listTools()).find((t) => t.name === "list_projects");

    expect(tool?.description).toContain('"Unassigned"');
    expect(tool?.description).toContain("isInbox");
    expect(tool?.description).toContain("Linear");
    expect(tool?.description).toContain("update_todo");
  });

  test("is annotated read-only and idempotent with no inputs", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    const tool = (await client.listTools()).find((t) => t.name === "list_projects");

    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(tool?.inputSchema.properties ?? {}).toEqual({});
    expect(tool?.description).toBeTruthy();
  });
});

describe("get_project_overview", () => {
  test("returns the project and every todo, open todos first (AC-3.2)", async () => {
    const { services, config } = realServices();
    const project = services.projects.create({ name: "Alpha", description: "About alpha" });
    const first = services.todos.create(project.id, { title: "First", details: "Do it" });
    const second = services.todos.create(project.id, { title: "Second" });
    services.todos.toggle(first.id);
    const client = await connect(services, config);

    const result = await client.callTool("get_project_overview", { project_id: project.id });

    expect(jsonOf(result)).toEqual({
      project: { id: project.id, name: "Alpha", description: "About alpha", isInbox: false },
      todos: [
        {
          id: second.id,
          title: "Second",
          details: null,
          done: false,
          priority: "medium",
          linearIssue: null,
        },
        {
          id: first.id,
          title: "First",
          details: "Do it",
          done: true,
          priority: "medium",
          linearIssue: null,
        },
      ],
      notes: [],
      files: [],
      links: [],
      slackThreads: [],
    });
  });

  test("returns each todo's priority, highest first (AC-16.3)", async () => {
    const { services, config } = realServices();
    const project = services.projects.create({ name: "Alpha" });
    services.todos.create(project.id, { title: "Low", priority: "low" });
    services.todos.create(project.id, { title: "High", priority: "high" });
    const client = await connect(services, config);

    const overview = jsonOf(
      await client.callTool("get_project_overview", { project_id: project.id }),
    ) as { todos: { title: string; priority: string }[] };

    expect(overview.todos.map((t) => [t.title, t.priority])).toEqual([
      ["High", "high"],
      ["Low", "low"],
    ]);
  });

  test("returns each todo's Linear issue in every state, from the cache, or null (003)", async () => {
    const { client, project, todos } = await projectWithLinearIssues();

    const overview = jsonOf(
      await client.callTool("get_project_overview", { project_id: project.id }),
    ) as { todos: unknown[] };

    expect(overview.todos).toEqual([
      {
        id: todos.fresh.id,
        title: "Fresh",
        details: null,
        done: false,
        priority: "medium",
        linearIssue: LINEAR_ISSUE_RESULTS.fresh,
      },
      {
        id: todos.stale.id,
        title: "Stale",
        details: null,
        done: false,
        priority: "medium",
        linearIssue: LINEAR_ISSUE_RESULTS.stale,
      },
      {
        id: todos.couldntLoad.id,
        title: "Couldn't load",
        details: null,
        done: false,
        priority: "medium",
        linearIssue: LINEAR_ISSUE_RESULTS.couldntLoad,
      },
      {
        id: todos.none.id,
        title: "No issue",
        details: null,
        done: false,
        priority: "medium",
        linearIssue: null,
      },
    ]);
  });

  test("an attached issue without a key is not_configured and keeps its pasted URL (003)", async () => {
    const { services, config } = realServices();
    const project = services.projects.create({ name: "Alpha" });
    const todo = services.todos.create(project.id, { title: "T" });
    await services.todos.attachIssue(todo.id, pastedIssueUrl("ABC-4"));
    const client = await connect(services, config);

    const overview = jsonOf(
      await client.callTool("get_project_overview", { project_id: project.id }),
    ) as { todos: { linearIssue: unknown }[] };

    expect(overview.todos.map((t) => t.linearIssue)).toEqual([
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

  test("reading the overview never calls Linear (003)", async () => {
    const { client, project, linearCalls } = await projectWithLinearIssues();
    const callsBefore = [...linearCalls];

    await client.callTool("get_project_overview", { project_id: project.id });

    expect(linearCalls).toEqual(callsBefore);
  });

  test("returns the Unassigned inbox with isInbox true (003)", async () => {
    const { services, config } = realServices();
    const todo = services.todos.create("inbox", { title: "Triage me" });
    const client = await connect(services, config);

    const overview = jsonOf(await client.callTool("get_project_overview", { project_id: "inbox" }));

    expect(overview).toMatchObject({
      project: { id: "inbox", name: "Unassigned", description: null, isInbox: true },
      todos: [{ id: todo.id, title: "Triage me", linearIssue: null }],
    });
  });

  test("unknown project ID returns an error result and the server keeps answering (AC-3.3)", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    const result = await client.callTool("get_project_overview", { project_id: "nope" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No project with ID "nope"');
    expect(jsonOf(await client.callTool("list_projects", {}))).toMatchObject([{ id: "inbox" }]);
  });

  test("missing project_id is rejected by input validation", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    const result = await client.callTool("get_project_overview", {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("project_id");
  });

  test("maps notes, files, links and Slack threads to the contract shape", async () => {
    const { services, config } = realServices();
    const overview: ProjectOverview = {
      project: {
        id: "p1",
        name: "Alpha",
        description: null,
        isInbox: false,
        createdAt: "2026-03-01T10:00:00.000Z",
        updatedAt: "2026-03-01T10:00:00.000Z",
      },
      todos: [],
      notes: [
        {
          id: "n1",
          projectId: "p1",
          kind: "transcript",
          title: "Standup",
          meetingDate: "2026-02-28",
          createdAt: "2026-03-01T10:00:00.000Z",
          updatedAt: "2026-03-01T10:00:00.000Z",
        },
      ],
      files: [
        {
          id: "f1",
          projectId: "p1",
          originalName: "spec.pdf",
          mediaType: "application/pdf",
          sizeBytes: 1234,
          sha256: "abc",
          description: "The spec",
          storageKey: "k1",
          createdAt: "2026-03-01T10:00:00.000Z",
          updatedAt: "2026-03-01T10:00:00.000Z",
        },
      ],
      links: [
        {
          id: "l1",
          projectId: "p1",
          url: "https://example.com",
          title: "Example",
          description: "A site",
          createdAt: "2026-03-01T10:00:00.000Z",
          updatedAt: "2026-03-01T10:00:00.000Z",
        },
      ],
      slackThreads: [
        {
          id: "s1",
          projectId: "p1",
          channelId: "C1",
          threadTs: "1772359200.000100",
          latestTs: "1772359300.000200",
          channelName: "#alpha",
          permalink: "https://acme.slack.com/archives/C1/p1772359200000100",
          title: "Bo: review the spec?",
          summary: "Asks for a review before Friday.",
          priority: "high",
          done: false,
          createdAt: "2026-03-01T10:00:00.000Z",
          updatedAt: "2026-03-01T10:00:00.000Z",
        },
      ],
    };
    const client = await connect(
      { ...services, overview: { get: () => Promise.resolve(overview) } },
      config,
    );

    const result = await client.callTool("get_project_overview", { project_id: "p1" });

    expect(jsonOf(result)).toEqual({
      project: { id: "p1", name: "Alpha", description: null, isInbox: false },
      todos: [],
      notes: [{ id: "n1", kind: "transcript", title: "Standup", meetingDate: "2026-02-28" }],
      files: [
        {
          id: "f1",
          filename: "spec.pdf",
          description: "The spec",
          mediaType: "application/pdf",
          sizeBytes: 1234,
        },
      ],
      links: [{ id: "l1", url: "https://example.com", title: "Example", description: "A site" }],
      slackThreads: [
        {
          id: "s1",
          channelName: "#alpha",
          permalink: "https://acme.slack.com/archives/C1/p1772359200000100",
          title: "Bo: review the spec?",
          summary: "Asks for a review before Friday.",
          priority: "high",
          done: false,
        },
      ],
    });
  });

  test("is annotated read-only, requires project_id and describes isInbox and linearIssue (003)", async () => {
    const { services, config } = realServices();
    const client = await connect(services, config);

    const tool = (await client.listTools()).find((t) => t.name === "get_project_overview");

    expect(tool?.annotations).toMatchObject({ readOnlyHint: true });
    expect(tool?.inputSchema.required).toEqual(["project_id"]);
    expect(tool?.description).toContain("isInbox");
    expect(tool?.description).toContain("linearIssue");
    expect(tool?.description).toContain("linear:<identifier>");
    expect(tool?.description).not.toContain("linearRefs");
  });
});
