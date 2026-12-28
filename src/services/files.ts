import { DomainError, notFound } from "../domain/errors.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import type { FileAttachment } from "../domain/types.ts";
import { DescriptionSchema, parseInput } from "../domain/validation.ts";
import type { FileStore } from "../storage/file-store.ts";
import type { FilesRepo } from "../storage/files-repo.ts";
import { formatMegabytes, readFileContent } from "./file-content.ts";
import type { FilesService } from "./types.ts";

export interface FilesDeps {
  repo: FilesRepo;
  files: FileStore;
  ids: IdGenerator;
  clock: Clock;
  uploadLimitBytes: number;
}

const DEFAULT_MEDIA_TYPE = "application/octet-stream";

export function createFilesService({
  repo,
  files,
  ids,
  clock,
  uploadLimitBytes,
}: FilesDeps): FilesService {
  const require = (id: string): FileAttachment => {
    const file = repo.find(id);
    if (file === null) throw notFound("file", id);
    return file;
  };

  const requireProject = (projectId: string): void => {
    if (!repo.projectExists(projectId)) throw notFound("project", projectId);
  };

  return {
    list(projectId) {
      requireProject(projectId);
      return repo.list(projectId);
    },

    get: require,

    async upload(projectId, input) {
      const description = parseInput(DescriptionSchema, input.description);
      if (input.bytes.byteLength === 0) {
        throw new DomainError("validation", "file is empty", "file");
      }
      if (input.bytes.byteLength > uploadLimitBytes) {
        throw new DomainError(
          "too_large",
          `file is larger than the ${formatMegabytes(uploadLimitBytes)} MB limit`,
          "file",
        );
      }
      requireProject(projectId);

      const stored = await files.save(input.bytes);
      try {
        return repo.transaction(() => {
          requireProject(projectId);
          const now = clock.now().toISOString();
          const file: FileAttachment = {
            id: ids(),
            projectId,
            originalName: input.originalName,
            mediaType: input.mediaType.trim() || DEFAULT_MEDIA_TYPE,
            sizeBytes: stored.sizeBytes,
            sha256: stored.sha256,
            description,
            storageKey: stored.storageKey,
            createdAt: now,
            updatedAt: now,
          };
          repo.insert(file);
          return file;
        });
      } catch (error) {
        // No partial item: a row that never committed must not leave its bytes behind.
        await files.remove(stored.storageKey);
        throw error;
      }
    },

    updateDescription(id, input) {
      const description = parseInput(DescriptionSchema, input);
      return repo.transaction(() => {
        const file: FileAttachment = {
          ...require(id),
          description,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(file);
        return file;
      });
    },

    async read(id) {
      const file = require(id);
      return { file, bytes: await files.read(file.storageKey) };
    },

    async getContent(id, opts) {
      const file = require(id);
      // Every file type reports a missing stored copy, including those whose bytes are not read.
      if (!(await files.exists(file.storageKey))) {
        throw new DomainError("storage_missing", "file is missing from storage");
      }
      const content = await readFileContent(file, () => files.read(file.storageKey), opts);
      return { file, content };
    },

    async remove(id) {
      const file = repo.transaction(() => {
        const existing = require(id);
        repo.delete(id);
        return existing;
      });
      await files.remove(file.storageKey);
    },
  };
}
