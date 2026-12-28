import { mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";

export interface Config {
  dataDir: string;
  dbPath: string;
  filesDir: string;
  port: number;
  linearApiKey: string | null;
  uploadLimitBytes: number;
  linearCacheMs: number;
  linearTimeoutMs: number;
  /** How long creating a Linear issue (several requests) may take before giving up. */
  linearCreateTimeoutMs: number;
  mcpTextLimitChars: number;
  mcpImageLimitBytes: number;
}

type Env = Record<string, string | undefined>;

const BYTES_PER_MB = 1024 * 1024;
const MS_PER_MINUTE = 60_000;
const LINEAR_TIMEOUT_MS = 5_000;
const LINEAR_CREATE_TIMEOUT_MS = 15_000;

const NUMBER_PATTERN = /^\d+(\.\d+)?$/;

const portSchema = z
  .string()
  .regex(/^\d+$/, { error: "must be an integer between 1 and 65535" })
  .transform(Number)
  .pipe(
    z
      .number()
      .min(1, { error: "must be an integer between 1 and 65535" })
      .max(65_535, { error: "must be an integer between 1 and 65535" }),
  );

const positiveIntegerSchema = z
  .string()
  .regex(/^\d+$/, { error: "must be a positive integer" })
  .transform(Number)
  .pipe(z.number().int().min(1, { error: "must be a positive integer" }));

const positiveNumberSchema = z
  .string()
  .regex(NUMBER_PATTERN, { error: "must be a positive number" })
  .transform(Number)
  .pipe(z.number().positive({ error: "must be a positive number" }));

function readVar<T>(env: Env, name: string, schema: z.ZodType<T>, fallback: T): T {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const reason = result.error.issues[0]?.message ?? "is invalid";
  throw new Error(`Invalid configuration: ${name} ${reason}`);
}

function expandHome(path: string, homeDir: string): string {
  if (path === "~") return homeDir;
  if (path.startsWith("~/")) return join(homeDir, path.slice(2));
  return path;
}

/**
 * The canonical form of an absolute path: its nearest existing ancestor resolved through
 * symlinks with the on-disk casing (`realpath`), followed by the part that does not exist yet.
 */
function canonicalPath(path: string): string {
  const missing: string[] = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(realpathSync.native(current), ...missing.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      missing.push(basename(current));
      current = parent;
    }
  }
}

/** Whether `dir` is `root` or inside it, after resolving symlinks and on-disk casing. */
function isInside(dir: string, root: string): boolean {
  const rel = relative(canonicalPath(root), canonicalPath(dir));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function resolveDataDir(env: Env, homeDir: string): string {
  const raw = env.MULTITASKER_DATA_DIR?.trim();
  if (raw === undefined || raw === "") return resolve(homeDir, ".multitasker");
  if (raw !== "~" && !raw.startsWith("~/") && !isAbsolute(raw)) {
    throw new Error(
      "Invalid configuration: MULTITASKER_DATA_DIR must be an absolute path or start with ~",
    );
  }
  return resolve(expandHome(raw, homeDir));
}

/**
 * Read the configuration from `env`. When `repoRoot` is given, a data directory equal to or
 * inside it is rejected: project data must never be stored in the repository (FR-8). The check
 * compares real paths, so symlinks and case variants on a case-insensitive filesystem cannot
 * slip a data directory into the repository.
 */
export function loadConfig(env: Env, homeDir: string, repoRoot?: string): Config {
  const dataDir = resolveDataDir(env, homeDir);
  if (repoRoot !== undefined && isInside(dataDir, repoRoot)) {
    throw new Error("Invalid configuration: MULTITASKER_DATA_DIR must be outside the repository");
  }
  const apiKey = env.LINEAR_API_KEY?.trim();

  return {
    dataDir,
    dbPath: join(dataDir, "multitasker.db"),
    filesDir: join(dataDir, "files"),
    port: readVar(env, "MULTITASKER_PORT", portSchema, 4310),
    linearApiKey: apiKey === undefined || apiKey === "" ? null : apiKey,
    uploadLimitBytes: Math.round(
      readVar(env, "MULTITASKER_UPLOAD_LIMIT_MB", positiveNumberSchema, 25) * BYTES_PER_MB,
    ),
    linearCacheMs: Math.round(
      readVar(env, "MULTITASKER_LINEAR_CACHE_MINUTES", positiveNumberSchema, 5) * MS_PER_MINUTE,
    ),
    linearTimeoutMs: LINEAR_TIMEOUT_MS,
    linearCreateTimeoutMs: LINEAR_CREATE_TIMEOUT_MS,
    mcpTextLimitChars: readVar(
      env,
      "MULTITASKER_MCP_TEXT_LIMIT_CHARS",
      positiveIntegerSchema,
      50_000,
    ),
    mcpImageLimitBytes: Math.round(
      readVar(env, "MULTITASKER_MCP_IMAGE_LIMIT_MB", positiveNumberSchema, 5) * BYTES_PER_MB,
    ),
  };
}

/** Create the data directory and the uploaded-files directory if they do not exist. */
export function ensureDataDir(config: Config): void {
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(config.filesDir, { recursive: true });
}
