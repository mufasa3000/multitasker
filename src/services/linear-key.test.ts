import { describe, expect, test } from "bun:test";
import { fakeLinearReader, fakeLinearWriter, memoryKeyStore } from "../../test/fake-linear.ts";
import { DomainError } from "../domain/errors.ts";
import type { LinearReader } from "../sources/linear/types.ts";
import { createLinearKeyService } from "./linear-key.ts";

/** The service on an in-memory store; `madeFor` lists the keys readers were made for. */
function setup({
  envKey = null,
  savedKey = null,
}: { envKey?: string | null; savedKey?: string | null } = {}) {
  const keys = memoryKeyStore(savedKey);
  const madeFor: string[] = [];
  const readers = new Map<string, LinearReader>();
  const linearKey = createLinearKeyService({
    store: keys.store,
    envKey,
    savedKey,
    makeReader: (apiKey) => {
      madeFor.push(apiKey);
      const reader = fakeLinearReader().reader;
      readers.set(apiKey, reader);
      return reader;
    },
    makeWriter: () => fakeLinearWriter().writer,
  });
  return { ...linearKey, stored: keys.state, madeFor, readers };
}

async function rejection(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("expected a DomainError");
}

describe("Linear key service", () => {
  test("without a key: source none and no reader", () => {
    const { service, reader } = setup();
    expect(service.source()).toBe("none");
    expect(reader()).toBeNull();
  });

  test("starts with the saved key", () => {
    const { service, reader, madeFor, readers } = setup({ savedKey: "lin_api_saved" });
    expect(service.source()).toBe("saved");
    expect(madeFor).toEqual(["lin_api_saved"]);
    expect(reader()).toBe(readers.get("lin_api_saved") ?? null);
  });

  test("save stores the trimmed key and its reader takes over at once", async () => {
    const { service, reader, stored, readers } = setup({ savedKey: "lin_api_old" });
    await service.save("  lin_api_new  ");
    expect(stored.key).toBe("lin_api_new");
    expect(service.source()).toBe("saved");
    expect(reader()).toBe(readers.get("lin_api_new") ?? null);
  });

  test("save rejects an empty key or one with spaces, without echoing it", async () => {
    const { service, stored } = setup();
    expect((await rejection(service.save("   "))).message).toBe("API key is required");
    const spaced = await rejection(service.save("lin_api secret"));
    expect(spaced).toMatchObject({ code: "validation", field: "api_key" });
    expect(spaced.message).not.toContain("secret");
    expect(stored.key).toBeNull();
    expect(service.source()).toBe("none");
  });

  test("remove forgets the key: no reader any more", async () => {
    const { service, reader, stored } = setup({ savedKey: "lin_api_saved" });
    await service.remove();
    expect(stored.key).toBeNull();
    expect(service.source()).toBe("none");
    expect(reader()).toBeNull();
  });

  test("LINEAR_API_KEY wins and can't be changed or removed here", async () => {
    const { service, reader, stored, madeFor } = setup({ envKey: "lin_api_env" });
    expect(service.source()).toBe("environment");
    expect(madeFor).toEqual(["lin_api_env"]);
    expect((await rejection(service.save("lin_api_new"))).code).toBe("conflict");
    expect((await rejection(service.remove())).code).toBe("conflict");
    expect(stored.key).toBeNull();
    expect(reader()).not.toBeNull();
  });
});
