# CrewCode

## Checks

- From the root, use Node ≥22.22.1 and pnpm 10.30.0: `pnpm install --frozen-lockfile`, then `pnpm check` (typecheck → test, as in CI). TypeScript is checked with `noEmit`; Node runs the `.ts` sources directly, including their explicit `.ts` imports.
- Run one suite with `node --test tests/tooling/harness-core.test.mjs`; add `--test-name-pattern '<regex>'` before the filename to select cases. The suite needs Git and Bash but no live OpenCode, Herdr, or model credentials. `herdr-worker.test.mjs` creates real temporary Git worktrees and shadows the CLIs via `PATH`; unset `OPENCODE_BIN` and `HERDR_BIN` if your environment overrides them.
- `pnpm pack` builds the JS entrypoints via `prepack`. The npm name is `@carlosmms1/crewcode` and the bin is `crewcode`; use an installed tarball to test before publishing. See `docs/roadmap.md` for the first-release gates.

## Where changes belong

- This checkout stores the OpenCode config, agent profiles, skills, and plugins under `src/`. `.opencode/` paths in the extracted prompts refer to the original layout. `src/opencode.jsonc` wires both plugins; the orchestration policy lives in `src/skills/orchestrator/SKILL.md`.
- The shell wrapper `src/scripts/start-herdr-worker.sh` invokes `node src/harness/cli.ts provision`. The CLI and OpenCode tools in `src/plugins/harness/tools.ts` share `src/harness/index.ts` → `provisioner.ts`; put common validation and lifecycle logic in the core. `src/plugins/herdr-reconcile/` handles stuck pane status after failed turns, independently of worker provisioning.
- Live provisioning needs an existing linked worktree and a shell-only Herdr pane in that worktree. Both provision and status reject targets with a different Git common dir than the CLI's repository or plugin location. State and locks live under `<git-common-dir>/harness/`; reuse the same `taskId` on retry so a partially provisioned session can be resumed.
- Agent frontmatter supplies model defaults. The CLI and plugin inject the validated policy from `src/policy.ts`; change worker/model allow-lists, protected branches, and tool permissions there. When changing defaults, check `tests/tooling/agent-models.test.mjs` and the matching core and wrapper fixtures.
- Maintain one canonical English set of agent, skill, and reference assets. Keep the English and pt-BR user docs in sync without changing agent/skill IDs or executable contracts.
