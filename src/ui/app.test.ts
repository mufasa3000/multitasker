import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadConfig } from "../config/config.ts";
import { DomainError } from "../domain/errors.ts";
import { unusedServices } from "../../test/fake-services.ts";
import { createApp } from "./app.tsx";

const config = loadConfig(
  { MULTITASKER_PORT: "4310", MULTITASKER_UPLOAD_LIMIT_MB: "1" },
  "/home/x",
);
const app = createApp(unusedServices(), config);

const OWN_HOST = "127.0.0.1:4310";
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";

function get(path: string, headers: Record<string, string> = { Host: OWN_HOST }) {
  return app.request(path, { headers });
}

function post(path: string, headers: Record<string, string>) {
  return app.request(path, { method: "POST", headers });
}

describe("Host validation (AC-5.4)", () => {
  test("rejects a foreign Host on GET", async () => {
    expect((await get("/static/htmx.min.js", { Host: "evil.example:4310" })).status).toBe(403);
  });

  test("rejects a foreign Host on POST even with an own Origin", async () => {
    const res = await post("/projects", {
      Host: "evil.example:4310",
      Origin: `http://${OWN_HOST}`,
    });
    expect(res.status).toBe(403);
  });

  test("rejects a missing Host header", async () => {
    expect((await get("/static/htmx.min.js", {})).status).toBe(403);
  });

  test("rejects the right host on the wrong port, and a host without a port", async () => {
    expect((await get("/static/htmx.min.js", { Host: "127.0.0.1:4311" })).status).toBe(403);
    expect((await get("/static/htmx.min.js", { Host: "localhost" })).status).toBe(403);
  });

  test.each(["127.0.0.1:4310", "localhost:4310"])("allows Host %s", async (host) => {
    expect((await get("/static/htmx.min.js", { Host: host })).status).toBe(200);
  });
});

describe("Origin validation (AC-5.5)", () => {
  test("rejects a POST with neither Origin nor Referer", async () => {
    expect((await post("/projects", { Host: OWN_HOST })).status).toBe(403);
  });

  test("rejects a POST with a foreign Origin", async () => {
    const res = await post("/projects", { Host: OWN_HOST, Origin: "http://evil.example" });
    expect(res.status).toBe(403);
  });

  test("rejects Origin null", async () => {
    expect((await post("/projects", { Host: OWN_HOST, Origin: "null" })).status).toBe(403);
  });

  test("a foreign Origin wins over an own Referer", async () => {
    const res = await post("/projects", {
      Host: OWN_HOST,
      Origin: "http://evil.example",
      Referer: `http://${OWN_HOST}/`,
    });
    expect(res.status).toBe(403);
  });

  test.each(["http://127.0.0.1:4310", "http://localhost:4310"])(
    "lets a POST with own Origin %s through to routing",
    async (origin) => {
      const res = await post("/nothing-here", { Host: OWN_HOST, Origin: origin });
      expect(res.status).toBe(404);
    },
  );

  test("falls back to Referer when Origin is absent", async () => {
    const res = await post("/nothing-here", {
      Host: OWN_HOST,
      Referer: `http://localhost:4310/projects/abc`,
    });
    expect(res.status).toBe(404);
  });

  test("rejects a foreign Referer, including a lookalike prefix", async () => {
    for (const referer of ["http://evil.example/", "http://127.0.0.1:4310.evil.example/x"]) {
      const res = await post("/projects", { Host: OWN_HOST, Referer: referer });
      expect(res.status).toBe(403);
    }
  });

  test("rejects PUT and DELETE the same way", async () => {
    for (const method of ["PUT", "DELETE", "PATCH"]) {
      const res = await app.request("/projects/x", { method, headers: { Host: OWN_HOST } });
      expect(res.status).toBe(403);
    }
  });

  test("does not require Origin for GET", async () => {
    expect((await get("/static/htmx.min.js")).status).toBe(200);
  });
});

describe("response headers", () => {
  test("HTML responses carry the CSP and nosniff", async () => {
    const res = await get("/no-such-page");
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toBe(CSP);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("htmx asset is nosniff and has no HTML CSP requirement", async () => {
    const res = await get("/static/htmx.min.js");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("htmx asset", () => {
  test("serves the vendored htmx.min.js as text/javascript", async () => {
    const res = await get("/static/htmx.min.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    const expected = readFileSync(
      new URL(import.meta.resolve("htmx.org/dist/htmx.min.js")).pathname,
      "utf8",
    );
    expect(await res.text()).toBe(expected);
  });
});

describe("error handling", () => {
  const cases = [
    ["validation", 422],
    ["not_found", 404],
    ["conflict", 409],
    ["too_large", 413],
    ["storage_missing", 404],
  ] as const;

  test.each(cases)("maps DomainError %s to %i", async (code, status) => {
    const local = createApp(unusedServices(), config);
    local.get("/boom", () => {
      throw new DomainError(code, "something <b>specific</b>");
    });
    const res = await local.request("/boom", { headers: { Host: OWN_HOST } });
    expect(res.status).toBe(status);
    const html = await res.text();
    expect(html).toContain("Something &lt;b&gt;specific&lt;/b&gt;");
    expect(html).toContain("<html");
    expect(res.headers.get("content-security-policy")).toBe(CSP);
  });

  test("htmx requests get a fragment, not a full page", async () => {
    const local = createApp(unusedServices(), config);
    local.get("/boom", () => {
      throw new DomainError("validation", "title is required", "title");
    });
    const res = await local.request("/boom", {
      headers: { Host: OWN_HOST, "HX-Request": "true" },
    });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("Title is required");
    expect(html).not.toContain("<html");
  });

  test("the plain-form error page capitalises the domain message like FormError does", async () => {
    const local = createApp(unusedServices(), config);
    local.get("/boom", () => {
      throw new DomainError("validation", "title is required", "title");
    });
    const res = await local.request("/boom", { headers: { Host: OWN_HOST } });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("<html");
    expect(html).toContain("Title is required");
    expect(html).not.toContain("title is required");
  });

  test("unexpected errors become a generic 500 without leaking the message", async () => {
    const local = createApp(unusedServices(), config);
    local.get("/boom", () => {
      throw new Error("secret internals");
    });
    const logged = spyOn(console, "error").mockImplementation(() => undefined);
    const res = await local.request("/boom", { headers: { Host: OWN_HOST } });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret internals");
  });

  test("unknown routes give a 404 page", async () => {
    const res = await get("/no-such-page");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Not found");
  });
});

describe("upload size limit", () => {
  test("rejects a request body larger than the upload limit with 413 naming the limit", async () => {
    const res = await app.request("/projects/x/files", {
      method: "POST",
      headers: { Host: OWN_HOST, Origin: `http://${OWN_HOST}` },
      body: new Uint8Array(2 * 1024 * 1024 + 1),
    });
    expect(res.status).toBe(413);
    expect(await res.text()).toContain("1 MB");
  });
});
