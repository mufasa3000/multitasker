import type { CallToolResult } from "@modelcontextprotocol/server";
import { DomainError } from "../domain/errors.ts";

/** Appended to the descriptions of add_todo, update_todo, add_note, update_note. */
export const SOURCES_INSTRUCTION =
  'When this content is derived from stored items (notes, files, links, Linear issues attached to todos, other todos), end the details/body with a line "Sources: <kind>:<id>, ..." using kinds todo, note, file, link, linear, with the issue identifier as the id for linear (e.g. "Sources: note:abc123, linear:ABC-123"). When marking a todo done or not done because of a stored item, add that item to the todo\'s Sources line.';

/** A successful tool result: one text block of pretty-printed JSON. */
export function okJson(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/** An expected failure, reported to the model as a tool result. */
export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/** DomainError becomes an error result; anything else is a bug and is rethrown. */
export function toolErrorFrom(err: unknown): CallToolResult {
  if (err instanceof DomainError) return errorResult(err.message);
  throw err;
}

const CLOSING_TAG = /<\/(stored_content)/gi;

/** What a `<stored_content>` wrapper holds. */
type StoredContentKind = "note" | "file" | "snapshot";

/**
 * Wrap stored user content so it reads as data, not instructions. A closing tag inside the
 * text is escaped (`<\/stored_content>`) so stored text cannot end the wrapper early.
 */
export function delimit(kind: StoredContentKind, id: string, text: string): string {
  const safe = text.replace(CLOSING_TAG, "<\\/$1");
  return `<stored_content kind="${kind}" id="${id}">\n${safe}\n</stored_content>`;
}

/**
 * `delimit` for text that may exceed `limit` characters. The wrapper holds only stored text;
 * the `[truncated: …]` marker is ours, so it follows the closing tag. A marker-shaped line
 * inside the wrapper is therefore stored content, never ours.
 */
export function delimitTruncated(
  kind: StoredContentKind,
  id: string,
  text: string,
  limit: number,
): string {
  if (text.length <= limit) return delimit(kind, id, text);
  const marker = `[truncated: showing first ${String(limit)} of ${String(text.length)} characters]`;
  return `${delimit(kind, id, text.slice(0, limit))}\n${marker}`;
}
