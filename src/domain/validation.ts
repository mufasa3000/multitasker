import { z } from "zod";
import { DomainError } from "./errors.ts";
import { SLACK_TS_PATTERN, isLaterTs, isSlackPermalink } from "./slack-thread.ts";
import { DEFAULT_PRIORITY } from "./todo-priority.ts";

export const LIMITS = {
  projectNameMax: 200,
  projectDescriptionMax: 5_000,
  todoTitleMax: 500,
  todoDetailsMax: 20_000,
  noteTitleMax: 200,
  noteBodyMax: 2_000_000,
  snapshotTitleMax: 200,
  snapshotBodyMax: 2_000_000,
  descriptionMax: 2_000,
  linkTitleMax: 200,
  linkUrlMax: 2_000,
  linearApiKeyMax: 200,
  slackChannelIdMax: 40,
  slackChannelNameMax: 200,
  slackTitleMax: 200,
  slackSummaryMax: 2_000,
  slackThreadsPerCheckMax: 200,
} as const;

const required = (label: string) => `${label} is required`;
const tooLong = (label: string, max: number) =>
  `${label} must be at most ${String(max)} characters`;
const URL_MESSAGE = "URL must start with http:// or https://";
const DATE_MESSAGE = "meeting date must be YYYY-MM-DD";

/** Trimmed string that must be 1..max characters. */
const requiredText = (label: string, max: number) =>
  z
    .string({ error: required(label) })
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(1, { error: required(label) })
        .max(max, { error: tooLong(label, max) }),
    );

/** Trimmed string where empty becomes null; at most max characters. */
const optionalText = (label: string, max: number) =>
  z
    .string({ error: `${label} must be text` })
    .transform((value) => value.trim() || null)
    .pipe(
      z
        .string()
        .max(max, { error: tooLong(label, max) })
        .nullable(),
    );

const isCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const meetingDateText = z
  .string({ error: DATE_MESSAGE })
  .transform((value) => value.trim() || null)
  .pipe(z.string().refine(isCalendarDate, { error: DATE_MESSAGE }).nullable());

/** A required, trimmed `YYYY-MM-DD` calendar date. */
const requiredDate = (label: string) => {
  const message = `${label} must be YYYY-MM-DD`;
  return z
    .string({ error: message })
    .transform((value) => value.trim())
    .pipe(z.string().refine(isCalendarDate, { error: message }));
};

const urlText = requiredText("URL", LIMITS.linkUrlMax).refine(
  (value) => {
    if (!/^https?:\/\//i.test(value)) return false;
    try {
      return new URL(value).hostname !== "";
    } catch {
      return false;
    }
  },
  { error: URL_MESSAGE },
);

const NoteKindSchema = z.enum(["note", "transcript"], { error: "kind must be note or transcript" });

export const TodoPrioritySchema = z.enum(["low", "medium", "high"], {
  error: "priority must be low, medium or high",
});

/** Parse a bare value (not an object) with `schema`, reporting errors against `field`. */
const bareField = <T>(field: string, schema: z.ZodType<T>) =>
  z.unknown().transform((value, ctx) => {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      ctx.issues.push({ code: "custom", message: issue.message, input: value, path: [field] });
    }
    return z.NEVER;
  });

/** Bare-value schema (file descriptions); reports errors against the `description` field. */
export const DescriptionSchema = bareField(
  "description",
  requiredText("description", LIMITS.descriptionMax),
);

/**
 * Bare-value Linear URL to attach to a todo: trimmed and required; reports errors against the
 * `url` field. Whether it is an issue URL is checked by `parseLinearUrl`.
 */
export const LinearUrlSchema = bareField("url", requiredText("URL", LIMITS.linkUrlMax));

/**
 * Bare-value Linear API key: trimmed, required and without whitespace; reports errors against the
 * `api_key` field. Messages never echo the key.
 */
export const LinearApiKeySchema = bareField(
  "api_key",
  requiredText("API key", LIMITS.linearApiKeyMax).refine((value) => !/\s/.test(value), {
    error: "API key must not contain spaces",
  }),
);

export const ProjectInputSchema = z.object({
  name: requiredText("name", LIMITS.projectNameMax),
  description: optionalText("description", LIMITS.projectDescriptionMax)
    .nullish()
    .transform((value) => value ?? null),
});

export const TodoInputSchema = z.object({
  title: requiredText("title", LIMITS.todoTitleMax),
  details: optionalText("details", LIMITS.todoDetailsMax)
    .nullish()
    .transform((value) => value ?? null),
  priority: TodoPrioritySchema.nullish().transform((value) => value ?? DEFAULT_PRIORITY),
});

export const TodoPatchSchema = z.object({
  title: requiredText("title", LIMITS.todoTitleMax).optional(),
  details: optionalText("details", LIMITS.todoDetailsMax).nullish(),
  done: z.boolean({ error: "done must be true or false" }).optional(),
  priority: TodoPrioritySchema.optional(),
});

const MEETING_DATE_ON_NOTE = "meeting date is only allowed on transcripts";

export const NoteInputSchema = z
  .object({
    kind: NoteKindSchema,
    title: requiredText("title", LIMITS.noteTitleMax),
    body: requiredText("body", LIMITS.noteBodyMax),
    meetingDate: meetingDateText.nullish().transform((value) => value ?? null),
  })
  .refine((note) => note.kind === "transcript" || note.meetingDate === null, {
    error: MEETING_DATE_ON_NOTE,
    path: ["meetingDate"],
  });

export const NotePatchSchema = z
  .object({
    kind: NoteKindSchema.optional(),
    title: requiredText("title", LIMITS.noteTitleMax).optional(),
    body: requiredText("body", LIMITS.noteBodyMax).optional(),
    meetingDate: meetingDateText.nullish(),
  })
  .refine((patch) => patch.kind !== "note" || (patch.meetingDate ?? null) === null, {
    error: MEETING_DATE_ON_NOTE,
    path: ["meetingDate"],
  });

export const SnapshotInputSchema = z
  .object({
    title: requiredText("title", LIMITS.snapshotTitleMax),
    periodStart: requiredDate("period start"),
    periodEnd: requiredDate("period end"),
    body: requiredText("body", LIMITS.snapshotBodyMax),
  })
  .refine((snapshot) => snapshot.periodStart <= snapshot.periodEnd, {
    error: "period start must not be after period end",
    path: ["periodEnd"],
  });

export const LinkInputSchema = z.object({
  url: urlText,
  title: requiredText("title", LIMITS.linkTitleMax),
  description: requiredText("description", LIMITS.descriptionMax),
});

/** A trimmed Slack message ts, e.g. `1797579207.303329`. */
const slackTs = (label: string) => {
  const message = `${label} must be a Slack message ts such as 1797579207.303329`;
  return z
    .string({ error: message })
    .transform((value) => value.trim())
    .pipe(z.string().regex(SLACK_TS_PATTERN, { error: message }));
};

const SLACK_CHANNEL_ID_MESSAGE = "channel ID must be a Slack channel ID such as C0123ABCD";

/**
 * One thread Claude reports from a check of Slack. `projectId` is where a new thread is filed
 * (the inbox when null); a thread already tracked keeps its project.
 */
export const SlackThreadInputSchema = z
  .object({
    channelId: z
      .string({ error: SLACK_CHANNEL_ID_MESSAGE })
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .max(LIMITS.slackChannelIdMax, { error: SLACK_CHANNEL_ID_MESSAGE })
          .regex(/^[A-Z0-9]+$/, { error: SLACK_CHANNEL_ID_MESSAGE }),
      ),
    threadTs: slackTs("thread ts"),
    latestTs: slackTs("latest ts"),
    channelName: requiredText("channel name", LIMITS.slackChannelNameMax),
    permalink: requiredText("permalink", LIMITS.linkUrlMax).refine(isSlackPermalink, {
      error: "permalink must be a Slack link (https://<workspace>.slack.com/archives/...)",
    }),
    title: requiredText("title", LIMITS.slackTitleMax),
    summary: requiredText("summary", LIMITS.slackSummaryMax),
    priority: TodoPrioritySchema.nullish().transform((value) => value ?? DEFAULT_PRIORITY),
    projectId: z
      .string({ error: "project ID must be text" })
      .nullish()
      .transform((value) => {
        const trimmed = value?.trim() ?? "";
        return trimmed === "" ? null : trimmed;
      }),
  })
  .refine((thread) => !isLaterTs(thread.threadTs, thread.latestTs), {
    error: "latest ts must not be before thread ts",
    path: ["latestTs"],
  });

export type SlackThreadInput = z.infer<typeof SlackThreadInputSchema>;

/** The threads of one check of Slack; each is parsed with `SlackThreadInputSchema`. */
export const SlackCheckInputSchema = bareField(
  "threads",
  z.array(z.unknown(), { error: "threads must be a list" }).max(LIMITS.slackThreadsPerCheckMax, {
    error: `a check holds at most ${String(LIMITS.slackThreadsPerCheckMax)} threads`,
  }),
);

/**
 * Parse untrusted input with a schema. The first issue becomes a `DomainError("validation")`
 * whose `field` is the offending top-level key. `at` names the input when it is one item of a
 * list, e.g. `threads[2]`, and prefixes the message with it.
 */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown, at?: string): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const key = issue?.path[0];
  const message = issue?.message ?? "input is invalid";
  throw new DomainError(
    "validation",
    at === undefined ? message : `${at}: ${message}`,
    typeof key === "string" ? key : undefined,
  );
}
