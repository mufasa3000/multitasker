import { DomainError, notFound } from "../domain/errors.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import type { Project } from "../domain/types.ts";
import { ProjectInputSchema, parseInput } from "../domain/validation.ts";
import type { FileStore } from "../storage/file-store.ts";
import type { ProjectsRepo } from "../storage/projects-repo.ts";
import type { ProjectsService } from "./types.ts";

export interface ProjectsDeps {
  repo: ProjectsRepo;
  files: FileStore;
  ids: IdGenerator;
  clock: Clock;
}

const duplicateName = () =>
  new DomainError("conflict", "A project with that name already exists", "name");

const inboxIsFixed = () =>
  new DomainError("validation", "The Unassigned project can't be renamed or deleted");

export function createProjectsService({ repo, files, ids, clock }: ProjectsDeps): ProjectsService {
  const require = (id: string): Project => {
    const project = repo.find(id);
    if (project === null) throw notFound("project", id);
    return project;
  };

  /** The project, unless it is the inbox, which can't be changed. */
  const requireEditable = (id: string): Project => {
    const project = require(id);
    if (project.isInbox) throw inboxIsFixed();
    return project;
  };

  return {
    list: () => repo.list(),

    get: require,

    inbox() {
      const inbox = repo.findInbox();
      // Migration 004 creates it and nothing deletes it, so this means a damaged database.
      if (inbox === null) throw new Error("The Unassigned project is missing from the database");
      return inbox;
    },

    create(input) {
      const { name, description } = parseInput(ProjectInputSchema, input);
      return repo.transaction(() => {
        if (repo.nameTaken(name)) throw duplicateName();
        const now = clock.now().toISOString();
        const project: Project = {
          id: ids(),
          name,
          description,
          isInbox: false,
          createdAt: now,
          updatedAt: now,
        };
        repo.insert(project);
        return project;
      });
    },

    update(id, input) {
      const { name, description } = parseInput(ProjectInputSchema, input);
      return repo.transaction(() => {
        const existing = requireEditable(id);
        if (repo.nameTaken(name, id)) throw duplicateName();
        const project: Project = {
          ...existing,
          name,
          description,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(project);
        return project;
      });
    },

    async remove(id) {
      const storageKeys = repo.transaction(() => {
        requireEditable(id);
        const keys = repo.listStorageKeys(id);
        repo.delete(id);
        return keys;
      });
      // Rows are gone (cascade); now delete the stored copies. `remove` ignores missing files.
      for (const key of storageKeys) await files.remove(key);
    },
  };
}
