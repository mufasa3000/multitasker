import { describe, expect, test } from "bun:test";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError } from "../domain/errors.ts";
import { createSnapshotsRepo } from "../storage/snapshots-repo.ts";
import { createSnapshotsService } from "./snapshots.ts";

const NOW = "2026-11-27T08:00:00.000Z";

function setup() {
  const clock = fixedClock(NOW);
  const service = createSnapshotsService({
    repo: createSnapshotsRepo(openTestDb(makeTempDir())),
    ids: sequentialIds("s"),
    clock,
  });
  return { clock, service };
}

const input = (overrides: Record<string, unknown> = {}) => ({
  title: "Last 3 weeks",
  periodStart: "2026-11-06",
  periodEnd: "2026-11-27",
  body: "**Shipped** XYZ-1",
  ...overrides,
});

function domainErrorOf(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("expected a DomainError");
}

describe("snapshots service", () => {
  test("saves a snapshot with trimmed fields and reads it back", () => {
    const { service } = setup();
    const saved = service.create(input({ title: "  Last 3 weeks ", periodEnd: " 2026-11-27 " }));

    expect(saved).toEqual({
      id: "s1",
      title: "Last 3 weeks",
      periodStart: "2026-11-06",
      periodEnd: "2026-11-27",
      body: "**Shipped** XYZ-1",
      createdAt: NOW,
    });
    expect(service.get("s1")).toEqual(saved);
  });

  test("lists the latest period first, then the newest saved, without bodies", () => {
    const { clock, service } = setup();
    service.create(input({ title: "Older", periodStart: "2026-11-01", periodEnd: "2026-11-05" }));
    service.create(input({ title: "First save" }));
    clock.advance(1000);
    service.create(input({ title: "Second save" }));

    const listed = service.list();

    expect(listed.map((s) => s.title)).toEqual(["Second save", "First save", "Older"]);
    expect(listed[0]).not.toHaveProperty("body");
  });

  test("rejects a period that ends before it starts, and dates that aren't YYYY-MM-DD", () => {
    const { service } = setup();

    const reversed = domainErrorOf(() =>
      service.create(input({ periodStart: "2026-11-28", periodEnd: "2026-11-27" })),
    );
    expect(reversed.code).toBe("validation");
    expect(reversed.field).toBe("periodEnd");

    const badDate = domainErrorOf(() => service.create(input({ periodStart: "6 Nov" })));
    expect(badDate.message).toBe("period start must be YYYY-MM-DD");
    expect(badDate.field).toBe("periodStart");

    expect(service.list()).toEqual([]);
  });

  test("a one-day period is allowed", () => {
    const { service } = setup();
    const saved = service.create(input({ periodStart: "2026-11-27" }));
    expect(saved.periodStart).toBe(saved.periodEnd);
  });

  test("removes a snapshot; an unknown ID is not found", () => {
    const { service } = setup();
    const saved = service.create(input());

    service.remove(saved.id);

    expect(service.list()).toEqual([]);
    expect(domainErrorOf(() => service.get(saved.id)).code).toBe("not_found");
    expect(
      domainErrorOf(() => {
        service.remove(saved.id);
      }).code,
    ).toBe("not_found");
  });
});
