import type { Clock } from "../domain/clock.ts";
import { notFound } from "../domain/errors.ts";
import type { IdGenerator } from "../domain/ids.ts";
import type { Snapshot } from "../domain/types.ts";
import { SnapshotInputSchema, parseInput } from "../domain/validation.ts";
import type { SnapshotsRepo } from "../storage/snapshots-repo.ts";
import type { SnapshotsService } from "./types.ts";

export interface SnapshotsDeps {
  repo: SnapshotsRepo;
  ids: IdGenerator;
  clock: Clock;
}

export function createSnapshotsService({ repo, ids, clock }: SnapshotsDeps): SnapshotsService {
  const require = (id: string): Snapshot => {
    const snapshot = repo.find(id);
    if (snapshot === null) throw notFound("snapshot", id);
    return snapshot;
  };

  return {
    list: () => repo.list(),

    get: require,

    create(input) {
      const fields = parseInput(SnapshotInputSchema, input);
      const snapshot: Snapshot = { id: ids(), ...fields, createdAt: clock.now().toISOString() };
      repo.transaction(() => {
        repo.insert(snapshot);
      });
      return snapshot;
    },

    remove(id) {
      repo.transaction(() => {
        require(id);
        repo.delete(id);
      });
    },
  };
}
