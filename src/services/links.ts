import { notFound } from "../domain/errors.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import type { Link } from "../domain/types.ts";
import { LinkInputSchema, parseInput } from "../domain/validation.ts";
import type { LinksRepo } from "../storage/links-repo.ts";
import type { LinksService } from "./types.ts";

export interface LinksDeps {
  repo: LinksRepo;
  ids: IdGenerator;
  clock: Clock;
}

export function createLinksService({ repo, ids, clock }: LinksDeps): LinksService {
  const require = (id: string): Link => {
    const link = repo.find(id);
    if (link === null) throw notFound("link", id);
    return link;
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

    create(projectId, input) {
      const { url, title, description } = parseInput(LinkInputSchema, input);
      return repo.transaction(() => {
        requireProject(projectId);
        const now = clock.now().toISOString();
        const link: Link = {
          id: ids(),
          projectId,
          url,
          title,
          description,
          createdAt: now,
          updatedAt: now,
        };
        repo.insert(link);
        return link;
      });
    },

    update(id, input) {
      const { url, title, description } = parseInput(LinkInputSchema, input);
      return repo.transaction(() => {
        const existing = require(id);
        const link: Link = {
          ...existing,
          url,
          title,
          description,
          updatedAt: clock.now().toISOString(),
        };
        repo.update(link);
        return link;
      });
    },

    remove(id) {
      repo.transaction(() => {
        require(id);
        repo.delete(id);
      });
    },
  };
}
