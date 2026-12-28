---
paths:
  - "package.json"
  - "tsconfig*.json"
  - "eslint.config.*"
  - "bunfig.toml"
---
# Tooling

- ✓ Runtime and package manager is Bun; pin the version in `package.json` `packageManager` (`bun@1.x.y`). ✗ No npm/pnpm/yarn lockfiles.
- ✓ tsconfig (Bun's recommended base): `target`/`lib: "ESNext"`, `module: "Preserve"`, `moduleResolution: "bundler"`, `moduleDetection: "force"`, `allowImportingTsExtensions`, `verbatimModuleSyntax`, `noEmit`, `jsx: "react-jsx"`, `jsxImportSource: "hono/jsx"`, `types: ["bun"]`, plus `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `skipLibCheck`.
- ✓ Bun runs `.ts`/`.tsx` directly but doesn't type-check: `tsc --noEmit` is the type check.
- ✓ ESLint flat config with typescript-eslint `strictTypeChecked` + `stylisticTypeChecked`, `projectService: true`. Keep `no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`, `no-explicit-any`, `no-unsafe-*` on. Use `no-restricted-imports` to keep `@linear/sdk` inside `src/sources/linear/`.
- ✓ Prettier formats; `eslint-config-prettier` disables conflicting lint rules.
- ✓ One `bun run check` runs typecheck, lint, format check and `bun test` — locally and in CI.
- ✗ No `@ts-ignore` (use `@ts-expect-error` with a reason). ✗ No bare `eslint-disable`; add `-- reason`.
- ✓ Commit `bun.lock`; install with `bun install --frozen-lockfile`. Prefer Bun and web built-ins (`fetch`, `bun:sqlite`, `Bun.file`, `AbortSignal.timeout`, `util.parseArgs`) over micro-dependencies.
- ✓ Supply-chain hardening: keep `trustedDependencies` empty unless a package's install script has been reviewed; set `[install] minimumReleaseAge` in `bunfig.toml`; review every new dependency. Pin `@linear/sdk` to an exact version (it ships majors weekly).
