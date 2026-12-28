---
paths:
  - "src/sources/**"
---
# External Integrations (Linear, Email, Slack)

> Linear issues attach to todos and are imported into the Unassigned inbox. Email and Slack are phase 2.

Enforces CLAUDE.md principle 1 (read-only, with one owner-triggered exception) and supports principle 4 (nothing slips through).

- ✓ Linear: `@linear/sdk` with a personal API key created with **Read** and **Create issues** permissions only. Only `src/sources/linear/` imports the SDK. The reader exports read functions only; the writer exports exactly `createMyIssue`, which calls only the SDK's `createIssue`, and only the web app's "Create Linear issue" reaches it. ✗ Never call any other SDK mutation (`update*`, `delete*`, `archive*`, other `create*`, …), and never expose a Linear write over MCP.
- ✓ Read scopes only for the rest. Slack: `channels:history`, `groups:history`, `im:history`, `mpim:history`, `channels:read`, `users:read`. Gmail: `gmail.readonly`. Graph: delegated `Mail.Read` (+ `User.Read`, `offline_access`). ✗ Never Linear `write`/`comments:create`/`admin` (`issues:create` only for the writer above), Slack `chat:write`, `gmail.modify`/`send`/`compose`, `Mail.ReadWrite`/`Mail.Send`, or application permissions.
- ✓ Keep scopes in one constant, with a unit test that fails if any write scope appears.
- ✓ Enforce read-only in code as well: connectors expose only list/get (Linear's writer aside); SDK clients sit behind an allowlist of the methods they may call.
- ✓ Follow pagination to the end (Linear `pageInfo.endCursor`, Slack `next_cursor`, Gmail `nextPageToken`, Graph `@odata.nextLink`). ✗ Never assume page 1 is complete.
- ✓ Sync incrementally from stored checkpoints (Slack `oldest` per channel, Gmail `historyId` with full resync on 404, Graph delta links).
- ✓ On 429, wait what `Retry-After` says; otherwise exponential backoff with jitter and capped attempts. Retry only 429/5xx/network errors. ✗ Never retry auth or validation errors.
- ✓ Cap concurrency per provider; put `AbortSignal.timeout()` on every request.
- ✓ zod-parse every payload into a normalised domain type. Keep stable IDs and permalinks — citations depend on them.
- ✓ Register Slack as an internal (non-distributed) app; distributed non-Marketplace apps get heavily rate-limited `conversations.history`.
- ✗ Never log tokens, auth headers, or message bodies/subjects. Log IDs only.
