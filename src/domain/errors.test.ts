import { describe, expect, test } from "bun:test";
import { DomainError, notFound } from "./errors.ts";

describe("DomainError", () => {
  test("carries code, message and optional field", () => {
    const err = new DomainError("validation", "name is required", "name");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("DomainError");
    expect(err.code).toBe("validation");
    expect(err.message).toBe("name is required");
    expect(err.field).toBe("name");
  });

  test("notFound builds a not_found error naming the entity and ID", () => {
    const err = notFound("todo", "abc123");
    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe("not_found");
    expect(err.message).toBe('No todo with ID "abc123"');
    expect(err.field).toBeUndefined();
  });
});
