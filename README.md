# CrewCode

[Leia em português do Brasil](README.pt-BR.md)

CrewCode is an agent orchestration harness for OpenCode V2. It coordinates
implementation and review in isolated Git worktrees, with Herdr managing worker
processes and OpenCode managing sessions.

## Install from npm

The commands below install `0.1.0`. Pin the same version in `plugins` and
`npx` so updates and rollbacks are explicit.

### Project

Merge the `plugins` entry from the [project example](examples/project/opencode.jsonc)
into the project's `opencode.json(c)`. Then run this from the project root:

```sh
npx @carlosmms1/crewcode@0.1.0 install-assets
```

### Global

```sh
opencode plugin add @carlosmms1/crewcode@0.1.0
npx @carlosmms1/crewcode@0.1.0 install-assets --global
```

To configure OpenCode manually instead, merge the entry from the
[global example](examples/global/opencode.jsonc) into
`${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json(c)`.

`install-assets` skips existing profiles, skills, and references. OpenCode
applies project definitions over global ones. Running the CLI with `npx` does
not register the server plugin. To have the `crewcode` command on `PATH`,
install the package with `npm install --global @carlosmms1/crewcode@0.1.0`.

See [Updating and rolling back](docs/updating.md) before switching versions.

The plugin does not configure any MCP servers. Herdr pane reconciliation is
off by default. In a location where you want it, configure the plugin entry
with `"options": { "herdrReconcile": true }`. The listener also requires
`HERDR_ENV=1` and `HERDR_SOCKET_PATH` in the OpenCode server process.

## Provisioning scope and compatibility

Run `crewcode provision` and `crewcode status` from the orchestrating repository
(or set `HARNESS_REPO_DIR` to select it explicitly). The OpenCode tools use
the plugin's location. Targets must share that repository's Git common
directory, so linked worktrees can live elsewhere on disk and unrelated
repositories can reuse a `taskId` without sharing state.

Validated with OpenCode CLI **2.4.3**, `@opencode/plugin` **2.0.25** and
Node.js **24.22.2**: project and global installation, including local agent and
skill precedence. A provisioning smoke on Herdr **0.9.5** started a real
worker; retry reused its session, and `status` confirmed the OpenCode/Herdr
binding. Version `0.1.0` was also installed from the npm registry in both
scopes. No other OpenCode CLI versions are declared supported.

## Layout

| Path | Purpose |
| --- | --- |
| `src/harness/` | Provisioner, state store, Git/OpenCode/Herdr adapters, and CLI |
| `src/plugins/` | OpenCode provisioner and optional Herdr pane reconciliation |
| `src/agents/` and `src/skills/` | Agent profiles, orchestration skills, and specification templates |
| `src/scripts/` | Compatibility wrapper for the provisioner CLI |
| `tests/tooling/` | Tests with fake OpenCode and Herdr services |

## Development

Use Node.js 22.22.1 or later, Git, Bash, and the pnpm version in `package.json`.
The checks need neither a model provider account nor a running OpenCode or Herdr
instance.

```sh
pnpm install --frozen-lockfile
pnpm check
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for package verification and fixture
guidelines, including how to try the package before it is published.

## License

CrewCode is available under the [MIT License](LICENSE).
