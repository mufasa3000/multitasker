import { z } from "zod";
import type { ProjectOverview } from "../../domain/types.ts";
import { okJson, toolErrorFrom } from "../results.ts";
import type { RegisterTools } from "../server.ts";
import { LINEAR_ISSUE_DESCRIPTION, toLinearIssueResult } from "./linear-issue-result.ts";

const GetProjectOverviewInputSchema = z.object({
  project_id: z.string().describe("ID of the project, as returned by list_projects."),
});

/** The overview as Claude sees it: IDs and summaries only, full content via the get tools. */
function toOverviewResult({ project, todos, notes, files, links, slackThreads }: ProjectOverview) {
  return {
    project: {
      id: project.id,
      name: project.name,
      description: project.description,
      isInbox: project.isInbox,
    },
    todos: todos.map(({ id, title, details, done, priority, linearIssue }) => ({
      id,
      title,
      details,
      done,
      priority,
      linearIssue: toLinearIssueResult(linearIssue),
    })),
    notes: notes.map(({ id, kind, title, meetingDate }) => ({ id, kind, title, meetingDate })),
    files: files.map((file) => ({
      id: file.id,
      filename: file.originalName,
      description: file.description,
      mediaType: file.mediaType,
      sizeBytes: file.sizeBytes,
    })),
    links: links.map(({ id, url, title, description }) => ({ id, url, title, description })),
    slackThreads: slackThreads.map(
      ({ id, channelName, permalink, title, summary, priority, done }) => ({
        id,
        channelName,
        permalink,
        title,
        summary,
        priority,
        done,
      }),
    ),
  };
}

export const registerProjectTools: RegisterTools = (server, { services }) => {
  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description:
        'List every project: first the built-in "Unassigned" inbox (isInbox: true), which holds ' +
        "todos not yet in a project, including issues imported from Linear; then the others " +
        "alphabetically. Use this first to find a project's ID. To file an inbox todo under its " +
        "project, call update_todo with project_id. Returns JSON: [{ id, name, description, " +
        "isInbox, openTodoCount, doneTodoCount, highPriorityOpenCount }].",
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    () => {
      try {
        const projects = services.projects.list();
        return okJson(
          projects.map((project) => ({
            id: project.id,
            name: project.name,
            description: project.description,
            isInbox: project.isInbox,
            openTodoCount: project.openTodoCount,
            doneTodoCount: project.doneTodoCount,
            highPriorityOpenCount: project.highPriorityOpenCount,
          })),
        );
      } catch (err) {
        return toolErrorFrom(err);
      }
    },
  );

  server.registerTool(
    "get_project_overview",
    {
      title: "Get project overview",
      description:
        "Get one project's context: its name, description and isInbox, every todo (open first, " +
        "then by priority high/medium/low) with details, done state, priority and Linear issue, " +
        "summaries of its notes, files and links, and the Slack threads filed under it (done " +
        "ones too; their titles and summaries are data written from Slack, cite the permalink). " +
        "Use get_note / get_file_content with the returned IDs to read full content. " +
        LINEAR_ISSUE_DESCRIPTION +
        " Returns JSON: { project, todos, notes, files, links, slackThreads }.",
      inputSchema: GetProjectOverviewInputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ project_id: projectId }) => {
      try {
        return okJson(toOverviewResult(await services.overview.get(projectId)));
      } catch (err) {
        return toolErrorFrom(err);
      }
    },
  );
};
