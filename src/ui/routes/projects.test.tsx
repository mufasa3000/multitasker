import { describe, expect, test } from "bun:test";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

/** Name of every project in the sidebar list, in display order. */
function listedProjectNames(html: string): string[] {
  const list = /<ul id="project-list"[^>]*>([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? "";
  return [...list.matchAll(/<span class="nav-name">([^<]*)<\/span>/g)].map((m) => m[1] ?? "");
}

async function createProject(h: WebHarness, name: string, description = ""): Promise<string> {
  const res = await h.post("/projects", { name, description });
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  expect(location).toMatch(/^\/projects\/[^/]+$/);
  return location.slice("/projects/".length);
}

describe("project list (GET /)", () => {
  test("shows an empty list and the create form", async () => {
    const h = createWebHarness();
    const res = await h.get("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<html");
    expect(html).toContain('action="/projects"');
    expect(html).toContain('name="name"');
    expect(html).toContain('name="description"');
  });

  test("AC-1.7: lists projects alphabetically, case-insensitive, each with its open-todo count", async () => {
    const h = createWebHarness();
    const beta = await createProject(h, "beta");
    await createProject(h, "Alpha");
    await createProject(h, "gamma");
    h.services.todos.create(beta, { title: "one" });
    h.services.todos.create(beta, { title: "two" });
    const done = h.services.todos.create(beta, { title: "three" });
    h.services.todos.toggle(done.id);

    const html = await (await h.get("/")).text();
    expect(listedProjectNames(html)).toEqual(["Alpha", "beta", "gamma"]);
    expect(html).toContain('title="2 open"');
    expect(html).toContain('title="0 open"');
  });

  test("AC-15.1: the sidebar shows the total open count and each project's high-priority count", async () => {
    const h = createWebHarness();
    const alpha = await createProject(h, "Alpha");
    const beta = await createProject(h, "Beta");
    h.services.todos.create(alpha, { title: "urgent", priority: "high" });
    h.services.todos.create(alpha, { title: "normal" });
    h.services.todos.create(beta, { title: "later", priority: "low" });

    for (const path of ["/", `/projects/${beta}`]) {
      const html = await (await h.get(path)).text();
      expect(html).toMatch(
        /<a href="\/" class="nav-item[^"]*"[^>]*>[\s\S]*?Dashboard[\s\S]*?title="3 open"/,
      );
      const alphaItem =
        new RegExp(`<a href="/projects/${alpha}"[\\s\\S]*?</a>`).exec(html)?.[0] ?? "";
      expect(alphaItem).toContain('title="1 high priority"');
      const betaItem =
        new RegExp(`<a href="/projects/${beta}"[\\s\\S]*?</a>`).exec(html)?.[0] ?? "";
      expect(betaItem).not.toContain("high priority");
    }
  });

  test("Unassigned is pinned right under Dashboard with its counts, and not repeated under Projects", async () => {
    const h = createWebHarness();
    await createProject(h, "Alpha");
    h.services.todos.create("inbox", { title: "triage me", priority: "high" });
    h.services.todos.create("inbox", { title: "and me" });

    for (const path of ["/", "/projects/inbox"]) {
      const html = await (await h.get(path)).text();
      const nav = /<nav id="sidebar-nav"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
      const links = [...nav.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
      expect(links.slice(0, 2)).toEqual(["/", "/projects/inbox"]);
      const inbox = /<a href="\/projects\/inbox"[\s\S]*?<\/a>/.exec(nav)?.[0] ?? "";
      expect(inbox).toContain("Unassigned");
      expect(inbox).toContain('title="2 open"');
      expect(inbox).toContain('title="1 high priority"');
      expect(nav.indexOf("/projects/inbox")).toBeLessThan(nav.indexOf("Projects</h2>"));
      expect(listedProjectNames(html)).toEqual(["Alpha"]);
    }
    const inboxPage = await (await h.get("/projects/inbox")).text();
    expect(inboxPage).toMatch(
      /<a href="\/projects\/inbox" class="nav-item is-active" aria-current="page"/,
    );
  });

  test("with only the inbox, the Projects list says there are none yet and the new-project form is open", async () => {
    const h = createWebHarness();
    const html = await (await h.get("/")).text();
    expect(html).toContain("No projects yet.");
    expect(html).toMatch(/<details class="new-project" open=""/);
  });

  test("AC-15.3: every page offers the new-project form in the sidebar", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Alpha");
    const html = await (await h.get(`/projects/${id}`)).text();
    expect(html).toMatch(/<details class="new-project"[\s\S]*?action="\/projects"/);
  });
});

describe("create project (POST /projects)", () => {
  test("AC-1.1: creates the project, redirects to it, and it appears in the list with an empty todo list", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Website relaunch");

    expect(listedProjectNames(await (await h.get("/")).text())).toEqual(["Website relaunch"]);

    const page = await h.get(`/projects/${id}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<h1>Website relaunch</h1>");
    expect(html).toContain("No open todos");
    expect(html).toContain("No done todos");
  });

  test.each(["", "   "])(
    "AC-1.2: name %p saves nothing and the form shows 'Name is required'",
    async (name) => {
      const h = createWebHarness();
      const res = await h.post("/projects", { name, description: "kept text" });
      expect(res.status).toBe(422);
      const html = await res.text();
      expect(html).toContain("Name is required");
      expect(html).toContain('action="/projects"');
      expect(html).toContain("kept text");
      expect(h.services.projects.list().filter((p) => !p.isInbox)).toHaveLength(0);
    },
  );

  test("AC-1.3: a duplicate name in another case saves nothing and says it already exists", async () => {
    const h = createWebHarness();
    await createProject(h, "Website relaunch");
    const res = await h.post("/projects", { name: "website relaunch", description: "" });
    expect(res.status).toBe(409);
    const html = await res.text();
    expect(html).toContain("A project with that name already exists");
    expect(html).toContain('value="website relaunch"');
    expect(h.services.projects.list().filter((p) => !p.isInbox)).toHaveLength(1);
  });

  test("project text is displayed literally (escaped)", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "<script>alert(1)</script>", "<b>bold</b>");
    const list = await (await h.get("/")).text();
    const page = await (await h.get(`/projects/${id}`)).text();
    for (const html of [list, page]) {
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    }
    expect(page).not.toContain("<b>bold</b>");
    expect(page).toContain("&lt;b&gt;bold&lt;/b&gt;");
  });
});

describe("project page (GET /projects/:id)", () => {
  test("has sections for todos, notes, files and links, and no project-level Linear section", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Shell");
    const html = await (await h.get(`/projects/${id}`)).text();
    expect(html).toContain('<section id="todos"');
    expect(html).toContain('<section id="notes"');
    expect(html).toContain('<section id="files"');
    expect(html).toContain('<section id="links"');
    expect(html).not.toContain('id="linear"');
    expect(html).not.toContain(`/projects/${id}/linear`);
  });

  test("shows the description with line breaks preserved", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Described", "line one\nline two");
    const html = await (await h.get(`/projects/${id}`)).text();
    expect(html).toContain('<p class="text">line one\nline two</p>');
    expect(html).toContain("white-space: pre-wrap");
  });

  test("unknown project → 404", async () => {
    const h = createWebHarness();
    const res = await h.get("/projects/nope");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("No project with ID &quot;nope&quot;");
  });
});

describe("edit project (POST /projects/:id)", () => {
  test("AC-1.4: htmx edit returns the header fragment and list and page show the new values", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Old name", "old description");
    const res = await h.htmxPost(`/projects/${id}`, {
      name: "New name",
      description: "new description",
    });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toContain('id="project-header"');
    expect(fragment).toContain("<h1>New name</h1>");
    expect(fragment).toContain("new description");

    const list = await (await h.get("/")).text();
    expect(listedProjectNames(list)).toEqual(["New name"]);
    const page = await (await h.get(`/projects/${id}`)).text();
    expect(page).toContain("<h1>New name</h1>");
    expect(page).toContain("new description");
  });

  test("plain form edit redirects back to the project page", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Old name");
    const res = await h.post(`/projects/${id}`, { name: "New name", description: "" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${id}`);
    expect(h.services.projects.get(id).name).toBe("New name");
  });

  test("an empty name returns 422 with the edit form open and the message; nothing changes", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Keep me");
    const res = await h.htmxPost(`/projects/${id}`, { name: "  ", description: "x" });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toContain('id="project-header"');
    expect(fragment).toContain("Name is required");
    expect(fragment).toContain("<details open");
    expect(h.services.projects.get(id).name).toBe("Keep me");
  });

  test("renaming to another project's name (any case) returns 409", async () => {
    const h = createWebHarness();
    await createProject(h, "Taken");
    const id = await createProject(h, "Mine");
    const res = await h.htmxPost(`/projects/${id}`, { name: "TAKEN", description: "" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("A project with that name already exists");
    expect(h.services.projects.get(id).name).toBe("Mine");
  });
});

describe("delete project (POST /projects/:id/delete)", () => {
  test("AC-1.6: the delete button asks for confirmation before any request is sent", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Careful");
    const html = await (await h.get(`/projects/${id}`)).text();
    expect(html).toMatch(new RegExp(`hx-post="/projects/${id}/delete"[^>]*hx-confirm="[^"]+"`));
  });

  test("AC-1.5: htmx delete removes the project and its todos and stored files, then redirects home", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Doomed");
    h.services.todos.create(id, { title: "a todo" });
    const stored = await h.fileStore.save(new TextEncoder().encode("bytes"));
    h.db
      .query(
        `INSERT INTO files (id, project_id, original_name, media_type, size_bytes, sha256,
           description, storage_key, created_at, updated_at)
         VALUES ('f1', ?, 'a.txt', 'text/plain', ?, ?, 'desc', ?, 'now', 'now')`,
      )
      .run(id, stored.sizeBytes, stored.sha256, stored.storageKey);

    const res = await h.htmxPost(`/projects/${id}/delete`);
    expect(res.status).toBe(200);
    expect(res.headers.get("hx-redirect")).toBe("/");

    expect(listedProjectNames(await (await h.get("/")).text())).toEqual([]);
    expect((await h.get(`/projects/${id}`)).status).toBe(404);
    expect(() => h.services.todos.list(id)).toThrow("No project");
    expect(await h.fileStore.exists(stored.storageKey)).toBe(false);
  });

  test("plain form delete redirects home with 303", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Doomed");
    const res = await h.post(`/projects/${id}/delete`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(h.services.projects.list().filter((p) => !p.isInbox)).toHaveLength(0);
  });

  test("unknown project → 404", async () => {
    const h = createWebHarness();
    expect((await h.htmxPost("/projects/nope/delete")).status).toBe(404);
  });
});

describe("the Unassigned inbox page (GET /projects/inbox)", () => {
  test("shows its todos and no edit or delete buttons, notes, files or links", async () => {
    const h = createWebHarness();
    h.services.todos.create("inbox", { title: "Loose end" });
    const res = await h.get("/projects/inbox");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>Unassigned</h1>");
    expect(html).toContain('<section id="todos"');
    expect(html).toContain("Loose end");
    expect(html).not.toContain("Edit project");
    expect(html).not.toContain('hx-post="/projects/inbox"');
    expect(html).not.toContain("/projects/inbox/delete");
    for (const section of ["notes", "files", "links"]) {
      expect(html).not.toContain(`<section id="${section}"`);
    }
  });

  test("renaming or deleting it anyway is refused with the message, and it stays", async () => {
    const h = createWebHarness();
    const rename = await h.htmxPost("/projects/inbox", { name: "Renamed", description: "" });
    expect(rename.status).toBe(422);
    const header = await rename.text();
    expect(header).toStartWith('<header id="project-header"');
    expect(header).toContain("The Unassigned project can&#39;t be renamed or deleted");
    expect(header).not.toContain("Edit project");

    const remove = await h.htmxPost("/projects/inbox/delete");
    expect(remove.status).toBe(422);
    expect(await remove.text()).toContain("The Unassigned project can&#39;t be renamed or deleted");
    expect(h.services.projects.inbox().name).toBe("Unassigned");
  });

  test("other project pages keep their edit and delete buttons and side sections", async () => {
    const h = createWebHarness();
    const id = await createProject(h, "Normal");
    const html = await (await h.get(`/projects/${id}`)).text();
    expect(html).toContain("Edit project");
    expect(html).toContain(`/projects/${id}/delete`);
    expect(html).toContain('<section id="notes"');
  });
});
