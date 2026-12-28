import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

const MB = 1024 * 1024;

/** Filenames linked from the files list, in display order. */
function fileNames(html: string): string[] {
  return [...html.matchAll(/<a href="\/files\/[^"]+\/download">([^<]*)<\/a>/g)].map(
    (m) => m[1] ?? "",
  );
}

function setup(options: { uploadLimitMb?: number } = {}): { h: WebHarness; projectId: string } {
  const h = createWebHarness(options);
  const projectId = h.services.projects.create({ name: "Project" }).id;
  return { h, projectId };
}

/** Deterministic non-trivial bytes. */
function bytesOf(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) % 256;
  return bytes;
}

const storedFiles = (h: WebHarness): string[] =>
  existsSync(h.config.filesDir) ? readdirSync(h.config.filesDir) : [];

async function uploadOne(h: WebHarness, projectId: string, name = "notes.txt") {
  return h.services.files.upload(projectId, {
    originalName: name,
    mediaType: "text/plain",
    bytes: new TextEncoder().encode("hello"),
    description: "Some notes",
  });
}

describe("upload file (POST /projects/:id/files)", () => {
  test("the project page has a multipart upload form posting to the project's files", async () => {
    const { h, projectId } = setup();
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain('<section id="files"');
    expect(html).toContain(
      `<form method="post" action="/projects/${projectId}/files" enctype="multipart/form-data"`,
    );
    expect(html).toContain('<input type="file" name="file"');
    expect(html).toContain('name="description"');
  });

  test("AC-7.1: a 2 MB PDF appears with filename, size, upload time and description", async () => {
    const { h, projectId } = setup();
    const res = await h.postMultipart(`/projects/${projectId}/files`, {
      file: new File([bytesOf(2 * MB)], "SOW signed.pdf", { type: "application/pdf" }),
      description: "Signed SOW, scope and dates",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);

    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(fileNames(html)).toEqual(["SOW signed.pdf"]);
    expect(html).toContain("2.0 MB");
    expect(html).toContain('<time datetime="2026-01-15T09:00:00.000Z">2026-01-15 09:00 UTC</time>');
    expect(html).toContain("Signed SOW, scope and dates");
    const [saved] = h.services.files.list(projectId);
    expect(saved?.mediaType).toBe("application/pdf");
    expect(saved?.sizeBytes).toBe(2 * MB);
  });

  test("htmx upload returns the files section, newest first", async () => {
    const { h, projectId } = setup();
    await uploadOne(h, projectId, "older.txt");
    const res = await h.htmxPostMultipart(`/projects/${projectId}/files`, {
      file: new File(["x"], "newer.txt", { type: "text/plain" }),
      description: "d",
    });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="files"');
    expect(fileNames(fragment)).toEqual(["newer.txt", "older.txt"]);
  });

  test.each(["", "   \n"])(
    "AC-7.2: description %p saves nothing and says 'Description is required'",
    async (description) => {
      const { h, projectId } = setup();
      const res = await h.postMultipart(`/projects/${projectId}/files`, {
        file: new File(["data"], "a.txt", { type: "text/plain" }),
        description,
      });
      expect(res.status).toBe(422);
      const page = await res.text();
      expect(page).toContain("<html");
      expect(page).toContain('<section id="files"');
      expect(page).toContain("Description is required");
      expect(h.services.files.list(projectId)).toHaveLength(0);
      expect(storedFiles(h)).toEqual([]);
    },
  );

  test("AC-7.2: htmx upload without description returns the section fragment with the message", async () => {
    const { h, projectId } = setup();
    const res = await h.htmxPostMultipart(`/projects/${projectId}/files`, {
      file: new File(["data"], "a.txt"),
      description: " ",
    });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="files"');
    expect(fragment).toContain("Description is required");
  });

  test("AC-7.3: with the 25 MB limit, a 30 MB upload saves nothing and states the 25 MB limit", async () => {
    const { h, projectId } = setup();
    expect(h.config.uploadLimitBytes).toBe(25 * MB);
    const res = await h.postMultipart(`/projects/${projectId}/files`, {
      file: new File([new Uint8Array(30 * MB)], "big.bin"),
      description: "Too big",
    });
    expect(res.status).toBe(413);
    expect(await res.text()).toContain("25 MB");
    expect(h.services.files.list(projectId)).toHaveLength(0);
    expect(storedFiles(h)).toEqual([]);
  });

  test("AC-7.3: a file just over the limit is rejected by the upload with the limit and the form kept", async () => {
    const { h, projectId } = setup({ uploadLimitMb: 1 });
    const res = await h.postMultipart(`/projects/${projectId}/files`, {
      file: new File([new Uint8Array(MB + 1)], "big.bin"),
      description: "Slightly too big",
    });
    expect(res.status).toBe(413);
    const page = await res.text();
    expect(page).toContain('<section id="files"');
    expect(page).toContain("1 MB limit");
    expect(page).toContain("Slightly too big</textarea>");
    expect(h.services.files.list(projectId)).toHaveLength(0);
  });

  test("AC-7.4: an empty (0-byte) file saves nothing and says the file is empty", async () => {
    const { h, projectId } = setup();
    const res = await h.postMultipart(`/projects/${projectId}/files`, {
      file: new File([], "empty.txt"),
      description: "Nothing here",
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("File is empty");
    expect(h.services.files.list(projectId)).toHaveLength(0);
    expect(storedFiles(h)).toEqual([]);
  });

  test("a submission without any file part is treated as an empty file", async () => {
    const { h, projectId } = setup();
    const res = await h.postMultipart(`/projects/${projectId}/files`, { description: "d" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("File is empty");
  });

  test("unknown project → 404", async () => {
    const { h } = setup();
    const res = await h.postMultipart("/projects/nope/files", {
      file: new File(["x"], "a.txt"),
      description: "d",
    });
    expect(res.status).toBe(404);
  });
});

describe("download file (GET /files/:id/download)", () => {
  test("AC-7.5: the downloaded bytes are identical and use the original filename", async () => {
    const { h, projectId } = setup();
    const bytes = bytesOf(300_000);
    await h.postMultipart(`/projects/${projectId}/files`, {
      file: new File([bytes], "résumé (final) 100%.pdf", { type: "application/pdf" }),
      description: "CV",
    });
    const [saved] = h.services.files.list(projectId);
    if (saved === undefined) throw new Error("upload failed");

    const res = await h.get(`/files/${saved.id}/download`);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9%20%28final%29%20100%25.pdf",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test.each([
    ["page.html", "text/html", "<html><script>alert(1)</script></html>"],
    ["image.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'],
  ])(
    "AC-7.8: an uploaded %s is delivered as a download, never rendered",
    async (name, type, content) => {
      const { h, projectId } = setup();
      await h.postMultipart(`/projects/${projectId}/files`, {
        file: new File([content], name, { type }),
        description: "Untrusted markup",
      });
      const [saved] = h.services.files.list(projectId);
      if (saved === undefined) throw new Error("upload failed");

      const res = await h.get(`/files/${saved.id}/download`);
      expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(res.headers.get("Content-Disposition")).toStartWith("attachment;");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(await res.text()).toBe(content);

      const page = await (await h.get(`/projects/${projectId}`)).text();
      expect(page).toContain(`<a href="/files/${saved.id}/download">${name}</a>`);
      expect(page).not.toContain(content);
      expect(page).not.toMatch(/<(iframe|object|embed|img)\b/);
    },
  );

  test("a missing stored copy → 404 'File is missing from storage', and the item remains", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId, "lost.txt");
    await h.fileStore.remove(file.storageKey);

    const res = await h.get(`/files/${file.id}/download`);
    expect(res.status).toBe(404);
    const page = await res.text();
    expect(page).toContain("File is missing from storage");
    expect(page).toContain(`<a href="/projects/${projectId}">`);
    expect(fileNames(await (await h.get(`/projects/${projectId}`)).text())).toEqual(["lost.txt"]);
  });

  test("unknown file → 404", async () => {
    const { h } = setup();
    expect((await h.get("/files/nope/download")).status).toBe(404);
  });
});

describe("edit file description (POST /files/:id)", () => {
  test("AC-7.6: each file has an inline description form that swaps the item", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId);
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/files/${file.id}" hx-target="#file-${file.id}" hx-swap="outerHTML"`,
    );
  });

  test("AC-7.6: htmx edit returns the item with the new description", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId);
    const res = await h.htmxPost(`/files/${file.id}`, { description: "Line 1\nLine 2" });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="file-${file.id}"`);
    expect(fragment).toContain('<p class="text">Line 1\nLine 2</p>');
    expect(h.services.files.get(file.id).description).toBe("Line 1\nLine 2");
  });

  test("AC-7.6: an empty description returns 422 with the form open; nothing changes", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId);
    const res = await h.htmxPost(`/files/${file.id}`, { description: "  " });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="file-${file.id}"`);
    expect(fragment).toContain("<details open");
    expect(fragment).toContain("Description is required");
    expect(h.services.files.get(file.id).description).toBe("Some notes");
  });

  test("plain form edit redirects to the project page", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId);
    const res = await h.post(`/files/${file.id}`, { description: "New" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown file → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/files/nope", { description: "x" })).status).toBe(404);
  });
});

describe("delete file (POST /files/:id/delete)", () => {
  test("AC-7.7: delete buttons ask for confirmation and swap the files section", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId, "gone.txt");
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toMatch(
      new RegExp(
        `hx-post="/files/${file.id}/delete" hx-target="#files" hx-swap="outerHTML" hx-confirm="[^"]*gone\\.txt`,
      ),
    );
  });

  test("AC-7.7: htmx delete removes it from the page, the overview and the data directory", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId, "gone.txt");
    await uploadOne(h, projectId, "kept.txt");
    expect(await h.fileStore.exists(file.storageKey)).toBe(true);

    const res = await h.htmxPost(`/files/${file.id}/delete`);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="files"');
    expect(fileNames(fragment)).toEqual(["kept.txt"]);
    expect((await h.services.overview.get(projectId)).files.map((f) => f.originalName)).toEqual([
      "kept.txt",
    ]);
    expect(await h.fileStore.exists(file.storageKey)).toBe(false);
  });

  test("plain form delete redirects to the project page", async () => {
    const { h, projectId } = setup();
    const file = await uploadOne(h, projectId);
    const res = await h.post(`/files/${file.id}/delete`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown file → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/files/nope/delete")).status).toBe(404);
  });
});
