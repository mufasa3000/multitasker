import type { LinearTeam } from "../domain/linear-issue.ts";
import type {
  FileAttachment,
  FileContent,
  Link,
  Note,
  NoteSummary,
  Project,
  ProjectOverview,
  ProjectSummary,
  SlackThread,
  SlackThreadWithProject,
  Snapshot,
  SnapshotSummary,
  Todo,
  TodoWithProject,
} from "../domain/types.ts";

export interface ProjectsService {
  /** The Unassigned inbox first, then every other project alphabetically. */
  list(): ProjectSummary[];
  get(id: string): Project;
  /** The built-in Unassigned project, where imported Linear issues land. */
  inbox(): Project;
  create(input: unknown): Project;
  /** Rejects the inbox with a validation error: it can't be renamed. */
  update(id: string, input: unknown): Project;
  /** Rejects the inbox with a validation error: it can't be deleted. */
  remove(id: string): Promise<void>;
}
export interface TodoFilter {
  /** Only these projects; omitted or empty means every project. */
  projectIds?: readonly string[];
  /** Include done todos (default true). */
  includeDone?: boolean;
}
export interface TodosService {
  list(projectId: string): Todo[];
  /** Todos across projects with project names, open first, by priority then creation order. */
  listAcross(filter?: TodoFilter): TodoWithProject[];
  get(id: string): Todo;
  create(projectId: string, input: unknown): Todo;
  update(id: string, patch: unknown): Todo;
  toggle(id: string): Todo;
  remove(id: string): void;
  /** Move the todo to another project (any project, the inbox included). */
  move(id: string, projectId: string): Todo;
  /**
   * Attach the Linear issue at `url` (replacing any other), record it as seen, then try once to
   * fetch it. Re-attaching the issue the todo already has changes nothing. Rejects non-issue
   * URLs (validation) and issues attached to another todo (conflict).
   */
  attachIssue(id: string, url: unknown): Promise<Todo>;
  /** Remove the todo's Linear issue, if any. It stays seen, so an import won't bring it back. */
  detachIssue(id: string): Todo;
}
export interface NotesService {
  list(projectId: string): NoteSummary[];
  get(id: string): Note;
  create(projectId: string, input: unknown): Note;
  update(id: string, patch: unknown): Note;
  remove(id: string): void;
}
/** Summaries of what the owner worked on over a period. Saved over MCP, never edited. */
export interface SnapshotsService {
  /** Latest period end first, then newest saved first. */
  list(): SnapshotSummary[];
  get(id: string): Snapshot;
  create(input: unknown): Snapshot;
  remove(id: string): void;
}
/** What happened to one reported thread in a check of Slack. */
export type SlackThreadOutcome =
  /** Not tracked before: added, open. */
  | "added"
  /** Tracked: its details were refreshed. */
  | "updated"
  /** Done, but the report shows newer activity, so it is open again. */
  | "reopened"
  /** Done, with no newer activity: refreshed, still done. */
  | "still_done";
export interface SlackCheckResult {
  /** When the check was recorded. */
  checkedAt: string;
  /** One entry per reported thread, in the order reported. */
  threads: { thread: SlackThread; outcome: SlackThreadOutcome }[];
}
export interface SlackThreadFilter {
  /** Only these projects; omitted or empty means every project. */
  projectIds?: readonly string[];
  /** Include done threads (default false). */
  includeDone?: boolean;
}
/**
 * Slack threads that need the owner's attention. Claude reads Slack and reports them over MCP
 * (`recordCheck`); Multitasker never calls Slack. The owner files them under projects and marks
 * them done.
 */
export interface SlackThreadsService {
  /** Open first, then by priority, then the latest activity first. */
  list(filter?: SlackThreadFilter): SlackThreadWithProject[];
  get(id: string): SlackThread;
  /**
   * Record one check of Slack: add or refresh each reported thread (identified by channel and
   * thread ts) and remember when the check happened. A done thread reopens only when the report
   * shows activity after the latest it had. A new thread goes to its `projectId`, or the inbox; a
   * tracked one keeps its project. All or nothing: one invalid thread rejects the whole check.
   */
  recordCheck(threads: unknown): SlackCheckResult;
  /** When the last check was recorded; null before the first. */
  lastCheckAt(): string | null;
  setDone(id: string, done: boolean): SlackThread;
  /** File the thread under another project (any project, the inbox included). */
  move(id: string, projectId: string): SlackThread;
}
export interface UploadInput {
  originalName: string;
  mediaType: string;
  bytes: Uint8Array;
  description: unknown;
}
export interface FilesService {
  list(projectId: string): FileAttachment[];
  get(id: string): FileAttachment;
  upload(projectId: string, input: UploadInput): Promise<FileAttachment>;
  updateDescription(id: string, description: unknown): FileAttachment;
  read(id: string): Promise<{ file: FileAttachment; bytes: Uint8Array }>;
  getContent(
    id: string,
    opts: { imageLimitBytes: number },
  ): Promise<{ file: FileAttachment; content: FileContent }>;
  remove(id: string): Promise<void>;
}
export interface LinksService {
  list(projectId: string): Link[];
  get(id: string): Link;
  create(projectId: string, input: unknown): Link;
  update(id: string, input: unknown): Link;
  remove(id: string): void;
}
export interface LinearSyncOptions {
  /** Import now, even within the cache window (Linear's Retry-After still applies). */
  force?: boolean;
  /** Refresh only these todos' issues; by default the issues of every open todo. */
  todoIds?: readonly string[];
}
export interface LinearImportStatus {
  /** When the last successful import finished; null if none yet. */
  lastImportAt: string | null;
  /** Why the most recent import attempt failed; null if it succeeded or none was made. */
  importError: string | null;
}
export interface LinearSyncResult extends LinearImportStatus {
  /** Todos created in the inbox from newly seen issues. */
  imported: number;
  /** Attached issues fetched (successfully or not). */
  refreshed: number;
  /** Todos ticked because their issue moved into completed or canceled. */
  completed: number;
}
export interface LinearSyncService {
  /** Whether a Linear API key is configured. */
  configured(): boolean;
  /** Import my open issues if due (or forced), then refresh attached issues whose cache is due. */
  sync(opts?: LinearSyncOptions): Promise<LinearSyncResult>;
  status(): LinearImportStatus;
}
/** Where the Linear API key in use comes from. */
export type LinearKeySource = "environment" | "saved" | "none";
export interface LinearKeyService {
  source(): LinearKeySource;
  /**
   * Save the key (in the keychain) and use it from now on. Rejects an empty key (validation) and
   * any change while `LINEAR_API_KEY` is set (conflict).
   */
  save(apiKey: unknown): Promise<void>;
  /** Forget the saved key: Linear is then not configured. Conflict while `LINEAR_API_KEY` is set. */
  remove(): Promise<void>;
}
/** The teams the key's user belongs to, or why they couldn't be loaded. */
export type LinearTeamsResult = { ok: true; teams: LinearTeam[] } | { ok: false; reason: string };
/**
 * Creating a Linear issue from a todo: the only change Multitasker makes in Linear (CLAUDE.md
 * principle 1). Used by the web app when the owner asks for it; never offered over MCP.
 */
export interface LinearCreateService {
  /** The team new issues are created in; `null` until one is chosen. Reads only the database. */
  team(): LinearTeam | null;
  /** The key's user's teams, from Linear. */
  listTeams(): Promise<LinearTeamsResult>;
  /** Choose the team new issues go to; it must be one of `listTeams`. */
  chooseTeam(teamId: unknown): Promise<LinearTeam>;
  /**
   * Create an issue from the todo's title, details and priority in the chosen team, assigned to
   * the key's user and in the team's current cycle, then attach it to the todo. Rejects a todo
   * that already has an issue (conflict), a missing key or team (validation) and Linear failures
   * (unavailable).
   */
  createIssue(todoId: string): Promise<Todo>;
}
export interface OverviewService {
  get(projectId: string): Promise<ProjectOverview>;
}
/** Tells the web app when another process (an MCP session) has changed the data. */
export interface ChangesService {
  /** Changes whenever another process commits; equal values mean nothing changed in between. */
  version(): number;
}
export interface AppServices {
  projects: ProjectsService;
  todos: TodosService;
  notes: NotesService;
  snapshots: SnapshotsService;
  slackThreads: SlackThreadsService;
  files: FilesService;
  links: LinksService;
  linearSync: LinearSyncService;
  linearKey: LinearKeyService;
  linearCreate: LinearCreateService;
  overview: OverviewService;
  changes: ChangesService;
}
