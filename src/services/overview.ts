import type {
  FilesService,
  LinksService,
  NotesService,
  OverviewService,
  ProjectsService,
  SlackThreadsService,
  TodosService,
} from "./types.ts";

export interface OverviewDeps {
  projects: Pick<ProjectsService, "get">;
  todos: Pick<TodosService, "list">;
  notes: Pick<NotesService, "list">;
  files: Pick<FilesService, "list">;
  links: Pick<LinksService, "list">;
  slackThreads: Pick<SlackThreadsService, "list">;
}

/**
 * Aggregates everything known about a project. Todos carry their Linear issue as cached; the
 * overview never calls Linear (`LinearSyncService.sync` refreshes the cache).
 */
export function createOverviewService({
  projects,
  todos,
  notes,
  files,
  links,
  slackThreads,
}: OverviewDeps): OverviewService {
  return {
    // A promise, so an unknown project rejects it instead of throwing synchronously.
    get(projectId) {
      return Promise.resolve().then(() => ({
        project: projects.get(projectId),
        todos: todos.list(projectId),
        notes: notes.list(projectId),
        files: files.list(projectId),
        links: links.list(projectId),
        slackThreads: slackThreads.list({ projectIds: [projectId], includeDone: true }),
      }));
    },
  };
}
