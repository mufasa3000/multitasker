import { raw } from "hono/html";
import type { Clock } from "../../domain/clock.ts";
import { localDateOf, noteDate } from "../../domain/note-date.ts";
import type { Note, NoteKind, NoteSummary, ProjectSummary } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { Layout } from "../layout.tsx";
import { renderMarkdown } from "../markdown.ts";
import { FormError } from "./form-error.tsx";
import { AddForm, ProjectSection } from "./project-page.tsx";

/** The clock's current calendar date in the machine's local timezone (`YYYY-MM-DD`), the transcript form's default. */
export function localDate(clock: Clock): string {
  return localDateOf(clock.now());
}

/** Plain notes carry no badge; transcripts are marked so they stand out in the list. */
function TranscriptBadge({ kind }: { kind: NoteKind }) {
  return kind === "transcript" ? <span class="note-kind">Transcript</span> : null;
}

/**
 * The notes section: add form plus list, by date newest first (as the service orders them), each
 * row the note's date then its title. Also the add/delete response fragment.
 */
export function NotesSection({
  projectId,
  notes,
  today,
  add,
}: {
  projectId: string;
  notes: NoteSummary[];
  today: string;
  add?: FormState;
}) {
  return (
    <ProjectSection id="notes" title="Notes">
      <AddForm label="Add note" open={add !== undefined}>
        <form
          method="post"
          action={`/projects/${projectId}/notes`}
          hx-post={`/projects/${projectId}/notes`}
          hx-target="#notes"
          hx-swap="outerHTML"
        >
          <FormError message={add?.error} />
          <NoteFields
            kind={add?.values.kind ?? "note"}
            title={add?.values.title ?? ""}
            body={add?.values.body ?? ""}
            meetingDate={add?.values.meeting_date ?? today}
          />
          <button type="submit">Add note</button>
        </form>
      </AddForm>
      <ul class="plain-list">
        {notes.map((note) => (
          <NoteListItem note={note} />
        ))}
      </ul>
      {notes.length === 0 ? <p class="muted">No notes yet.</p> : null}
    </ProjectSection>
  );
}

function NoteListItem({ note }: { note: NoteSummary }) {
  return (
    <li id={`note-${note.id}`}>
      <span class="note-date">{noteDate(note)}</span> <a href={`/notes/${note.id}`}>{note.title}</a>{" "}
      <TranscriptBadge kind={note.kind} />{" "}
      <button
        type="button"
        class="danger"
        hx-post={`/notes/${note.id}/delete`}
        hx-target="#notes"
        hx-swap="outerHTML"
        hx-confirm={`Delete the ${note.kind} “${note.title}”?`}
      >
        Delete
      </button>
    </li>
  );
}

/** A note's own page: full body rendered as Markdown, inline edit form and delete button. */
export function NotePage({
  note,
  edit,
  projects,
}: {
  note: Note;
  edit?: FormState;
  /** Every project, for the sidebar. */
  projects?: ProjectSummary[];
}) {
  const nav = projects === undefined ? undefined : { projects, active: note.projectId };
  return (
    <Layout title={note.title} nav={nav}>
      <p class="breadcrumbs">
        <a href={`/projects/${note.projectId}`}>← Back to project</a>
      </p>
      <h1>{note.title}</h1>
      {note.kind === "transcript" ? (
        <p>
          <TranscriptBadge kind={note.kind} />
        </p>
      ) : null}
      {note.meetingDate === null ? null : (
        <p class="meeting-date">Meeting date: {note.meetingDate}</p>
      )}
      <div class="note-body markdown">{raw(renderMarkdown(note.body))}</div>
      <details open={edit !== undefined}>
        <summary>Edit note</summary>
        <form method="post" action={`/notes/${note.id}`}>
          <FormError message={edit?.error} />
          <NoteFields
            kind={edit?.values.kind ?? note.kind}
            title={edit?.values.title ?? note.title}
            body={edit?.values.body ?? note.body}
            meetingDate={edit?.values.meeting_date ?? note.meetingDate ?? ""}
          />
          <button type="submit">Save</button>
        </form>
      </details>
      <button
        type="button"
        class="danger"
        hx-post={`/notes/${note.id}/delete`}
        hx-vals={JSON.stringify({ return_to: "project" })}
        hx-confirm={`Delete the ${note.kind} “${note.title}”?`}
      >
        Delete {note.kind}
      </button>
    </Layout>
  );
}

/**
 * Kind, title, body and meeting date. The date input is always rendered (no inline script under
 * the CSP to toggle it); the server ignores it for kind "note".
 */
function NoteFields({
  kind,
  title,
  body,
  meetingDate,
}: {
  kind: string;
  title: string;
  body: string;
  meetingDate: string;
}) {
  return (
    <>
      <label>
        Kind
        <select name="kind">
          <option value="note" selected={kind === "note"}>
            Note
          </option>
          <option value="transcript" selected={kind === "transcript"}>
            Transcript
          </option>
        </select>
      </label>
      <label>
        Title
        <input type="text" name="title" value={title} maxlength={LIMITS.noteTitleMax} />
      </label>
      <label>
        Body (Markdown)
        <textarea name="body" maxlength={LIMITS.noteBodyMax} rows={8}>
          {body}
        </textarea>
      </label>
      <label>
        Meeting date (transcripts only)
        <input type="date" name="meeting_date" value={meetingDate} />
      </label>
    </>
  );
}
