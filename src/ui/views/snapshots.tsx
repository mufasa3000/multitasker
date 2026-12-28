import { raw } from "hono/html";
import { localDateOf } from "../../domain/note-date.ts";
import type { ProjectSummary, Snapshot, SnapshotSummary } from "../../domain/types.ts";
import { Layout, SNAPSHOTS } from "../layout.tsx";
import { renderMarkdown } from "../markdown.ts";

/** "2026-11-06 – 2026-11-27", or the single date when the period is one day. */
const period = ({ periodStart, periodEnd }: SnapshotSummary) =>
  periodStart === periodEnd ? periodStart : `${periodStart} – ${periodEnd}`;

/** `/snapshots`: every saved snapshot, latest period first (as the service orders them). */
export function SnapshotsPage({
  snapshots,
  projects,
}: {
  snapshots: SnapshotSummary[];
  /** Every project, for the sidebar. */
  projects: ProjectSummary[];
}) {
  return (
    <Layout title="Snapshots" nav={{ projects, active: SNAPSHOTS }}>
      <header class="page-header">
        <div>
          <h1>Snapshots</h1>
          <p class="subtitle">What you worked on over a period, saved by Claude.</p>
        </div>
      </header>
      {snapshots.length === 0 ? (
        <p class="muted">
          No snapshots yet. Ask Claude for a summary of your work, then ask it to save it to
          Multitasker.
        </p>
      ) : (
        <ul class="plain-list">
          {snapshots.map((snapshot) => (
            <li>
              <span class="note-date">{period(snapshot)}</span>{" "}
              <a href={`/snapshots/${snapshot.id}`}>{snapshot.title}</a>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

/** One snapshot: its period, when it was saved, the body rendered as Markdown and a delete button. */
export function SnapshotPage({
  snapshot,
  projects,
}: {
  snapshot: Snapshot;
  /** Every project, for the sidebar. */
  projects: ProjectSummary[];
}) {
  return (
    <Layout title={snapshot.title} nav={{ projects, active: SNAPSHOTS }}>
      <p class="breadcrumbs">
        <a href="/snapshots">← All snapshots</a>
      </p>
      <h1>{snapshot.title}</h1>
      <p class="meeting-date">
        {period(snapshot)} · saved {localDateOf(new Date(snapshot.createdAt))}
      </p>
      <div class="note-body markdown">{raw(renderMarkdown(snapshot.body))}</div>
      <button
        type="button"
        class="danger"
        hx-post={`/snapshots/${snapshot.id}/delete`}
        hx-confirm={`Delete the snapshot “${snapshot.title}”?`}
      >
        Delete snapshot
      </button>
    </Layout>
  );
}
