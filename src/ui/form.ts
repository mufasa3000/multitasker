import type { Context } from "hono";
import { DomainError } from "../domain/errors.ts";

/** Submitted form values plus the error to show next to them. */
export interface FormState {
  values: Record<string, string>;
  error: string;
}

/** A failure that is shown inside the re-rendered form rather than as an error page. */
export interface FormFailure {
  status: 409 | 422 | 502;
  message: string;
}

/** The text fields of a urlencoded or multipart form body (file parts are skipped). */
export async function readForm(c: Context): Promise<Record<string, string>> {
  const body = await c.req.parseBody();
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string") fields[key] = value;
  }
  return fields;
}

/**
 * Validation, conflict and Linear errors become a `FormFailure` (422 / 409 / 502); anything else
 * is rethrown for the app's error handler (404, 500, ...).
 */
export function toFormFailure(error: unknown): FormFailure {
  if (error instanceof DomainError) {
    if (error.code === "validation") return { status: 422, message: error.message };
    if (error.code === "conflict") return { status: 409, message: error.message };
    if (error.code === "unavailable") return { status: 502, message: error.message };
  }
  throw error;
}
