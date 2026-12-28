export type NoteKind = "note" | "transcript";
export type TodoPriority = "low" | "medium" | "high";
export interface Project {
  id: string;
  name: string;
  description: string | null;
  /** The built-in Unassigned project: listed first, cannot be renamed or deleted. */
  isInbox: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface ProjectSummary extends Project {
  openTodoCount: number;
  doneTodoCount: number;
  highPriorityOpenCount: number;
}
export interface Todo {
  id: string;
  projectId: string;
  title: string;
  details: string | null;
  done: boolean;
  priority: TodoPriority;
  /** The attached Linear issue as last cached; reading a todo never calls Linear. */
  linearIssue: TodoLinearIssue | null;
  createdAt: string;
  updatedAt: string;
}
/** A todo listed across projects, carrying its project's name. */
export interface TodoWithProject extends Todo {
  projectName: string;
}
export interface Note {
  id: string;
  projectId: string;
  kind: NoteKind;
  title: string;
  body: string;
  meetingDate: string | null;
  createdAt: string;
  updatedAt: string;
}
export type NoteSummary = Omit<Note, "body">;
/** What the owner worked on over a period (`YYYY-MM-DD` to `YYYY-MM-DD`), across projects. */
export interface Snapshot {
  id: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  /** Markdown. */
  body: string;
  createdAt: string;
}
export type SnapshotSummary = Omit<Snapshot, "body">;
/**
 * A Slack thread (or direct message) that needs the owner's attention, as Claude last reported
 * it after reading Slack. Multitasker never calls Slack; `permalink` is the citation.
 */
export interface SlackThread {
  id: string;
  /** The project it is filed under; new threads start in the Unassigned inbox. */
  projectId: string;
  /** Slack's channel ID (C…, G… or D…). With `threadTs`, the thread's identity. */
  channelId: string;
  /** The ts of the thread's root message (or of the message, when it has no thread). */
  threadTs: string;
  /** The ts of the latest message Claude saw; later activity in a done thread reopens it. */
  latestTs: string;
  /** Where it happened, as Claude names it, e.g. "#team-growth" or "DM with Ada". */
  channelName: string;
  /** An https link into the Slack workspace. */
  permalink: string;
  title: string;
  /** Plain text: what is asked of the owner, or why it needs them. */
  summary: string;
  priority: TodoPriority;
  /** Handled by the owner; stays done until Claude reports newer activity. */
  done: boolean;
  createdAt: string;
  updatedAt: string;
}
/** A Slack thread listed across projects, carrying its project's name. */
export interface SlackThreadWithProject extends SlackThread {
  projectName: string;
}
export interface FileAttachment {
  id: string;
  projectId: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  description: string;
  storageKey: string;
  createdAt: string;
  updatedAt: string;
}
export interface Link {
  id: string;
  projectId: string;
  url: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}
/** What Linear said about an issue when it was last fetched. */
export interface LinearIssueSnapshot {
  identifier: string;
  url: string;
  title: string;
  /** The workflow state's name, e.g. "In Progress". */
  status: string;
  /** The workflow state's type, e.g. "started" or "completed"; null when unknown. */
  stateType: string | null;
  assignee: string | null;
  /** Linear's priority mapped to a todo priority; null when the issue has none. */
  priority: TodoPriority | null;
  fetchedAt: string;
}
export type LinearState = "fresh" | "stale" | "couldnt_load" | "not_configured";
/** A todo's Linear issue with the state of its cached values. */
export interface TodoLinearIssue {
  /** Uppercased, e.g. ABC-123. */
  identifier: string;
  url: string;
  snapshot: LinearIssueSnapshot | null;
  state: LinearState;
  /** Why the values are stale or missing; null when fresh. */
  reason: string | null;
}
export type FileContent =
  | { kind: "text"; text: string }
  | { kind: "image"; mediaType: string; base64: string }
  | { kind: "unavailable"; reason: string };
export interface ProjectOverview {
  project: Project;
  todos: Todo[];
  notes: NoteSummary[];
  files: FileAttachment[];
  links: Link[];
  /** Open first, then by priority, then latest activity first. */
  slackThreads: SlackThread[];
}
