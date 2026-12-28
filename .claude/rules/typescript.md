---
paths:
  - "**/*.ts"
---
# TypeScript

- Files and folders are kebab-case (`slack-client.ts`). Tests sit next to the code as `*.test.ts`.
- camelCase for variables/functions, PascalCase for types/classes, UPPER_SNAKE only for module-level constants. No `I`/`T` prefixes. Booleans read as predicates (`isArchived`, `hasCitations`).
- ✓ Name zod schemas `XxxSchema` and derive types with `z.infer`. ✗ Don't hand-write an interface that duplicates a schema.
- ✓ Named exports only. ✗ No default exports.
- ✓ ESM only: `"type": "module"`, explicit `.ts`/`.tsx` extensions on relative imports, `import type` for type-only imports, `node:` prefix for Node built-ins.
- ✗ No `any`, no `as` casts on external data, no non-null `!`. ✓ Take `unknown` and parse it with zod.
- ✗ No `enum`, runtime `namespace`, parameter properties or decorators. ✓ Use `as const` objects or string-literal unions.
- ✓ Model variants as discriminated unions; handle them with an exhaustive `switch` ending in a `never` check.
- ✓ Throw only `Error` subclasses and pass `{ cause }`. ✗ No empty `catch`, no log-and-continue.
- ✓ Every promise is awaited, returned, or `void`-ed with a `.catch`. ✗ No `arr.forEach(async …)`. Use `Promise.allSettled` where partial failure is OK.
