/** `unavailable`: an external service (Linear) failed to do what was asked. */
export type DomainErrorCode =
  "validation" | "not_found" | "conflict" | "too_large" | "storage_missing" | "unavailable";

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const notFound = (what: string, id: string) =>
  new DomainError("not_found", `No ${what} with ID "${id}"`);
