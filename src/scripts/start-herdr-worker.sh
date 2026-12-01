#!/usr/bin/env bash
# Wrapper de compatibilidade do provisionamento de workers Herdr/OpenCode v2.
#
# Toda a validação e execução vive no Provisioner Core TypeScript
# (.opencode/harness/**), reutilizado também pelo plugin OpenCode v2.
# Este script apenas normaliza a interface herdada e delega ao CLI.
#
# Uso:
#   start-herdr-worker.sh \
#     --name <nome-herdr> \
#     --agent <perfil-opencode> \
#     [--model <provider/model#variant>] \
#     --worktree <diretorio> \
#     --pane <pane-id> \
#     [--task-id <id>] \
#     [--timeout <milissegundos>]
#
# --task-id é opcional; quando omitido, a identidade é derivada de
# "<worker>@<basename da worktree>". Informe-o para reutilizar a identidade de
# uma tarefa entre retries.
#
# --model é opcional: quando omitido, o core resolve o modelo do frontmatter do
# agente na própria worktree (fonte executável da configuração).

set -euo pipefail

usage() {
  cat <<'EOF'
Uso:
  start-herdr-worker.sh \
    --name <nome-herdr> \
    --agent <perfil-opencode> \
    [--model <provider/model#variant>] \
    --worktree <diretorio> \
    --pane <pane-id> \
    [--task-id <id>] \
    [--timeout <milissegundos>]

Cria e valida uma sessão OpenCode V2 e inicia a TUI completa pelo Herdr.
EOF
}

fail() {
  printf 'start-herdr-worker: %s\n' "$*" >&2
  exit 1
}

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cli="$script_dir/../harness/cli.ts"

[[ -f "$cli" ]] || fail "Provisioner Core não encontrado em $cli"
command -v node >/dev/null 2>&1 || fail "node não encontrado no PATH"

[[ "${HERDR_ENV:-}" == "1" ]] || fail "execute dentro de um pane gerenciado pelo Herdr"

worker_name=""
worktree=""
task_id=""

args=()
while (($# > 0)); do
  case "$1" in
    --name)
      [[ -n "${2:-}" ]] || fail "valor ausente para --name"
      worker_name="$2"
      args+=("--name" "$2")
      shift 2
      ;;
    --agent)
      [[ -n "${2:-}" ]] || fail "valor ausente para --agent"
      args+=("--agent" "$2")
      shift 2
      ;;
    --model)
      [[ -n "${2:-}" ]] || fail "valor ausente para --model"
      args+=("--model" "$2")
      shift 2
      ;;
    --worktree)
      [[ -n "${2:-}" ]] || fail "valor ausente para --worktree"
      worktree="$2"
      shift 2
      ;;
    --pane)
      [[ -n "${2:-}" ]] || fail "valor ausente para --pane"
      args+=("--pane" "$2")
      shift 2
      ;;
    --task-id)
      [[ -n "${2:-}" ]] || fail "valor ausente para --task-id"
      task_id="$2"
      args+=("--task-id" "$2")
      shift 2
      ;;
    --timeout)
      [[ -n "${2:-}" ]] || fail "valor ausente para --timeout"
      args+=("--timeout" "$2")
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      fail "opção desconhecida: $1"
      ;;
  esac
done

[[ -n "$worker_name" ]] || fail "--name é obrigatório"
[[ -n "$worktree" ]] || fail "--worktree é obrigatório"

worktree="$(cd -- "$worktree" 2>/dev/null && pwd -P)" || fail "worktree inexistente: ${worktree:-<vazio>}"
args+=("--worktree" "$worktree")

if [[ -z "$task_id" ]]; then
  task_id="${TASK_ID:-${worker_name}@$(basename -- "$worktree")}"
  args+=("--task-id" "$task_id")
fi

exec node "$cli" provision "${args[@]}"
