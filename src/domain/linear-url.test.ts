import { describe, expect, test } from "bun:test";
import { parseLinearUrl } from "./linear-url.ts";

describe("parseLinearUrl", () => {
  test("parses an issue URL and uppercases the key", () => {
    expect(parseLinearUrl("https://linear.app/acme/issue/abc-123")).toEqual({
      kind: "issue",
      key: "ABC-123",
    });
  });

  test("parses an issue URL with a title slug", () => {
    expect(parseLinearUrl("https://linear.app/acme/issue/ABC-123/fix-the-thing")).toEqual({
      kind: "issue",
      key: "ABC-123",
    });
  });

  test("parses a project URL and lowercases the trailing slugId", () => {
    expect(parseLinearUrl("https://linear.app/acme/project/website-relaunch-A1B2C3D4E5F6")).toEqual(
      {
        kind: "project",
        key: "a1b2c3d4e5f6",
      },
    );
  });

  test("ignores trailing path segments for projects", () => {
    expect(
      parseLinearUrl("https://linear.app/acme/project/relaunch-abc123def456/overview"),
    ).toEqual({ kind: "project", key: "abc123def456" });
  });

  test("ignores trailing slash, query string and fragment", () => {
    expect(parseLinearUrl("https://linear.app/acme/issue/ABC-123/")).toEqual({
      kind: "issue",
      key: "ABC-123",
    });
    expect(parseLinearUrl("https://linear.app/acme/issue/ABC-123?foo=bar#comment")).toEqual({
      kind: "issue",
      key: "ABC-123",
    });
    expect(parseLinearUrl("https://linear.app/acme/project/p-abc123def456/?x=1")).toEqual({
      kind: "project",
      key: "abc123def456",
    });
  });

  test("tolerates surrounding whitespace", () => {
    expect(parseLinearUrl("  https://linear.app/acme/issue/ABC-1  ")).toEqual({
      kind: "issue",
      key: "ABC-1",
    });
  });

  test.each([
    ["http scheme", "http://linear.app/acme/issue/ABC-123"],
    ["other host", "https://example.com/acme/issue/ABC-123"],
    ["look-alike host", "https://linear.app.evil.com/acme/issue/ABC-123"],
    ["subdomain", "https://www.linear.app/acme/issue/ABC-123"],
    ["team URL", "https://linear.app/acme/team/ABC/active"],
    ["missing workspace", "https://linear.app/issue/ABC-123"],
    ["issue without identifier", "https://linear.app/acme/issue"],
    ["issue identifier without number", "https://linear.app/acme/issue/ABC"],
    ["issue identifier with bad characters", "https://linear.app/acme/issue/AB_C-1"],
    ["project without slugId", "https://linear.app/acme/project/relaunch"],
    ["project with empty slugId", "https://linear.app/acme/project/relaunch-"],
    ["project without slug", "https://linear.app/acme/project/"],
    ["not a URL", "not a url"],
    ["empty", ""],
  ])("rejects %s", (_name, url) => {
    expect(parseLinearUrl(url)).toBeNull();
  });
});
