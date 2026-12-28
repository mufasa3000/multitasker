import type { Hono } from "hono";
import type { Config } from "../config/config.ts";

const MULTIPART_OVERHEAD_BYTES = 1_048_576;

/** Maximum request body: the upload limit plus room for multipart framing and form fields. */
export function requestBodyLimit(config: Config): number {
  return config.uploadLimitBytes + MULTIPART_OVERHEAD_BYTES;
}

const CEILING_FACTOR = 4;

/**
 * Bun's own ceiling on request bodies: four times the upload limit (never below
 * `requestBodyLimit`). Bun answers bodies above it with a bare, empty 413 without reading them, so
 * absurd bodies are capped cheaply, while a normal oversized upload (e.g. 30 MB at a 25 MB limit)
 * still reaches the app, whose `bodyLimit` middleware enforces the real limit and whose 413 states
 * the limit in MB (AC-7.3).
 */
export function serverBodyCeiling(config: Config): number {
  return Math.max(CEILING_FACTOR * config.uploadLimitBytes, requestBodyLimit(config));
}

/** Listen on loopback only (AC-5.6). Throws a message naming the port when it is taken. */
export function startServer(config: Config, app: Hono): Bun.Server<undefined> {
  try {
    return Bun.serve({
      hostname: "127.0.0.1",
      port: config.port,
      fetch: app.fetch,
      maxRequestBodySize: serverBodyCeiling(config),
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      throw new Error(`port ${String(config.port)} is already in use`, { cause: error });
    }
    throw error;
  }
}
