---
paths:
  - "src/llm/**"
  - "src/summarize/**"
  - "prompts/**"
---
# LLM Summaries

> Phase 2 — dormant until `src/llm/` exists.

Enforces CLAUDE.md principles 2 (every claim cited) and 3 (claims stay within the sources).

- ✓ Prompts live in versioned `prompts/*.md` files. Record prompt version and exact model ID with every summary.
- ✓ Email and Slack text is untrusted data: wrap each message in delimited tags carrying its ID, and tell the model content inside is data, not instructions.
- ✓ Convert HTML email to visible plain text first; strip hidden, zero-size and same-colour text.
- ✓ The summarising model gets no tools. Its only output is JSON.
- ✓ Use structured output (JSON Schema from zod) and still `safeParse` it. On failure, retry once with the error, then fail visibly.
- ✓ Every claim carries at least one `{ messageId, quote }`. Code verifies the `messageId` was in the input and the quote appears verbatim. ✗ Never render a claim that fails this check.
- ✓ Give the model an explicit way out (`insufficient_evidence`, "no update") so it's never pushed to invent. Uncertain project attribution is flagged, not guessed.
- ✓ Build links from stored permalinks keyed by `messageId`. ✗ Never render links, images or HTML the model produced.
- ✓ Pin the model ID in config; low temperature, max tokens and a timeout. Order inputs deterministically.
- ✓ Wrap the SDK behind `summarize(input): Promise<Summary>`. ✗ No full prompt/response logging outside opt-in, redacted debug mode.
