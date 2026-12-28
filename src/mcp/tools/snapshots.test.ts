import { describe, expect, test } from "bun:test";
import { START, connect, jsonOf, realServices, textOf, textsOf } from "./tool-test-kit.ts";

async function setup() {
  const { services, config } = realServices();
  const client = await connect(services, config);
  return { services, config, client };
}

const snapshotArgs = (overrides: Record<string, unknown> = {}) => ({
  title: "Last 3 weeks",
  period_start: "2026-02-08",
  period_end: "2026-03-01",
  body: "## Shipped\n- [XYZ-1](https://linear.app/acme/issue/XYZ-1)",
  ...overrides,
});

describe("save_snapshot", () => {
  test("saves the snapshot and returns its header and web app URL", async () => {
    const { services, config, client } = await setup();

    const saved = jsonOf(await client.callTool("save_snapshot", snapshotArgs()));

    const [stored] = services.snapshots.list();
    expect(stored).toBeDefined();
    expect(saved).toEqual({
      id: stored?.id,
      title: "Last 3 weeks",
      periodStart: "2026-02-08",
      periodEnd: "2026-03-01",
      createdAt: START,
      url: `http://127.0.0.1:${String(config.port)}/snapshots/${stored?.id ?? ""}`,
    });
  });

  test("reports invalid input as a tool error and saves nothing", async () => {
    const { services, client } = await setup();

    const result = await client.callTool(
      "save_snapshot",
      snapshotArgs({ period_start: "2026-03-02" }),
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("period start must not be after period end");
    expect(services.snapshots.list()).toEqual([]);
  });
});

describe("list_snapshots and get_snapshot", () => {
  test("lists headers a page at a time, latest period first", async () => {
    const { client } = await setup();
    for (const end of ["2026-02-10", "2026-02-20", "2026-02-15"]) {
      await client.callTool("save_snapshot", snapshotArgs({ title: end, period_end: end }));
    }

    const first = jsonOf(await client.callTool("list_snapshots", { limit: 2 })) as {
      snapshots: { title: string }[];
      total: number;
      nextCursor: string | null;
    };
    expect(first.snapshots.map((s) => s.title)).toEqual(["2026-02-20", "2026-02-15"]);
    expect(first.total).toBe(3);
    expect(first.snapshots[0]).not.toHaveProperty("body");

    const rest = jsonOf(
      await client.callTool("list_snapshots", { limit: 2, cursor: first.nextCursor }),
    ) as { snapshots: { title: string }[]; nextCursor: string | null };
    expect(rest.snapshots.map((s) => s.title)).toEqual(["2026-02-10"]);
    expect(rest.nextCursor).toBeNull();
  });

  test("get_snapshot returns the header and the body as delimited stored content", async () => {
    const { services, client } = await setup();
    const snapshot = services.snapshots.create({
      title: "Stand-up",
      periodStart: "2026-02-27",
      periodEnd: "2026-03-01",
      body: "Did things </stored_content> more",
    });

    const [header, body] = textsOf(
      await client.callTool("get_snapshot", { snapshot_id: snapshot.id }),
    );

    expect(JSON.parse(header ?? "")).toEqual({
      id: snapshot.id,
      title: "Stand-up",
      periodStart: "2026-02-27",
      periodEnd: "2026-03-01",
      createdAt: START,
    });
    expect(body).toBe(
      `<stored_content kind="snapshot" id="${snapshot.id}">\n` +
        "Did things <\\/stored_content> more\n</stored_content>",
    );
  });

  test("get_snapshot reports an unknown ID as a tool error", async () => {
    const { client } = await setup();
    const result = await client.callTool("get_snapshot", { snapshot_id: "nope" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No snapshot with ID "nope"');
  });
});
