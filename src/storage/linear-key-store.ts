/** Where the Linear API key saved in the web app is kept. */
export interface LinearKeyStore {
  /** The saved key, or `null` when none is saved. */
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
  /** Forget the saved key; does nothing when none is saved. */
  remove(): Promise<void>;
}

const SERVICE = "multitasker";

/**
 * The Linear API key in the OS keychain (macOS Keychain via `Bun.secrets`). The entry is named
 * after the data directory, so each data directory, a test's temporary one included, has its own
 * key. Failures never carry the key.
 */
export function createKeychainKeyStore(dataDir: string): LinearKeyStore {
  const entry = { service: SERVICE, name: `linear-api-key:${dataDir}` };
  const failed = (action: string, cause: unknown) =>
    new Error(`Couldn't ${action} the Linear API key in the keychain`, { cause });

  return {
    async get() {
      try {
        const key = await Bun.secrets.get(entry);
        return key === null || key === "" ? null : key;
      } catch (error) {
        throw failed("read", error);
      }
    },
    async set(key) {
      try {
        await Bun.secrets.set({ ...entry, value: key });
      } catch (error) {
        throw failed("save", error);
      }
    },
    async remove() {
      try {
        await Bun.secrets.delete(entry);
      } catch (error) {
        throw failed("remove", error);
      }
    },
  };
}
