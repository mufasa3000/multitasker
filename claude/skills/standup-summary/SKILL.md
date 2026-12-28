---
name: standup-summary
description: Sum up what the user has been doing recently, for their morning stand-up, from their Linear issues, git commits and pull requests, and Slack messages they sent. Use when they ask for a stand-up summary, what they did yesterday or since the last stand-up, or what to say in the morning meeting. Optional argument: days to look back, or a YYYY-MM-DD start date.
---

Gather what the user worked on since the last stand-up and write a short summary they can read out loud.

## 1. Window, commits and PRs

Run the bundled script first. Pass `$ARGUMENTS` through if it is a number of days or a date; otherwise run it with no argument.

```bash
~/.claude/skills/standup-summary/gather-git.sh $ARGUMENTS
```

The first line is `WINDOW_SINCE=<YYYY-MM-DD>`. Use that date for the other two sources. By default the window starts at the previous workday, so Friday when today is Monday.

## 2. Linear and Slack (call these in parallel)

**Linear** (claude.ai Linear connector):
- `list_issues` with assignee `me`, `updatedAt` = WINDOW_SINCE, orderBy `updatedAt`, limit 50, fields `title, status, statusType, url, project, startedAt, completedAt, updatedAt`.
- An update alone doesn't mean the user worked on it (syncs and bots also bump issues). Count an issue as worked on if:
  - it was started or completed in the window, or
  - it moved to a review or done status, or
  - commits, PRs or Slack messages in the window mention it.
  Leave the other issues out of "Since last stand-up". In-progress issues can still go under "Today".

**Slack** (Slack plugin, `slack_search_public_and_private`):
- query `from:me after:<the day before WINDOW_SINCE>`. Slack's `after:` excludes the date you give it. Use sort `timestamp`, `response_format` concise, limit 20.
- Follow the cursor until messages are older than WINDOW_SINCE, or you have 100 messages.
- Skip acknowledgements and small talk ("yes", "thanks", emoji-only replies).
- Use `slack_read_thread` only when a message makes no sense without its thread.

If a source fails or isn't connected, say which one and carry on with the rest.

## 3. Correlate

- Linear identifiers (e.g. ABC-123) show up in branch names, PR titles and commit messages. Group commits, PRs and Slack messages under the issue they belong to.
- Group the rest by topic: repo, channel or theme. Merge duplicates. Never list commit hashes. Describe what changed, not every commit.

## 4. Write the summary

Write it in the chat, in English (translate Swedish messages). Keep it short enough to say in about a minute.

**Since <weekday of WINDOW_SINCE>**
- One bullet per piece of work: what moved and where it stands, e.g. "[ABC-123](url) sign-up form: merged #57 (client-side validation); #58 (tracking events) is in review".
- Reviews: "Reviewed #52 and #53 (alex), infrastructure#118 (sam)". Write GitHub handles without `@`.
- Other: support questions, discussions and decisions from Slack, one line each.

**Today**
- In-progress issues and open PRs waiting on review or fixes, as likely next steps. Don't make up plans.

**Blockers**
- Issues in a Blocked status, or things the messages say the user is waiting on. Write "None" if there aren't any.

Rules:
- Every bullet must come from something you found. Link issue identifiers and PR numbers.
- Read-only: don't post to Slack, change Linear issues, or touch the repos. If the user then asks to share the summary, offer a Slack draft (`slack_send_message_draft`) rather than sending it.
