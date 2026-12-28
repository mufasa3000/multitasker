import { DomainError, notFound } from "../domain/errors.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import { sortNotesByDate } from "../domain/note-date.ts";
import type { Note } from "../domain/types.ts";
import { NoteInputSchema, NotePatchSchema, parseInput } from "../domain/validation.ts";
import type { NotesRepo } from "../storage/notes-repo.ts";
import type { NotesService } from "./types.ts";

export interface NotesDeps {
  repo: NotesRepo;
  ids: IdGenerator;
  clock: Clock;
}

const meetingDateOnNote = () =>
  new DomainError("validation", "meeting date is only allowed on transcripts", "meetingDate");

export function createNotesService({ repo, ids, clock }: NotesDeps): NotesService {
  const require = (id: string): Note => {
    const note = repo.find(id);
    if (note === null) throw notFound("note", id);
    return note;
  };

  const requireProject = (projectId: string): void => {
    if (!repo.projectExists(projectId)) throw notFound("project", projectId);
  };

  return {
    list(projectId) {
      requireProject(projectId);
      return sortNotesByDate(repo.list(projectId));
    },

    get: require,

    create(projectId, input) {
      const { kind, title, body, meetingDate } = parseInput(NoteInputSchema, input);
      return repo.transaction(() => {
        requireProject(projectId);
        const now = clock.now().toISOString();
        const note: Note = {
          id: ids(),
          projectId,
          kind,
          title,
          body,
          meetingDate,
          createdAt: now,
          updatedAt: now,
        };
        repo.insert(note);
        return note;
      });
    },

    update(id, patch) {
      const changes = parseInput(NotePatchSchema, patch);
      return repo.transaction(() => {
        const existing = require(id);
        const kind = changes.kind ?? existing.kind;
        const requestedDate =
          changes.meetingDate === undefined ? existing.meetingDate : changes.meetingDate;
        // A note of kind "note" never carries a meeting date: an explicit one is an error,
        // an inherited one (transcript changed to note) is dropped.
        if (kind === "note" && changes.meetingDate != null) throw meetingDateOnNote();
        const note: Note = {
          ...existing,
          kind,
          title: changes.title ?? existing.title,
          body: changes.body ?? existing.body,
          meetingDate: kind === "note" ? null : requestedDate,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(note);
        return note;
      });
    },

    remove(id) {
      repo.transaction(() => {
        require(id);
        repo.delete(id);
      });
    },
  };
}
