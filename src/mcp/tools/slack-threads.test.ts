import { describe, expect, test } from "bun:test";
import type { AppServices } from "../../services/types.ts";
import { START, connect, jsonOf, realServices, textOf } from "./tool-test-kit.ts";

async function setup() {
  const { services, config, clock } = realServices();
  const client = await connect(services, config);
  return { services, clock, client };
}

const reported = (overrides: Record<string, unknown> = {}) => ({
  channel_id: "C0123ABCD",
  thread_ts: "1772359200.000100",
  latest_ts: "1772359300.000200",
  channel_name: "#alpha",
  permalink: "https://acme.slack.com/archives/C0123ABCD/p1772359200000100",
  title: "Bo: review the spec?",
  summary: "Asks for a review before Friday.",
  ...overrides,
});

/** Record one open thread in the inbox; returns its ID. */
function recordOne(services: AppServices): string {
  const [recorded] = services.slackThreads.recordCheck([
    {
      channelId: "C1",
      threadTs: "1772359200.000100",
      latestTs: "1772359200.000100",
      channelName: "#alpha",
      permalink: "https://acme.slack.com/archives/C1/p1",
      title: "T",
      summary: "S",
    },
  ]).threads;
  if (recorded === undefined) throw new Error("expected a recorded thread");
  return recorded.thread.id;
}

interface Listed {
  lastCheckAt: string | null;
  threads: Record<string, unknown>[];
  total: number;
  nextCursor: string | null;
}

describe("save_slack_threads and list_slack_threads", () => {
  test("records a check and lists the threads with the time of the check", async () => {
    const { services, client } = await setup();
    const inbox = services.projects.inbox();

    const before = jsonOf(await client.callTool("list_slack_threads", {})) as Listed;
    expect(before).toEqual({ lastCheckAt: null, threads: [], total: 0, nextCursor: null });

    const saved = jsonOf(
      await client.callTool("save_slack_threads", { threads: [reported({ priority: "high" })] }),
    ) as { checkedAt: string; threads: Record<string, unknown>[] };
    expect(saved).toEqual({
      checkedAt: START,
      threads: [
        {
          id: saved.threads[0]?.id,
          channelId: "C0123ABCD",
          threadTs: "1772359200.000100",
          outcome: "added",
          done: false,
          projectId: inbox.id,
        },
      ],
    });

    const listed = jsonOf(await client.callTool("list_slack_threads", {})) as Listed;
    expect(listed.lastCheckAt).toBe(START);
    expect(listed.threads).toEqual([
      {
        id: saved.threads[0]?.id,
        channelId: "C0123ABCD",
        threadTs: "1772359200.000100",
        latestTs: "1772359300.000200",
        latestAt: "2026-03-01T10:01:40.000Z",
        channelName: "#alpha",
        permalink: "https://acme.slack.com/archives/C0123ABCD/p1772359200000100",
        title: "Bo: review the spec?",
        summary: "Asks for a review before Friday.",
        priority: "high",
        done: false,
        projectId: inbox.id,
        projectName: "Unassigned",
      },
    ]);
  });

  test("reports an invalid thread as a tool error naming it, and saves nothing", async () => {
    const { services, client } = await setup();

    const result = await client.callTool("save_slack_threads", {
      threads: [
        reported(),
        reported({ thread_ts: "1772359201.000000", permalink: "https://x.io" }),
      ],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "threads[1]: permalink must be a Slack link (https://<workspace>.slack.com/archives/...)",
    );
    expect(services.slackThreads.list()).toEqual([]);
    expect(services.slackThreads.lastCheckAt()).toBeNull();
  });

  test("lists done threads only when asked, a page at a time", async () => {
    const { services, client } = await setup();
    await client.callTool("save_slack_threads", {
      threads: ["1772359201.000000", "1772359202.000000", "1772359203.000000"].map((ts) =>
        reported({ thread_ts: ts, latest_ts: ts, title: ts }),
      ),
    });
    const newest = services.slackThreads.list()[0];
    services.slackThreads.setDone(newest?.id ?? "", true);

    const open = jsonOf(await client.callTool("list_slack_threads", {})) as Listed;
    expect(open.threads.map((t) => t.title)).toEqual(["1772359202.000000", "1772359201.000000"]);

    const first = jsonOf(
      await client.callTool("list_slack_threads", { include_done: true, limit: 2 }),
    ) as Listed;
    expect(first.total).toBe(3);
    const rest = jsonOf(
      await client.callTool("list_slack_threads", {
        include_done: true,
        cursor: first.nextCursor,
      }),
    ) as Listed;
    expect(rest.threads.map((t) => [t.title, t.done])).toEqual([["1772359203.000000", true]]);
    expect(rest.nextCursor).toBeNull();
  });
});

describe("update_slack_thread", () => {
  test("marks a thread done and files it under a project", async () => {
    const { services, client } = await setup();
    const alpha = services.projects.create({ name: "Alpha" });
    const id = recordOne(services);

    const updated = jsonOf(
      await client.callTool("update_slack_thread", {
        slack_thread_id: id,
        done: true,
        project_id: alpha.id,
      }),
    );

    expect(updated).toMatchObject({ id, done: true, projectId: alpha.id });
    expect(services.slackThreads.get(id)).toMatchObject({ done: true, projectId: alpha.id });
  });

  test("an unknown project changes nothing; an unknown thread is a tool error", async () => {
    const { services, client } = await setup();
    const id = recordOne(services);

    const badProject = await client.callTool("update_slack_thread", {
      slack_thread_id: id,
      done: true,
      project_id: "nope",
    });
    expect(badProject.isError).toBe(true);
    expect(textOf(badProject)).toBe('No project with ID "nope"');
    expect(services.slackThreads.get(id).done).toBe(false);

    const badThread = await client.callTool("update_slack_thread", {
      slack_thread_id: "nope",
      done: true,
    });
    expect(badThread.isError).toBe(true);
    expect(textOf(badThread)).toBe('No Slack thread with ID "nope"');
  });
});
