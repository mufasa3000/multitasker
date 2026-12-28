import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "../../test/helpers.ts";
import { ensureDataDir, loadConfig } from "./config.ts";

const HOME = "/home/tester";

describe("loadConfig defaults", () => {
  test("uses ~/.multitasker, port 4310 and the documented limits", () => {
    expect(loadConfig({}, HOME)).toEqual({
      dataDir: "/home/tester/.multitasker",
      dbPath: "/home/tester/.multitasker/multitasker.db",
      filesDir: "/home/tester/.multitasker/files",
      port: 4310,
      linearApiKey: null,
      uploadLimitBytes: 25 * 1024 * 1024,
      linearCacheMs: 5 * 60_000,
      linearTimeoutMs: 5_000,
      linearCreateTimeoutMs: 15_000,
      mcpTextLimitChars: 50_000,
      mcpImageLimitBytes: 5 * 1024 * 1024,
    });
  });

  test("treats empty-string variables as unset", () => {
    const config = loadConfig(
      {
        MULTITASKER_DATA_DIR: "",
        MULTITASKER_PORT: "",
        LINEAR_API_KEY: "",
        MULTITASKER_UPLOAD_LIMIT_MB: "",
        MULTITASKER_LINEAR_CACHE_MINUTES: "",
        MULTITASKER_MCP_TEXT_LIMIT_CHARS: "",
        MULTITASKER_MCP_IMAGE_LIMIT_MB: "",
      },
      HOME,
    );
    expect(config.dataDir).toBe("/home/tester/.multitasker");
    expect(config.port).toBe(4310);
    expect(config.linearApiKey).toBeNull();
  });
});

describe("loadConfig overrides", () => {
  test("expands ~ in MULTITASKER_DATA_DIR", () => {
    expect(loadConfig({ MULTITASKER_DATA_DIR: "~/work/mt" }, HOME).dataDir).toBe(
      "/home/tester/work/mt",
    );
    expect(loadConfig({ MULTITASKER_DATA_DIR: "~" }, HOME).dataDir).toBe(HOME);
  });

  test("uses an absolute data dir as given and derives db and files paths", () => {
    const config = loadConfig({ MULTITASKER_DATA_DIR: "/var/mt" }, HOME);
    expect(config.dataDir).toBe("/var/mt");
    expect(config.dbPath).toBe("/var/mt/multitasker.db");
    expect(config.filesDir).toBe("/var/mt/files");
  });

  test("reads port, key and numeric limits", () => {
    const config = loadConfig(
      {
        MULTITASKER_PORT: "8080",
        LINEAR_API_KEY: "  lin_api_secret  ",
        MULTITASKER_UPLOAD_LIMIT_MB: "10",
        MULTITASKER_LINEAR_CACHE_MINUTES: "2",
        MULTITASKER_MCP_TEXT_LIMIT_CHARS: "1000",
        MULTITASKER_MCP_IMAGE_LIMIT_MB: "1",
      },
      HOME,
    );
    expect(config.port).toBe(8080);
    expect(config.linearApiKey).toBe("lin_api_secret");
    expect(config.uploadLimitBytes).toBe(10 * 1024 * 1024);
    expect(config.linearCacheMs).toBe(120_000);
    expect(config.mcpTextLimitChars).toBe(1000);
    expect(config.mcpImageLimitBytes).toBe(1024 * 1024);
  });

  test("treats a whitespace-only LINEAR_API_KEY as not configured", () => {
    expect(loadConfig({ LINEAR_API_KEY: "   " }, HOME).linearApiKey).toBeNull();
  });
});

describe("loadConfig validation (AC-5.7)", () => {
  test.each([
    ["MULTITASKER_PORT", "abc"],
    ["MULTITASKER_PORT", "0"],
    ["MULTITASKER_PORT", "65536"],
    ["MULTITASKER_PORT", "43.5"],
    ["MULTITASKER_PORT", "-1"],
    ["MULTITASKER_UPLOAD_LIMIT_MB", "0"],
    ["MULTITASKER_UPLOAD_LIMIT_MB", "lots"],
    ["MULTITASKER_LINEAR_CACHE_MINUTES", "-5"],
    ["MULTITASKER_LINEAR_CACHE_MINUTES", "soon"],
    ["MULTITASKER_MCP_TEXT_LIMIT_CHARS", "0"],
    ["MULTITASKER_MCP_TEXT_LIMIT_CHARS", "1.5"],
    ["MULTITASKER_MCP_IMAGE_LIMIT_MB", "0"],
    ["MULTITASKER_MCP_IMAGE_LIMIT_MB", "big"],
  ])("rejects %s=%p naming the variable", (name, value) => {
    expect(() => loadConfig({ [name]: value }, HOME)).toThrow(
      new RegExp(`^Invalid configuration: ${name} `),
    );
  });

  test("gives a reason after the variable name", () => {
    expect(() => loadConfig({ MULTITASKER_PORT: "abc" }, HOME)).toThrow(
      "Invalid configuration: MULTITASKER_PORT must be an integer between 1 and 65535",
    );
  });
});

describe("loadConfig data directory placement (FR-8)", () => {
  test.each(["data", "./data", "../data", "relative/path"])(
    "rejects the relative MULTITASKER_DATA_DIR %p",
    (value) => {
      expect(() => loadConfig({ MULTITASKER_DATA_DIR: value }, HOME)).toThrow(
        "Invalid configuration: MULTITASKER_DATA_DIR must be an absolute path or start with ~",
      );
    },
  );

  test("rejects a data dir equal to or inside the repository root", () => {
    for (const dir of ["/srv/repo", "/srv/repo/", "/srv/repo/data", "/srv/repo/a/../data"]) {
      expect(() => loadConfig({ MULTITASKER_DATA_DIR: dir }, HOME, "/srv/repo")).toThrow(
        "Invalid configuration: MULTITASKER_DATA_DIR must be outside the repository",
      );
    }
  });

  // The outside-repo check resolves real paths; macOS automounts /home, where `realpath` can
  // block, so these cases use a home directory that does not exist anywhere.
  const FAKE_HOME = "/multitasker-test-home/tester";

  test("rejects a ~ data dir that expands into the repository root", () => {
    expect(() =>
      loadConfig({ MULTITASKER_DATA_DIR: "~/repo/data" }, FAKE_HOME, `${FAKE_HOME}/repo`),
    ).toThrow("Invalid configuration: MULTITASKER_DATA_DIR must be outside the repository");
  });

  test("rejects the default data dir when the repository root contains the home directory", () => {
    expect(() => loadConfig({}, FAKE_HOME, "/multitasker-test-home")).toThrow(
      "must be outside the repository",
    );
  });

  test("accepts a sibling directory whose name merely starts with the repository's", () => {
    const config = loadConfig({ MULTITASKER_DATA_DIR: "/srv/repo-data" }, HOME, "/srv/repo");
    expect(config.dataDir).toBe("/srv/repo-data");
  });

  test("accepts the default data dir when the repository root is elsewhere", () => {
    expect(loadConfig({}, FAKE_HOME, "/srv/repo").dataDir).toBe(`${FAKE_HOME}/.multitasker`);
  });
});

describe("loadConfig data directory placement on the real filesystem (FR-8)", () => {
  const OUTSIDE = "Invalid configuration: MULTITASKER_DATA_DIR must be outside the repository";

  /** A temporary fake repository root with an existing `data` directory inside it. */
  function makeFakeRepo(): { root: string; inner: string } {
    const root = join(makeTempDir(), "repo");
    const inner = join(root, "data");
    mkdirSync(inner, { recursive: true });
    return { root, inner };
  }

  const caseInsensitive = existsSync(makeTempDir().toUpperCase());

  test.skipIf(!caseInsensitive)(
    "rejects a case-variant path into the repository on a case-insensitive filesystem",
    () => {
      const { root, inner } = makeFakeRepo();
      expect(() => loadConfig({ MULTITASKER_DATA_DIR: inner.toUpperCase() }, HOME, root)).toThrow(
        OUTSIDE,
      );
    },
  );

  test("rejects a symlink outside the repository that points into it", () => {
    const { root, inner } = makeFakeRepo();
    const link = join(makeTempDir(), "link");
    symlinkSync(inner, link);
    expect(() => loadConfig({ MULTITASKER_DATA_DIR: link }, HOME, root)).toThrow(OUTSIDE);
    expect(() => loadConfig({ MULTITASKER_DATA_DIR: join(link, "sub") }, HOME, root)).toThrow(
      OUTSIDE,
    );
  });

  test("rejects a non-existing nested path inside the repository", () => {
    const { root } = makeFakeRepo();
    const dir = join(root, "not", "yet", "there");
    expect(existsSync(dir)).toBe(false);
    expect(() => loadConfig({ MULTITASKER_DATA_DIR: dir }, HOME, root)).toThrow(OUTSIDE);
  });

  test("accepts an existing or not-yet-existing data dir outside the repository", () => {
    const { root } = makeFakeRepo();
    const outside = makeTempDir();
    expect(loadConfig({ MULTITASKER_DATA_DIR: outside }, HOME, root).dataDir).toBe(outside);
    const fresh = join(outside, "new", "data");
    expect(loadConfig({ MULTITASKER_DATA_DIR: fresh }, HOME, root).dataDir).toBe(fresh);
  });

  test("recognises the repository root when it is reached via a symlink", () => {
    const { root, inner } = makeFakeRepo();
    const repoLink = join(makeTempDir(), "repo-link");
    symlinkSync(root, repoLink);
    expect(() => loadConfig({ MULTITASKER_DATA_DIR: inner }, HOME, repoLink)).toThrow(OUTSIDE);
    expect(() => loadConfig({ MULTITASKER_DATA_DIR: join(repoLink, "data") }, HOME, root)).toThrow(
      OUTSIDE,
    );
  });
});

describe("ensureDataDir (AC-5.8)", () => {
  test("creates the data and files directories when missing", () => {
    const root = makeTempDir();
    const config = loadConfig({ MULTITASKER_DATA_DIR: join(root, "nested", "data") }, HOME);
    expect(existsSync(config.dataDir)).toBe(false);
    ensureDataDir(config);
    expect(statSync(config.dataDir).isDirectory()).toBe(true);
    expect(statSync(config.filesDir).isDirectory()).toBe(true);
  });

  test("is idempotent", () => {
    const root = makeTempDir();
    const config = loadConfig({ MULTITASKER_DATA_DIR: root }, HOME);
    ensureDataDir(config);
    ensureDataDir(config);
    expect(existsSync(config.filesDir)).toBe(true);
  });
});
