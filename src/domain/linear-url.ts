/** What a Linear URL points at. Only issues can be attached to todos. */
export type LinearUrlKind = "issue" | "project";

const ISSUE_IDENT = /^[A-Za-z0-9]+-\d+$/;
const PROJECT_SLUG_ID = /^[A-Za-z0-9]+$/;

export function parseLinearUrl(url: string): { kind: LinearUrlKind; key: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "linear.app" || parsed.port !== "") {
    return null;
  }

  const [workspace, section, slug] = parsed.pathname.split("/").filter((s) => s !== "");
  if (workspace === undefined || slug === undefined) return null;

  if (section === "issue") {
    return ISSUE_IDENT.test(slug) ? { kind: "issue", key: slug.toUpperCase() } : null;
  }
  if (section === "project") {
    const dash = slug.lastIndexOf("-");
    if (dash < 1) return null;
    const slugId = slug.slice(dash + 1);
    return PROJECT_SLUG_ID.test(slugId) ? { kind: "project", key: slugId.toLowerCase() } : null;
  }
  return null;
}
