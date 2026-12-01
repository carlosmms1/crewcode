# Updating and rolling back CrewCode

[Leia em português do Brasil](pt-BR/updating.md)

Keep the exact previous package version. Before changing versions, let in-flight
provisioning calls finish and record the package and OpenCode versions. Keep a
copy of the applicable `opencode.json(c)`, agent and skill customizations, and,
if you need a state backup, the quiescent `harness/` directory under the path
reported by `git rev-parse --path-format=absolute --git-common-dir`.

## Update

In the same project or global config, change the pinned CrewCode plugin entry
to `@carlosmms1/crewcode@<new-version>` in place. Set `NEW_VERSION` to that
same version when updating assets:

```sh
# From the consuming project
npx --yes "@carlosmms1/crewcode@$NEW_VERSION" install-assets

# Or, for a global installation
npx --yes "@carlosmms1/crewcode@$NEW_VERSION" install-assets --global
```

`install-assets` adds missing files only. If a new release changes an existing
agent, skill, or reference, compare the installed copy to the version under
`src/agents/` or `src/skills/` in the package and merge the changes you want.
If you installed the CLI separately, update it to the same version with
`npm install --global "@carlosmms1/crewcode@$NEW_VERSION"`.

Reload OpenCode with `/reload`. From the orchestrating repository, run
`npx "@carlosmms1/crewcode@$NEW_VERSION" status --task-id <existing-task-id>`.
A status check is read-only. If there
are no active records, verify the plugin loads and run a smoke in a disposable
linked worktree before using the new version for real work.

## Roll back

1. Wait for in-flight provisioning to finish. Restore the previous version in
   `plugins` and, if installed separately, reinstall the CLI with the same
   `npm install --global` command using `"$OLD_VERSION"`.
2. Restore config and asset changes you made for the update, preserving local
   edits. Reinstalling the package does not revert files copied by
   `install-assets`.
3. Reload OpenCode and check a known `taskId` with the old CLI version. Keep
   the live `harness/` directory: changing versions leaves those records in place. Replacing
   them with an older backup can hide sessions created after the backup. Use
   that backup for recovery only after reconciling it with live sessions.
