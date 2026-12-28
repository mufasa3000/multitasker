import type { AppServices } from "../src/services/types.ts";

function unused(name: string): () => never {
  return () => {
    throw new Error(`fake service method called: ${name}`);
  };
}

/** An `AppServices` whose every method throws; for tests that must not touch any service. */
export function unusedServices(): AppServices {
  return {
    projects: {
      list: unused("projects.list"),
      get: unused("projects.get"),
      inbox: unused("projects.inbox"),
      create: unused("projects.create"),
      update: unused("projects.update"),
      remove: unused("projects.remove"),
    },
    todos: {
      list: unused("todos.list"),
      listAcross: unused("todos.listAcross"),
      get: unused("todos.get"),
      create: unused("todos.create"),
      update: unused("todos.update"),
      toggle: unused("todos.toggle"),
      remove: unused("todos.remove"),
      move: unused("todos.move"),
      attachIssue: unused("todos.attachIssue"),
      detachIssue: unused("todos.detachIssue"),
    },
    notes: {
      list: unused("notes.list"),
      get: unused("notes.get"),
      create: unused("notes.create"),
      update: unused("notes.update"),
      remove: unused("notes.remove"),
    },
    snapshots: {
      list: unused("snapshots.list"),
      get: unused("snapshots.get"),
      create: unused("snapshots.create"),
      remove: unused("snapshots.remove"),
    },
    slackThreads: {
      list: unused("slackThreads.list"),
      get: unused("slackThreads.get"),
      recordCheck: unused("slackThreads.recordCheck"),
      lastCheckAt: unused("slackThreads.lastCheckAt"),
      setDone: unused("slackThreads.setDone"),
      move: unused("slackThreads.move"),
    },
    files: {
      list: unused("files.list"),
      get: unused("files.get"),
      upload: unused("files.upload"),
      updateDescription: unused("files.updateDescription"),
      read: unused("files.read"),
      getContent: unused("files.getContent"),
      remove: unused("files.remove"),
    },
    links: {
      list: unused("links.list"),
      get: unused("links.get"),
      create: unused("links.create"),
      update: unused("links.update"),
      remove: unused("links.remove"),
    },
    linearSync: {
      configured: unused("linearSync.configured"),
      sync: unused("linearSync.sync"),
      status: unused("linearSync.status"),
    },
    linearKey: {
      source: unused("linearKey.source"),
      save: unused("linearKey.save"),
      remove: unused("linearKey.remove"),
    },
    linearCreate: {
      team: unused("linearCreate.team"),
      listTeams: unused("linearCreate.listTeams"),
      chooseTeam: unused("linearCreate.chooseTeam"),
      createIssue: unused("linearCreate.createIssue"),
    },
    overview: { get: unused("overview.get") },
    changes: { version: unused("changes.version") },
  };
}
