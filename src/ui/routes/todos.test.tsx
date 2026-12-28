import { describe, expect, test } from "bun:test";
import { fakeLinearReader, linearIssue } from "../../../test/fake-linear.ts";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

/** Todo titles shown in the open or done list, in display order. */
function titlesIn(html: string, group: "open" | "done"): string[] {
  const list = new RegExp(`<ul id="${group}-todos"[^>]*>([\\s\\S]*?)</ul>`).exec(html)?.[1] ?? "";
  return [...list.matchAll(/<span class="todo-title">([^<]*)<\/span>/g)].map((m) => m[1] ?? "");
}

function setup(): { h: WebHarness; projectId: string } {
  const h = createWebHarness();
  const projectId = h.services.projects.create({ name: "Project" }).id;
  return { h, projectId };
}

describe("add todo (POST /projects/:id/todos)", () => {
  test("AC-2.1: htmx add returns the todo section fragment with the new todo in the open group", async () => {
    const { h, projectId } = setup();
    const res = await h.htmxPost(`/projects/${projectId}/todos`, {
      title: "Draft release notes",
      details: "",
    });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toStartWith('<section id="todos"');
    expect(titlesIn(fragment, "open")).toEqual(["Draft release notes"]);
    expect(h.services.todos.list(projectId)).toHaveLength(1);
  });

  test("the add form posts via htmx and swaps the todo section", async () => {
    const { h, projectId } = setup();
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/projects/${projectId}/todos" hx-target="#todos" hx-swap="outerHTML"`,
    );
  });

  test.each(["", "  \n "])(
    "AC-2.2: title %p saves nothing and shows 'Title is required'",
    async (title) => {
      const { h, projectId } = setup();
      const res = await h.htmxPost(`/projects/${projectId}/todos`, { title, details: "keep" });
      expect(res.status).toBe(422);
      const fragment = await res.text();
      expect(fragment).toStartWith('<section id="todos"');
      expect(fragment).toContain("Title is required");
      expect(fragment).toContain("keep");
      expect(h.services.todos.list(projectId)).toHaveLength(0);
    },
  );

  test("plain form add redirects to the project page", async () => {
    const { h, projectId } = setup();
    const res = await h.post(`/projects/${projectId}/todos`, { title: "x", details: "" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown project → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/projects/nope/todos", { title: "x" })).status).toBe(404);
  });
});

describe("todo priority on the project page", () => {
  test("AC-12.1/AC-12.2: the add form offers a priority defaulting to medium; high is saved", async () => {
    const { h, projectId } = setup();
    const page = await (await h.get(`/projects/${projectId}`)).text();
    const form =
      /<form[^>]*hx-post="\/projects\/[^"]+\/todos"[\s\S]*?<\/form>/.exec(page)?.[0] ?? "";
    expect(form).toMatch(/<select name="priority"/);
    expect(form).toMatch(/<option value="medium" selected/);

    await h.htmxPost(`/projects/${projectId}/todos`, { title: "Urgent", priority: "high" });
    expect(h.services.todos.list(projectId)).toMatchObject([{ title: "Urgent", priority: "high" }]);
  });

  test("AC-12.4: open todos are shown high, medium, low, then in creation order", async () => {
    const { h, projectId } = setup();
    h.services.todos.create(projectId, { title: "Low", priority: "low" });
    h.services.todos.create(projectId, { title: "High", priority: "high" });
    h.services.todos.create(projectId, { title: "Medium 1" });
    h.services.todos.create(projectId, { title: "Medium 2" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(titlesIn(html, "open")).toEqual(["High", "Medium 1", "Medium 2", "Low"]);
  });

  test("each todo has a priority select that posts on change and swaps the todo list", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x", priority: "low" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/todos/${todo.id}/priority" hx-trigger="change" hx-target="#todo-list" hx-swap="outerHTML"`,
    );
    const item = new RegExp(`<li id="todo-${todo.id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
    expect(item).toMatch(/<option value="low" selected/);
    expect(item).toContain("Priority");
  });

  test("AC-12.3: POST /todos/:id/priority saves it and returns the re-ordered list", async () => {
    const { h, projectId } = setup();
    h.services.todos.create(projectId, { title: "First" });
    const second = h.services.todos.create(projectId, { title: "Second" });
    const res = await h.htmxPost(`/todos/${second.id}/priority`, { priority: "high" });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(titlesIn(fragment, "open")).toEqual(["Second", "First"]);
    expect(h.services.todos.get(second.id).priority).toBe("high");
  });

  test("AC-12.5: an unknown priority returns 422 with the message and changes nothing", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const res = await h.htmxPost(`/todos/${todo.id}/priority`, { priority: "urgent" });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(fragment).toContain("Priority must be low, medium or high");
    expect(h.services.todos.get(todo.id).priority).toBe("medium");
  });

  test("plain form priority change redirects to the project page; unknown todo → 404", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const res = await h.post(`/todos/${todo.id}/priority`, { priority: "low" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
    expect((await h.htmxPost("/todos/nope/priority", { priority: "low" })).status).toBe(404);
  });
});

describe("toggle todo (POST /todos/:id/toggle)", () => {
  test("AC-2.3: marking done moves it to the done group, and it stays done after reload", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "Ship it" });
    h.services.todos.create(projectId, { title: "Other" });

    const res = await h.htmxPost(`/todos/${todo.id}/toggle`);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(titlesIn(fragment, "open")).toEqual(["Other"]);
    expect(titlesIn(fragment, "done")).toEqual(["Ship it"]);

    const page = await (await h.get(`/projects/${projectId}`)).text();
    expect(titlesIn(page, "done")).toEqual(["Ship it"]);
  });

  test("AC-2.4: marking not done returns it to its original creation-order position", async () => {
    const { h, projectId } = setup();
    const [, b] = ["A", "B", "C"].map((title) => h.services.todos.create(projectId, { title }));
    if (b === undefined) throw new Error("setup failed");
    await h.htmxPost(`/todos/${b.id}/toggle`);
    const fragment = await (await h.htmxPost(`/todos/${b.id}/toggle`)).text();
    expect(titlesIn(fragment, "open")).toEqual(["A", "B", "C"]);
    expect(titlesIn(fragment, "done")).toEqual([]);
  });

  test("AC-15.2: toggling also refreshes the sidebar counts out of band", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x", priority: "high" });
    const fragment = await (await h.htmxPost(`/todos/${todo.id}/toggle`)).text();
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
    expect(fragment).toContain('title="0 open"');
  });

  test("done todos sit in a collapsed Done section with their count", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    h.services.todos.toggle(todo.id);
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toMatch(
      /<details[^>]*class="done-group"[^>]*>\s*<summary>[\s\S]*?Done[\s\S]*?1[\s\S]*?<\/summary>/,
    );
  });

  test("toggle controls post via htmx and swap the todo list", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/todos/${todo.id}/toggle" hx-target="#todo-list" hx-swap="outerHTML"`,
    );
  });

  test("plain form toggle redirects to the project page", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const res = await h.post(`/todos/${todo.id}/toggle`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
    expect(h.services.todos.get(todo.id).done).toBe(true);
  });

  test("unknown todo → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/todos/nope/toggle")).status).toBe(404);
  });
});

describe("edit todo (POST /todos/:id)", () => {
  test("AC-2.5: htmx edit returns the todo list with new title and details, line breaks preserved", async () => {
    // A save can move the todo or tick it (an attached issue that is done), so the whole list is
    // re-rendered: the response is retargeted from the item to the list.
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "Old" });
    const res = await h.htmxPost(`/todos/${todo.id}`, {
      title: "New title",
      details: "line one\nline two",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("hx-retarget")).toBe("#todo-list");
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(fragment).toContain('<span class="todo-title">New title</span>');
    expect(fragment).toContain('<p class="text">line one\nline two</p>');
    expect(h.services.todos.get(todo.id)).toMatchObject({
      title: "New title",
      details: "line one\nline two",
    });
  });

  test("details are shown with white-space: pre-wrap on the page", async () => {
    const { h, projectId } = setup();
    h.services.todos.create(projectId, { title: "t", details: "a\nb" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain('<p class="text">a\nb</p>');
    expect(html).toMatch(/\.text\s*\{[^}]*white-space:\s*pre-wrap/);
  });

  test("each todo has an inline edit form for title and details that swaps the item", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "Editable", details: "d" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    const item = new RegExp(`<li id="todo-${todo.id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
    expect(item).toContain(
      `hx-post="/todos/${todo.id}" hx-target="#todo-${todo.id}" hx-swap="outerHTML"`,
    );
    expect(item).toContain('name="title" value="Editable"');
    expect(item).toMatch(/<textarea name="details"[^>]*>d<\/textarea>/);
  });

  test("clearing details removes them", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "t", details: "gone soon" });
    const fragment = await (
      await h.htmxPost(`/todos/${todo.id}`, { title: "t", details: "" })
    ).text();
    expect(fragment).not.toContain("gone soon");
    expect(h.services.todos.get(todo.id).details).toBeNull();
  });

  test("an empty title returns 422 with the edit form open and the message; nothing changes", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "Keep" });
    const res = await h.htmxPost(`/todos/${todo.id}`, { title: " ", details: "typed" });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="todo-${todo.id}"`);
    expect(fragment).toContain("Title is required");
    expect(fragment).toContain("<details open");
    expect(fragment).toContain("typed");
    expect(h.services.todos.get(todo.id).title).toBe("Keep");
  });

  test("plain form edit redirects to the project page", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "Old" });
    const res = await h.post(`/todos/${todo.id}`, { title: "New", details: "" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown todo → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/todos/nope", { title: "x" })).status).toBe(404);
  });
});

describe("delete todo (POST /todos/:id/delete)", () => {
  test("AC-2.6: delete buttons ask for confirmation and swap the todo list", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toMatch(
      new RegExp(
        `hx-post="/todos/${todo.id}/delete" hx-target="#todo-list" hx-swap="outerHTML" hx-confirm="[^"]+"`,
      ),
    );
  });

  test("AC-15.5: the delete button lives inside the todo's edit panel", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    const item = new RegExp(`<li id="todo-${todo.id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
    expect(item).toMatch(
      new RegExp(
        `<details class="todo-edit"[\\s\\S]*hx-post="/todos/${todo.id}/delete"[\\s\\S]*</details>`,
      ),
    );
  });

  test("the todo row itself opens the edit panel: its summary is empty, with no Edit button", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    const item = new RegExp(`<li id="todo-${todo.id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
    expect(item).toContain(
      '<details class="todo-edit"><summary aria-label="Edit todo “x”"></summary>',
    );
  });

  test("AC-2.6: htmx delete returns the list fragment without the todo", async () => {
    const { h, projectId } = setup();
    const gone = h.services.todos.create(projectId, { title: "Gone" });
    h.services.todos.create(projectId, { title: "Stays" });
    const res = await h.htmxPost(`/todos/${gone.id}/delete`);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(titlesIn(fragment, "open")).toEqual(["Stays"]);
    expect(h.services.todos.list(projectId)).toHaveLength(1);
  });

  test("plain form delete redirects to the project page", async () => {
    const { h, projectId } = setup();
    const todo = h.services.todos.create(projectId, { title: "x" });
    const res = await h.post(`/todos/${todo.id}/delete`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown todo → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/todos/nope/delete")).status).toBe(404);
  });
});

describe("project page todo ordering and display", () => {
  test("AC-2.7: open todos in creation order, then done todos", async () => {
    const { h, projectId } = setup();
    const [a, , , d] = ["D-first", "A", "B", "C"].map((title) =>
      h.services.todos.create(projectId, { title }),
    );
    if (a === undefined || d === undefined) throw new Error("setup failed");
    h.services.todos.toggle(a.id);
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(titlesIn(html, "open")).toEqual(["A", "B", "C"]);
    expect(titlesIn(html, "done")).toEqual(["D-first"]);
    expect(html.indexOf('id="open-todos"')).toBeLessThan(html.indexOf('id="done-todos"'));
  });

  test("todo text is displayed literally (escaped)", async () => {
    const { h, projectId } = setup();
    h.services.todos.create(projectId, {
      title: "<script>alert(1)</script>",
      details: "<img src=x onerror=alert(1)>",
    });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("htmx error swapping", () => {
  test("the page configures htmx to swap 409, 422 and 502 responses so form errors appear", async () => {
    const { h, projectId } = setup();
    const html = await (await h.get(`/projects/${projectId}`)).text();
    const config = /<meta name="htmx-config" content="([^"]*)"/.exec(html)?.[1];
    expect(config).toBeDefined();
    const parsed: unknown = JSON.parse((config ?? "").replaceAll("&quot;", '"'));
    expect(JSON.stringify(parsed)).toContain('{"code":"^(409|422|502)$","swap":true');
  });
});

describe("edit todo: Linear issue and project (POST /todos/:id)", () => {
  const issueUrl = (identifier: string) => `https://linear.app/acme/issue/${identifier}`;

  function setupLinear() {
    const fake = fakeLinearReader({
      issues: {
        "ABC-1": linearIssue("ABC-1", { title: "First issue" }),
        "ABC-2": linearIssue("ABC-2", { status: "Todo", assignee: null }),
      },
    });
    const h = createWebHarness({ linear: fake.reader });
    const projectId = h.services.projects.create({ name: "Project" }).id;
    const todo = h.services.todos.create(projectId, { title: "Tracked" });
    const edit = (fields: Record<string, string>) =>
      h.htmxPost(`/todos/${todo.id}`, {
        title: "Tracked",
        details: "",
        project_id: projectId,
        ...fields,
      });
    return { h, projectId, todo, edit };
  }

  const itemOf = (html: string, id: string) =>
    new RegExp(`<li id="todo-${id}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";

  test("the edit form has the Linear issue URL (prefilled) and the project (inbox first, current selected)", async () => {
    const { h, projectId, todo } = setupLinear();
    const other = h.services.projects.create({ name: "Another" }).id;
    await h.services.todos.attachIssue(todo.id, issueUrl("ABC-1"));
    const item = itemOf(await (await h.get(`/projects/${projectId}`)).text(), todo.id);
    expect(item).toMatch(
      new RegExp(
        `Linear issue URL\\s*<input type="text" name="linear_url"[^>]*value="${issueUrl("ABC-1")}"`,
      ),
    );
    const select = /<select name="project_id"[\s\S]*?<\/select>/.exec(item)?.[0] ?? "";
    expect([...select.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual([
      "inbox",
      other,
      projectId,
    ]);
    expect(select).toContain(`<option value="${projectId}" selected="">Project</option>`);
  });

  test("with an issue attached, the edit form shows it as a link and the URL field behind Edit", async () => {
    const { h, projectId, todo } = setupLinear();
    const linearField = async () =>
      /<div class="edit-row">[\s\S]*?<label>\s*Project/.exec(
        itemOf(await (await h.get(`/projects/${projectId}`)).text(), todo.id),
      )?.[0] ?? "";

    const unattached = await linearField();
    expect(unattached).toStartWith('<div class="edit-row"><label>Linear issue URL<input');
    expect(unattached).not.toContain("linear-link");

    await h.services.todos.attachIssue(todo.id, issueUrl("ABC-1"));
    const attached = await linearField();
    expect(attached).toMatch(
      /<a class="linear-link" href="https:\/\/linear\.app\/acme\/issue\/ABC-1[^"]*" target="_blank" rel="noopener noreferrer"><svg class="icon"[\s\S]*?<span>ABC-1 · First issue<\/span><\/a>/,
    );
    expect(attached).toMatch(
      new RegExp(
        `<details class="linear-url-edit" data-focus-on-open="true"><summary class="btn">Edit</summary><label>Linear issue URL<input type="text" name="linear_url" value="${issueUrl("ABC-1")}"`,
      ),
    );
  });

  test("a rejected edit that typed another URL comes back with the URL field open", async () => {
    const { h, todo, edit } = setupLinear();
    await h.services.todos.attachIssue(todo.id, issueUrl("ABC-1"));
    const url = "https://linear.app/acme/project/roadmap-abc123";
    const fragment = await (await edit({ linear_url: url })).text();
    expect(fragment).toContain('<details class="linear-url-edit" open=""');
    expect(fragment).toContain(`value="${url}"`);
  });

  test("pasting an issue URL attaches it; the list comes back with the chip", async () => {
    const { h, projectId, todo, edit } = setupLinear();
    const res = await edit({ linear_url: issueUrl("ABC-1") });
    expect(res.status).toBe(200);
    expect(res.headers.get("hx-retarget")).toBe("#todo-list");
    expect(res.headers.get("hx-reswap")).toBe("outerHTML");
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(itemOf(fragment, todo.id)).toContain("ABC-1 · In Progress · Ada");
    expect(h.services.todos.get(todo.id).linearIssue?.identifier).toBe("ABC-1");
    expect(h.services.todos.get(todo.id).projectId).toBe(projectId);
  });

  test("another URL replaces the issue; an empty field detaches it", async () => {
    const { h, todo, edit } = setupLinear();
    await edit({ linear_url: issueUrl("ABC-1") });

    const replaced = await (await edit({ linear_url: issueUrl("ABC-2") })).text();
    expect(itemOf(replaced, todo.id)).toContain("ABC-2 · Todo · Unassigned");
    expect(h.services.todos.get(todo.id).linearIssue?.identifier).toBe("ABC-2");

    const res = await edit({ linear_url: "  " });
    expect(res.status).toBe(200);
    expect(itemOf(await res.text(), todo.id)).not.toContain('class="linear-issue"');
    expect(h.services.todos.get(todo.id).linearIssue).toBeNull();
  });

  test("saving the same URL again or leaving the field out keeps the issue", async () => {
    const { h, todo, edit } = setupLinear();
    await edit({ linear_url: issueUrl("ABC-1") });
    expect((await edit({ linear_url: issueUrl("ABC-1") })).status).toBe(200);
    await h.htmxPost(`/todos/${todo.id}`, { title: "Renamed", details: "" });
    expect(h.services.todos.get(todo.id)).toMatchObject({
      title: "Renamed",
      linearIssue: { identifier: "ABC-1" },
    });
  });

  test.each([
    [
      "https://linear.app/acme/project/roadmap-abc123",
      "Only Linear issue URLs can be attached to a todo",
    ],
    ["https://example.com/issue/ABC-1", "URL must be a Linear issue URL"],
  ])(
    "%p returns 422 with the edit form open, the message and the typed URL",
    async (url, message) => {
      const { h, todo, edit } = setupLinear();
      const res = await edit({ linear_url: url });
      expect(res.status).toBe(422);
      const fragment = await res.text();
      expect(fragment).toStartWith(`<li id="todo-${todo.id}"`);
      expect(fragment).toContain(message);
      expect(fragment).toContain('<details open="" class="todo-edit"');
      expect(fragment).toContain(`value="${url}"`);
      expect(h.services.todos.get(todo.id).linearIssue).toBeNull();
    },
  );

  test("an issue attached to another todo returns 409 naming that todo and project", async () => {
    const { h, projectId, edit } = setupLinear();
    const other = h.services.todos.create(projectId, { title: "Owner" });
    await h.services.todos.attachIssue(other.id, issueUrl("ABC-1"));
    const res = await edit({ linear_url: issueUrl("ABC-1") });
    expect(res.status).toBe(409);
    const fragment = await res.text();
    expect(fragment).toContain("ABC-1 is already attached to “Owner” in Project");
    expect(fragment).toContain('<details open="" class="todo-edit"');
  });

  test("choosing another project moves the todo; it leaves this page's list and the counts update", async () => {
    const { h, projectId, todo, edit } = setupLinear();
    h.services.todos.create(projectId, { title: "Stays" });
    const res = await edit({ project_id: "inbox" });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(titlesIn(fragment, "open")).toEqual(["Stays"]);
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
    expect(h.services.todos.get(todo.id).projectId).toBe("inbox");
    expect(titlesIn(await (await h.get("/projects/inbox")).text(), "open")).toEqual(["Tracked"]);
  });

  test("an unknown project → 404 and the todo stays", async () => {
    const { h, projectId, todo, edit } = setupLinear();
    expect((await edit({ project_id: "nope" })).status).toBe(404);
    expect(h.services.todos.get(todo.id).projectId).toBe(projectId);
  });

  test("from the dashboard a save re-renders the dashboard", async () => {
    const { todo, edit } = setupLinear();
    const res = await edit({ project_id: "inbox", view: "dashboard", projects: "" });
    expect(res.status).toBe(200);
    expect(res.headers.get("hx-retarget")).toBe("#dashboard");
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(itemOf(fragment, todo.id)).toMatch(/<a class="project-chip"[^>]*>Unassigned<\/a>/);
  });

  test("a plain form save redirects to the page the todo was on", async () => {
    const { h, projectId, todo } = setupLinear();
    const res = await h.post(`/todos/${todo.id}`, {
      title: "Tracked",
      details: "",
      project_id: "inbox",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
    expect(h.services.todos.get(todo.id).projectId).toBe("inbox");
  });
});
