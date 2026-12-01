# Contributing to CrewCode

[Leia em português do Brasil](docs/pt-BR/CONTRIBUTING.md)

Use Node.js 22.22.1 or later, Git, Bash, and the pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm check
```

The default checks use temporary repositories and mock OpenCode and Herdr
services. No accounts or credentials are needed. To focus a change, run a suite
directly, for example `node --test tests/tooling/harness-core.test.mjs`.

For packaging or plugin-loading changes, run `npm publish --dry-run` to check
the publish lifecycle and package contents. Then run `pnpm pack` and install the
resulting tarball into a fresh project. For an unpublished build, configure
OpenCode with `./node_modules/@carlosmms1/crewcode` relative to the project-root
config; use an absolute package path for a global test with a temporary npm
prefix and `XDG_CONFIG_HOME`. Verify that project-local
definitions still win and that provision and status stay inside the current
repository. Changes to worker startup or the supported OpenCode/Herdr versions
need a real Herdr smoke test; include the exact versions and results in the PR.

Use synthetic project names, IDs and worktrees in examples and fixtures. Use
`example.invalid` for fictional domains. Do not include private repository
history, credentials, session transcripts, or real operational records.

English is the source language for agent profiles, skills, and their
references. Keep user-facing documentation in sync in English and Brazilian
Portuguese. Keep agent and skill IDs, configuration keys, and CLI options
consistent across languages.
