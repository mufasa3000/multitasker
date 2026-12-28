---
name: sync-todos
description: Two-way sync between Multitasker todos and the Slack List "My todos (Multitasker)". Use when the user asks to sync their todos with Slack. Also run headless every 30 min by the launchd job local.claude.todo-sync.
---

Sync the owner's open Multitasker todos with the Slack List `<LIST_ID>` ("My todos (Multitasker)").

Setup: create a Slack List with the columns below and replace both `<LIST_ID>`s in this file with its ID (the `F…` part of the list's link).

List columns: Task (text), Priority (select: high / medium / low), Project (text), Linear (text), Multitasker ID (text), Completed (checkbox), Assignee, Due Date.

## 1. Read both sides

- `list_todos` with limit 200, following `nextCursor` until it is null. These are the OPEN todos, keyed by `id`.
- `slack_read_list` with list_id `<LIST_ID>`, following `next_cursor` until there are no more pages. Ignore subtasks.

Read everything before changing anything.

## 2. Reconcile

The rule: if a todo is done on either side, it is done on both. Otherwise, Multitasker wins for title, priority, project and Linear.

For each row in the list:

- **No Multitasker ID, Task not empty, not Completed** (created in Slack): `add_todo` with project_id `inbox`, title = Task, priority = the row's Priority (medium if empty). Then update the row: Multitasker ID = the new todo's id, Project = "Unassigned", Priority = the priority used.
- **No Multitasker ID and Completed**: leave it alone.
- **ID is an open todo, row Completed**: `update_todo` with done = true.
- **ID is an open todo, row not Completed**: make Task, Priority, Project and Linear match the todo (see formats below). Update the row only if a value actually differs. Ignore markdown escaping and whitespace when you compare.
- **ID is not an open todo, row not Completed** (closed in Multitasker): set Completed = true on the row.
- **ID is not an open todo, row Completed**: nothing to do.
- **Two rows with the same ID**: sync the first one only and mention the duplicate in the summary.

For each open todo that has no row, add a row with Task, Priority, Project, Linear and Multitasker ID.

Formats:
- Priority: the todo's priority (`high`, `medium` or `low`).
- Project: the todo's `projectName`.
- Linear: `[<identifier>](<url>) · <status>` if `linearIssue` is set, otherwise empty.

## 3. Constraints

- Never delete rows or todos. Never touch Assignee or Due Date. Never edit any other list, and never post messages.
- If a call fails, skip that item, carry on, and report it.

## 4. Output

End with one line:
`sync: +<rows added> rows, +<todos created> todos, <todos closed> closed in Multitasker, <rows ticked> ticked in Slack, <rows updated> updated, <errors> errors`
