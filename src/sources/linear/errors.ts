// Maps Linear SDK errors to `LinearFetchError`s whose messages are fit to show (never the key).
import {
  AuthenticationLinearError,
  ForbiddenLinearError,
  InvalidInputLinearError,
  LinearError,
  NetworkLinearError,
  RatelimitedLinearError,
} from "@linear/sdk";
import { LinearFetchError } from "./types.ts";

interface Failure {
  reason: LinearFetchError["reason"];
  message: string;
}

/** What a forbidden or invalid request means to the caller, e.g. "not found" for reads. */
export interface ErrorMessages {
  forbidden: Failure;
  invalidInput: Failure;
}

const NOT_FOUND: Failure = { reason: "not_found", message: "not found in Linear (or no access)" };
const READ_MESSAGES: ErrorMessages = { forbidden: NOT_FOUND, invalidInput: NOT_FOUND };

function toFetchError(error: unknown, messages: ErrorMessages): LinearFetchError {
  const fail = (reason: LinearFetchError["reason"], message: string, retryAfterMs?: number) => {
    const mapped = new LinearFetchError(reason, message, retryAfterMs);
    mapped.cause = error;
    return mapped;
  };
  if (error instanceof AuthenticationLinearError) {
    return fail("unauthorized", "Linear rejected the API key");
  }
  if (error instanceof ForbiddenLinearError) {
    return fail(messages.forbidden.reason, messages.forbidden.message);
  }
  if (error instanceof InvalidInputLinearError) {
    return fail(messages.invalidInput.reason, messages.invalidInput.message);
  }
  if (error instanceof RatelimitedLinearError) {
    // The SDK reports Retry-After in seconds.
    const retryAfterMs =
      error.retryAfter === undefined ? undefined : Math.round(error.retryAfter * 1000);
    return fail("rate_limited", "rate-limited by Linear", retryAfterMs);
  }
  // The SDK wraps every HTTP response error in a LinearError; anything else means the request
  // never got a response (e.g. fetch failed).
  if (error instanceof NetworkLinearError || !(error instanceof LinearError)) {
    return fail("network", "Linear is unreachable");
  }
  return fail("unknown", "Linear request failed");
}

/** Run `request`, turning any failure into a `LinearFetchError`; `LinearFetchError`s pass as is. */
export async function mapLinearErrors<T>(
  request: () => Promise<T>,
  messages: ErrorMessages = READ_MESSAGES,
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof LinearFetchError) throw error;
    throw toFetchError(error, messages);
  }
}
