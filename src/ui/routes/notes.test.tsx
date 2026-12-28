import { describe, expect, test } from "bun:test";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Note titles linked from the notes list, in display order. */
function noteTitles(html: string): string[] {
  return [...html.matchAll(/<a href="\/notes\/[^"]+">([^<]*)<\/a>/g)].map((m) => m[1] ?? "");
}

/** The `value` of the meeting date input in `html` (first form). */
function meetingDateValue(html: string): string | undefined {
  return /<input type="date" name="meeting_date"[^>]*value="([^"]*)"/.exec(html)?.[1];
}

function setup(): { h: WebHarness; projectId: string } {
  const h = createWebHarness();
  const projectId = h.services.projects.create({ name: "Project" }).id;
  return { h, projectId };
}

const note = (overrides: Record<string, string> = {}) => ({
  kind: "note",
  title: "Kickoff",
  body: "We agreed on scope.",
  meeting_date: "",
  ...overrides,
});

describe("add note (POST /projects/:id/notes)", () => {
  test("AC-6.1: htmx add returns the notes section, each row the date then the title, no Note badge", async () => {
    const { h, projectId } = setup();
    await h.htmxPost(`/projects/${projectId}/notes`, note({ title: "First" }));
    const res = await h.htmxPost(`/projects/${projectId}/notes`, note({ title: "Second" }));
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).not.toContain("<html");
    expect(fragment).toStartWith('<section id="notes"');
    expect(noteTitles(fragment)).toEqual(["Second", "First"]);
    expect(fragment).toMatch(
      /<span class="note-date">2026-01-15<\/span>\s*<a href="\/notes\/[^"]+">Second<\/a>/,
    );
    expect(fragment).not.toContain('class="note-kind"');
    expect(h.services.notes.list(projectId)).toHaveLength(2);
  });

  test("AC-6.1: notes are listed by date, newest first; a transcript is dated by its meeting", async () => {
    const { h, projectId } = setup();
    h.services.notes.create(projectId, { kind: "note", title: "Plain note today", body: "x" });
    h.services.notes.create(projectId, {
      kind: "transcript",
      title: "Old meeting",
      body: "y",
      meetingDate: "2026-01-02",
    });
    h.services.notes.create(projectId, {
      kind: "transcript",
      title: "Upcoming review",
      body: "z",
      meetingDate: "2026-01-20",
    });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(noteTitles(html)).toEqual(["Upcoming review", "Plain note today", "Old meeting"]);
    expect(html).toMatch(
      /<span class="note-date">2026-01-02<\/span>\s*<a href="\/notes\/[^"]+">Old meeting<\/a>/,
    );
  });

  test("the project page shows the notes section with an add form that swaps the section", async () => {
    const { h, projectId } = setup();
    h.services.notes.create(projectId, { kind: "transcript", title: "Standup", body: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/projects/${projectId}/notes" hx-target="#notes" hx-swap="outerHTML"`,
    );
    expect(html).toContain('<select name="kind"');
    expect(html).toContain("Meeting date (transcripts only)");
    expect(noteTitles(html)).toEqual(["Standup"]);
    expect(html).toMatch(/>Standup<\/a>\s*<span class="note-kind">Transcript<\/span>/);
  });

  test("a plain note's own page has no Note badge; a transcript's page keeps its Transcript badge", async () => {
    const { h, projectId } = setup();
    const plain = h.services.notes.create(projectId, { kind: "note", title: "Idea", body: "x" });
    const transcript = h.services.notes.create(projectId, {
      kind: "transcript",
      title: "Standup",
      body: "y",
    });
    expect(await (await h.get(`/notes/${plain.id}`)).text()).not.toContain('class="note-kind"');
    expect(await (await h.get(`/notes/${transcript.id}`)).text()).toContain(
      '<span class="note-kind">Transcript</span>',
    );
  });

  test("AC-6.7: the meeting date defaults to the clock's current date", async () => {
    const { h, projectId } = setup();
    expect(meetingDateValue(await (await h.get(`/projects/${projectId}`)).text())).toBe(
      "2026-01-15",
    );
    h.clock.advance(DAY_MS);
    expect(meetingDateValue(await (await h.get(`/projects/${projectId}`)).text())).toBe(
      "2026-01-16",
    );
  });

  test("AC-6.7: the default meeting date is the machine's local calendar date, not the UTC date", async () => {
    const { h, projectId } = setup();
    const originalTz = process.env.TZ;
    try {
      // 23:30 UTC on the 20th is already the 21st in Sweden (UTC+1 in November).
      h.clock.advance(Date.parse("2026-11-20T23:30:00Z") - h.clock.now().getTime());
      process.env.TZ = "Europe/Stockholm";
      expect(meetingDateValue(await (await h.get(`/projects/${projectId}`)).text())).toBe(
        "2026-11-21",
      );
      process.env.TZ = "America/Los_Angeles";
      expect(meetingDateValue(await (await h.get(`/projects/${projectId}`)).text())).toBe(
        "2026-11-20",
      );
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });

  test("AC-6.7: a transcript saved with meeting date 2026-11-20 shows that date", async () => {
    const { h, projectId } = setup();
    const res = await h.htmxPost(
      `/projects/${projectId}/notes`,
      note({ kind: "transcript", title: "Weekly", meeting_date: "2026-11-20" }),
    );
    const fragment = await res.text();
    expect(fragment).toMatch(
      /<span class="note-date">2026-11-20<\/span>\s*<a href="\/notes\/[^"]+">Weekly<\/a>/,
    );
    expect(h.services.notes.list(projectId)[0]?.meetingDate).toBe("2026-11-20");
  });

  test("AC-6.7: a transcript saved with the default date keeps the current date", async () => {
    const { h, projectId } = setup();
    const page = await (await h.get(`/projects/${projectId}`)).text();
    await h.htmxPost(
      `/projects/${projectId}/notes`,
      note({ kind: "transcript", meeting_date: meetingDateValue(page) ?? "" }),
    );
    expect(h.services.notes.list(projectId)[0]?.meetingDate).toBe("2026-01-15");
  });

  test("AC-6.7: a transcript with the date cleared is saved without a date", async () => {
    const { h, projectId } = setup();
    const fragment = await (
      await h.htmxPost(`/projects/${projectId}/notes`, note({ kind: "transcript" }))
    ).text();
    expect(h.services.notes.list(projectId)[0]?.meetingDate).toBeNull();
    expect(fragment).not.toContain('class="meeting-date"');
  });

  test("AC-6.8: a date submitted with kind note is ignored, not stored or shown", async () => {
    const { h, projectId } = setup();
    const res = await h.htmxPost(
      `/projects/${projectId}/notes`,
      note({ kind: "note", meeting_date: "2026-01-15" }),
    );
    expect(res.status).toBe(200);
    expect(h.services.notes.list(projectId)[0]?.meetingDate).toBeNull();
    expect(await res.text()).not.toContain('class="meeting-date"');
  });

  test.each([
    ["title", { title: "" }, "Title is required"],
    ["title", { title: "  \n " }, "Title is required"],
    ["body", { body: "" }, "Body is required"],
    ["body", { body: " \n\t" }, "Body is required"],
  ])(
    "AC-6.3: an empty %s saves nothing and names the field",
    async (_field, overrides, message) => {
      const { h, projectId } = setup();
      const res = await h.htmxPost(
        `/projects/${projectId}/notes`,
        note({ title: "Kept title", body: "Kept body", ...overrides }),
      );
      expect(res.status).toBe(422);
      const fragment = await res.text();
      expect(fragment).toStartWith('<section id="notes"');
      expect(fragment).toContain(message);
      expect(h.services.notes.list(projectId)).toHaveLength(0);
    },
  );

  test("a rejected form keeps what was typed", async () => {
    const { h, projectId } = setup();
    const fragment = await (
      await h.htmxPost(
        `/projects/${projectId}/notes`,
        note({ kind: "transcript", title: "", body: "Keep me", meeting_date: "2026-11-20" }),
      )
    ).text();
    expect(fragment).toContain("Keep me</textarea>");
    expect(fragment).toContain('<option value="transcript" selected="">');
    expect(meetingDateValue(fragment)).toBe("2026-11-20");
  });

  test("plain form add redirects to the project page", async () => {
    const { h, projectId } = setup();
    const res = await h.post(`/projects/${projectId}/notes`, note());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
    expect(h.services.notes.list(projectId)).toHaveLength(1);
  });

  test("unknown project → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/projects/nope/notes", note())).status).toBe(404);
  });
});

describe("note page (GET /notes/:id)", () => {
  test("AC-6.2: a 300,000-character transcript saves and its page shows the full text with line breaks", async () => {
    const { h, projectId } = setup();
    const line = "Speaker A: we should ship on Friday.\n";
    const body = line.repeat(Math.ceil(300_000 / line.length)).slice(0, 300_000);
    const res = await h.htmxPost(
      `/projects/${projectId}/notes`,
      note({ kind: "transcript", title: "Long call", body }),
    );
    expect(res.status).toBe(200);
    const [saved] = h.services.notes.list(projectId);
    if (saved === undefined) throw new Error("note not saved");

    const page = await (await h.get(`/notes/${saved.id}`)).text();
    expect(page).toContain(`<div class="note-body markdown"><p>${body.split("\n").join("<br>")}`);
    expect(page).toContain(`<a href="/projects/${projectId}">`);
  });

  test("AC-6.6: a script in title or body is shown literally", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, {
      kind: "note",
      title: "<b>bold</b>",
      body: "<script>alert(1)</script>",
    });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).not.toContain("<script>alert(1)</script>");
    expect(page).not.toContain("<b>bold</b>");
    const projectPage = await (await h.get(`/projects/${projectId}`)).text();
    expect(projectPage).toContain("&lt;b&gt;bold&lt;/b&gt;");
    expect(projectPage).not.toContain("<b>bold</b>");
  });

  test("the note page renders the body as Markdown", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, {
      kind: "note",
      title: "Plan",
      body: "## Next\n\n- **Ship** it\n- [docs](https://example.com)",
    });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).toContain("<h2>Next</h2>");
    expect(page).toContain("<li><strong>Ship</strong> it</li>");
    expect(page).toContain('<a href="https://example.com">docs</a>');
  });

  test("AC-6.7: a transcript's page shows its meeting date", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, {
      kind: "transcript",
      title: "Weekly",
      body: "x",
      meetingDate: "2026-11-20",
    });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).toContain('<p class="meeting-date">Meeting date: 2026-11-20</p>');
    expect(meetingDateValue(page)).toBe("2026-11-20");
  });

  test("AC-6.8: a note of kind note shows no meeting date and its edit form has none", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "N", body: "x" });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).not.toContain('class="meeting-date"');
    expect(meetingDateValue(page)).toBe("");
  });

  test("unknown note → 404", async () => {
    const { h } = setup();
    expect((await h.get("/notes/nope")).status).toBe(404);
  });
});

describe("edit note (POST /notes/:id)", () => {
  test("AC-6.4: the note page has an inline edit form; saving shows the new title, body and kind", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "Old", body: "a" });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).toContain("<summary>Edit note</summary>");
    expect(page).toContain(`action="/notes/${created.id}"`);

    const res = await h.post(`/notes/${created.id}`, {
      kind: "transcript",
      title: "New",
      body: "line 1\nline 2",
      meeting_date: "2026-11-20",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/notes/${created.id}`);

    const after = await (await h.get(`/notes/${created.id}`)).text();
    expect(after).toContain("<h1>New</h1>");
    expect(after).toContain('<div class="note-body markdown"><p>line 1<br>line 2</p>');
    expect(after).toContain("Transcript");
    expect(after).toContain("Meeting date: 2026-11-20");
    expect(noteTitles(await (await h.get(`/projects/${projectId}`)).text())).toEqual(["New"]);
  });

  test("AC-6.8: changing a transcript's kind to note removes its meeting date", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, {
      kind: "transcript",
      title: "T",
      body: "x",
      meetingDate: "2026-11-20",
    });
    const res = await h.post(`/notes/${created.id}`, {
      kind: "note",
      title: "T",
      body: "x",
      meeting_date: "2026-11-20",
    });
    expect(res.status).toBe(303);
    expect(h.services.notes.get(created.id).meetingDate).toBeNull();
    expect(await (await h.get(`/notes/${created.id}`)).text()).not.toContain(
      'class="meeting-date"',
    );
  });

  test("AC-6.7: clearing a transcript's date in the edit form removes it", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, {
      kind: "transcript",
      title: "T",
      body: "x",
      meetingDate: "2026-11-20",
    });
    await h.post(`/notes/${created.id}`, { kind: "transcript", title: "T", body: "x" });
    expect(h.services.notes.get(created.id).meetingDate).toBeNull();
  });

  test("an empty title returns 422 with the edit form open and the message; nothing changes", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "Old", body: "a" });
    const res = await h.post(`/notes/${created.id}`, { kind: "note", title: " ", body: "b" });
    expect(res.status).toBe(422);
    const page = await res.text();
    expect(page).toContain("<details open");
    expect(page).toContain("Title is required");
    expect(page).toContain("<h1>Old</h1>");
    expect(h.services.notes.get(created.id).body).toBe("a");
  });

  test("unknown note → 404", async () => {
    const { h } = setup();
    expect((await h.post("/notes/nope", note())).status).toBe(404);
  });
});

describe("delete note (POST /notes/:id/delete)", () => {
  test("AC-6.5: list delete buttons ask for confirmation and swap the notes section", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "Gone", body: "x" });
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toMatch(
      new RegExp(
        `hx-post="/notes/${created.id}/delete" hx-target="#notes" hx-swap="outerHTML" hx-confirm="[^"]*Gone`,
      ),
    );
  });

  test("AC-6.5: htmx delete returns the section without the note, and the overview no longer has it", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "Gone", body: "x" });
    h.services.notes.create(projectId, { kind: "note", title: "Kept", body: "x" });
    const res = await h.htmxPost(`/notes/${created.id}/delete`);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="notes"');
    expect(noteTitles(fragment)).toEqual(["Kept"]);
    expect((await h.services.overview.get(projectId)).notes.map((n) => n.title)).toEqual(["Kept"]);
    expect((await h.get(`/notes/${created.id}`)).status).toBe(404);
  });

  test("AC-6.5: the note page's delete button confirms and then returns to the project", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "Gone", body: "x" });
    const page = await (await h.get(`/notes/${created.id}`)).text();
    expect(page).toMatch(
      new RegExp(`hx-post="/notes/${created.id}/delete" hx-vals="[^"]*" hx-confirm="[^"]*Gone`),
    );
    const res = await h.htmxPost(`/notes/${created.id}/delete`, { return_to: "project" });
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Redirect")).toBe(`/projects/${projectId}`);
    expect(h.services.notes.list(projectId)).toHaveLength(0);
  });

  test("plain form delete redirects to the project page", async () => {
    const { h, projectId } = setup();
    const created = h.services.notes.create(projectId, { kind: "note", title: "x", body: "x" });
    const res = await h.post(`/notes/${created.id}/delete`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown note → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/notes/nope/delete")).status).toBe(404);
  });
});
