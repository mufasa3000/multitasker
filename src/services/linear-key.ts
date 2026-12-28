import { DomainError } from "../domain/errors.ts";
import { LinearApiKeySchema, parseInput } from "../domain/validation.ts";
import type { LinearReader, LinearWriter } from "../sources/linear/types.ts";
import type { LinearKeyStore } from "../storage/linear-key-store.ts";
import type { LinearKeyService, LinearKeySource } from "./types.ts";

export interface LinearKeyDeps {
  store: LinearKeyStore;
  /** `LINEAR_API_KEY`: when set it is used and the saved key can't be changed. */
  envKey: string | null;
  /** The key in `store` when the process started (read only without `envKey`). */
  savedKey: string | null;
  makeReader: (apiKey: string) => LinearReader;
  makeWriter: (apiKey: string) => LinearWriter;
}

const SET_IN_ENVIRONMENT =
  "LINEAR_API_KEY is set in the environment; remove it there to manage the key here";

interface Current {
  source: LinearKeySource;
  reader: LinearReader | null;
  writer: LinearWriter | null;
}

/**
 * Which Linear API key is in use: `LINEAR_API_KEY` if set, else the one saved in the web app.
 * Saving or removing a key takes effect at once; `reader` and `writer` always return the current
 * key's.
 */
export function createLinearKeyService({
  store,
  envKey,
  savedKey,
  makeReader,
  makeWriter,
}: LinearKeyDeps) {
  const using = (source: LinearKeySource, key: string | null): Current =>
    key === null
      ? { source, reader: null, writer: null }
      : { source, reader: makeReader(key), writer: makeWriter(key) };

  let current: Current;
  if (envKey !== null) current = using("environment", envKey);
  else if (savedKey !== null) current = using("saved", savedKey);
  else current = using("none", null);

  const requireNotFromEnvironment = (): void => {
    if (current.source === "environment") throw new DomainError("conflict", SET_IN_ENVIRONMENT);
  };

  const service: LinearKeyService = {
    source: () => current.source,

    async save(input) {
      requireNotFromEnvironment();
      const key = parseInput(LinearApiKeySchema, input);
      await store.set(key);
      current = using("saved", key);
    },

    async remove() {
      requireNotFromEnvironment();
      await store.remove();
      current = using("none", null);
    },
  };

  return {
    service,
    reader: (): LinearReader | null => current.reader,
    writer: (): LinearWriter | null => current.writer,
  };
}
