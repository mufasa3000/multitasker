import { afterEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { loadConfig } from "../config/config.ts";
import { requestBodyLimit, serverBodyCeiling, startServer } from "./server.ts";

const servers: { stop(force?: boolean): Promise<void> }[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

const baseConfig = loadConfig({}, "/home/x");

function appReturning(text: string): Hono {
  const app = new Hono();
  app.get("/", (c) => c.text(text));
  return app;
}

test("binds to 127.0.0.1 only (AC-5.6)", async () => {
  const server = startServer({ ...baseConfig, port: 0 }, appReturning("ok"));
  servers.push(server);
  expect(server.hostname).toBe("127.0.0.1");
  const res = await fetch(`http://127.0.0.1:${String(server.port)}/`);
  expect(await res.text()).toBe("ok");
});

test("a second server on the same port fails naming the port", () => {
  const first = startServer({ ...baseConfig, port: 0 }, appReturning("a"));
  servers.push(first);
  const port = first.port;
  if (port === undefined) throw new Error("server has no port");
  expect(() => startServer({ ...baseConfig, port }, appReturning("b"))).toThrow(
    `port ${String(port)} is already in use`,
  );
});

const MB = 1024 * 1024;

/** A server whose app enforces `requestBodyLimit` like the real app, counting requests it sees. */
function limitedServer(uploadLimitBytes: number) {
  const config = { ...baseConfig, port: 0, uploadLimitBytes };
  const seen = { count: 0 };
  const app = new Hono();
  app.use(async (_c, next) => {
    seen.count += 1;
    await next();
  });
  app.use(
    bodyLimit({
      maxSize: requestBodyLimit(config),
      onError: (c) => c.text("limit stated by the app", 413),
    }),
  );
  app.post("/", (c) => c.text("accepted"));
  const server = startServer(config, app);
  servers.push(server);
  const post = (bytes: number) => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(bytes)], "big.bin"));
    return fetch(`http://127.0.0.1:${String(server.port)}/`, { method: "POST", body: form });
  };
  return { config, seen, post };
}

test("Bun's body ceiling is four times the upload limit (25 MB → 100 MB)", () => {
  expect(serverBodyCeiling({ ...baseConfig, uploadLimitBytes: 25 * MB })).toBe(100 * MB);
});

test("Bun's body ceiling never drops below the app's own request limit", () => {
  const config = { ...baseConfig, uploadLimitBytes: 1024 };
  expect(serverBodyCeiling(config)).toBe(requestBodyLimit(config));
});

test("an oversized upload below the ceiling reaches the app so its 413 can state the limit (AC-7.3)", async () => {
  const { config, post } = limitedServer(MB);
  const res = await post(requestBodyLimit(config) + MB);
  expect(res.status).toBe(413);
  expect(await res.text()).toBe("limit stated by the app");
});

test("a body above the ceiling is refused by Bun before the app sees it", async () => {
  const { config, seen, post } = limitedServer(MB);
  const res = await post(serverBodyCeiling(config) + MB);
  expect(res.status).toBe(413);
  expect(seen.count).toBe(0);
});
