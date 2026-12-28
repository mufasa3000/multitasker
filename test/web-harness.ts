import type { Database } from "bun:sqlite";
import { join } from "node:path";
import type { Hono } from "hono";
import { loadConfig, type Config } from "../src/config/config.ts";
import { createServices } from "../src/services/app-services.ts";
import { linearDeps } from "./fake-linear.ts";
import type { AppServices } from "../src/services/types.ts";
import type { Clock } from "../src/domain/clock.ts";
import type { LinearReader, LinearWriter } from "../src/sources/linear/types.ts";
import { createFileStore, type FileStore } from "../src/storage/file-store.ts";
import { createApp } from "../src/ui/app.tsx";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "./helpers.ts";

export const TEST_PORT = 4310;
export const OWN_HOST = `127.0.0.1:${String(TEST_PORT)}`;
export const OWN_ORIGIN = `http://${OWN_HOST}`;

export interface WebHarness {
  app: Hono;
  services: AppServices;
  config: Config;
  db: Database;
  fileStore: FileStore;
  /** The Linear key saved in the web app (kept in memory, never in the keychain). */
  linearKeys: { key: string | null };
  /** The clock shared by services and UI, frozen at 2026-01-15T09:00:00Z until advanced. */
  clock: Clock & { advance(ms: number): void };
  /** GET as a normal browser navigation (full page expected). */
  get(path: string): Promise<Response>;
  /** GET issued by htmx (fragment expected). */
  htmxGet(path: string): Promise<Response>;
  /** Plain form POST from the app's own origin (303 / full page expected). */
  post(path: string, form?: Record<string, string>): Promise<Response>;
  /** htmx POST from the app's own origin (fragment expected). */
  htmxPost(path: string, form?: Record<string, string>): Promise<Response>;
  /** Plain multipart form POST (file uploads) from the app's own origin. */
  postMultipart(path: string, form: Record<string, string | File>): Promise<Response>;
  /** htmx multipart POST from the app's own origin. */
  htmxPostMultipart(path: string, form: Record<string, string | File>): Promise<Response>;
}

export interface WebHarnessOptions {
  /** `MULTITASKER_UPLOAD_LIMIT_MB` (default 25). */
  uploadLimitMb?: number;
  /**
   * The Linear reader every key reads through. With one, a key is saved in the web app; `null`
   * (the default) means no API key is configured until one is saved.
   */
  linear?: LinearReader | null;
  /** `LINEAR_API_KEY`: the key is then set in the environment. */
  linearEnvKey?: string;
  /** The Linear writer every key writes through (default: a fake creating XYZ-900). */
  linearWriter?: LinearWriter;
  /** Overrides the fixed 5-second Linear timeout so slow-Linear tests stay fast. */
  linearTimeoutMs?: number;
}

/** The web app wired to real services on a fresh temporary database and data directory. */
export function createWebHarness(options: WebHarnessOptions = {}): WebHarness {
  const dir = makeTempDir();
  const env: Record<string, string> = {
    MULTITASKER_DATA_DIR: dir,
    MULTITASKER_PORT: String(TEST_PORT),
  };
  if (options.uploadLimitMb !== undefined) {
    env.MULTITASKER_UPLOAD_LIMIT_MB = String(options.uploadLimitMb);
  }
  if (options.linearEnvKey !== undefined) env.LINEAR_API_KEY = options.linearEnvKey;
  const loaded = loadConfig(env, "/home/test");
  const config: Config =
    options.linearTimeoutMs === undefined
      ? loaded
      : { ...loaded, linearTimeoutMs: options.linearTimeoutMs };
  const clock = fixedClock("2026-01-15T09:00:00.000Z");
  const db = openTestDb(dir);
  const fileStore = createFileStore(join(dir, "files"), sequentialIds("blob"));
  const linear = linearDeps(options.linear ?? null, options.linearWriter);
  const services = createServices({
    db,
    files: fileStore,
    ids: sequentialIds(),
    clock,
    config,
    linear: linear.deps,
  });
  const app = createApp(services, config, clock);

  const request = (
    method: "GET" | "POST",
    path: string,
    htmx: boolean,
    form?: Record<string, string> | FormData,
  ): Promise<Response> => {
    const headers: Record<string, string> = { Host: OWN_HOST };
    if (method === "POST") headers.Origin = OWN_ORIGIN;
    if (htmx) headers["HX-Request"] = "true";
    const init: RequestInit = { method, headers, redirect: "manual" };
    if (form instanceof FormData) init.body = form;
    else if (form !== undefined) init.body = new URLSearchParams(form);
    return Promise.resolve(app.request(path, init));
  };

  const multipart = (form: Record<string, string | File>): FormData => {
    const data = new FormData();
    for (const [key, value] of Object.entries(form)) data.append(key, value);
    return data;
  };

  return {
    app,
    services,
    config,
    db,
    fileStore,
    linearKeys: linear.keys,
    clock,
    get: (path) => request("GET", path, false),
    htmxGet: (path) => request("GET", path, true),
    post: (path, form) => request("POST", path, false, form),
    htmxPost: (path, form) => request("POST", path, true, form),
    postMultipart: (path, form) => request("POST", path, false, multipart(form)),
    htmxPostMultipart: (path, form) => request("POST", path, true, multipart(form)),
  };
}
