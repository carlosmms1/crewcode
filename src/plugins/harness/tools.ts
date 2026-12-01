// Ferramentas nativas expostas ao OpenCode v2.
//
// Este módulo não importa `@opencode/plugin` de propósito: ele concentra a
// lógica de autorização e delegação ao Provisioner Core, e pode ser testado
// isoladamente (o entrypoint `index.ts` é que usa `Plugin.define`).
import { realpath } from "node:fs/promises";
import { crewCodePolicy } from "../../policy.ts";
import { normalizeRequest } from "../../harness/config.ts";
import { createDefaultDeps, getWorkerStatus, isHarnessError, provisionWorker } from "../../harness/index.ts";
import { HarnessError } from "../../harness/errors.ts";
import type { ProvisionerDeps } from "../../harness/provisioner.ts";
import type { ProvisionRequest, StatusQuery } from "../../harness/types.ts";

export const PROVISION_TOOL = "harness_provision_worker";
export const STATUS_TOOL = "harness_worker_status";

export interface ToolCallContext {
  readonly sessionID: string;
  readonly agent: string;
}

export interface SessionSnapshot {
  readonly agent?: string;
  readonly directory?: string;
}

export interface ToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: Record<string, unknown>;
    execute: (input: unknown, context: ToolCallContext) => Promise<{ content: string; metadata?: Record<string, unknown> }>;
  }): void;
}

export interface HarnessPluginContext {
  readonly location: { readonly directory: string };
  readonly session: { get(input: { sessionID: string }, options?: unknown): Promise<SessionSnapshot> };
  readonly tool: {
    transform(callback: (editor: ToolEditorLike) => void): Promise<unknown>;
    list(): Promise<readonly { id: string }[]>;
  };
}

const provisionInputSchema = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "Identidade estável da tarefa (ex.: TASK-202)." },
    worker: { type: "string", description: "Nome único do worker no Herdr (ex.: rico)." },
    agent: { type: "string", description: "Perfil OpenCode (ex.: rico, recruta, kowalski)." },
    worktree: { type: "string", description: "Caminho absoluto da worktree isolada da tarefa." },
    pane: { type: "string", description: "Pane Herdr onde a TUI do worker será iniciada (ex.: w1:p2)." },
    modelOverride: { type: "string", description: "Override deliberado: provider/model#variant." },
  },
  required: ["taskId", "worker", "agent", "worktree", "pane"],
  additionalProperties: false,
} as const;

const statusInputSchema = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "Identidade da tarefa a consultar." },
    worktree: { type: "string", description: "Worktree da tarefa, quando o taskId é desconhecido." },
    pane: { type: "string", description: "Pane Herdr, quando o taskId é desconhecido." },
  },
  additionalProperties: false,
} as const;

function errorPayload(error: unknown): { content: string; metadata: Record<string, unknown> } {
  if (isHarnessError(error)) {
    return {
      content: JSON.stringify({ ok: false, error: error.toProvisionError() }),
      metadata: { ok: false, code: error.code },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: JSON.stringify({ ok: false, error: { code: "unexpected_error", message } }),
    metadata: { ok: false, code: "unexpected_error" },
  };
}

/**
 * Autoriza por identidade efetiva (`context.agent` + sessão persistida), nunca
 * por argumentos enviados pelo LLM.
 */
async function verifyCallerSession(ctx: HarnessPluginContext, context: ToolCallContext): Promise<void> {
  if (typeof context.sessionID !== "string" || context.sessionID === "") {
    throw new HarnessError("unauthorized_session", "sessão efetiva ausente no contexto da ferramenta");
  }
  const session = await ctx.session.get({ sessionID: context.sessionID });
  if (session.agent !== undefined && session.agent !== context.agent) {
    throw new HarnessError("unauthorized_session", "a sessão efetiva não corresponde ao agente autorizado", {
      sessionAgent: session.agent,
      contextAgent: context.agent,
    });
  }
}

async function resolveToolWorktrees(requestedWorktree: string, location: string): Promise<[string, string]> {
  try {
    return await Promise.all([realpath(requestedWorktree), realpath(location)]);
  } catch {
    throw new HarnessError("invalid_request", `worktree inexistente ou inacessível: ${requestedWorktree}`);
  }
}

export async function registerHarnessTools(
  ctx: HarnessPluginContext,
  adapters?: Omit<ProvisionerDeps, "policy" | "repositoryDirectory">,
  policy = crewCodePolicy,
): Promise<unknown> {
  const deps: ProvisionerDeps = {
    ...(adapters ?? createDefaultDeps(policy)),
    policy,
    repositoryDirectory: ctx.location.directory,
  };
  const authorizeCaller = async (context: ToolCallContext): Promise<void> => {
    policy.assertToolCaller(context.agent);
    await verifyCallerSession(ctx, context);
  };

  return ctx.tool.transform((editor) => {
    editor.add({
      name: PROVISION_TOOL,
      description:
        "Provisiona um worker OpenCode v2 em uma worktree Herdr isolada: valida agente/modelo/pane, cria a sessão com localização explícita, inicia a TUI e confirma o vínculo pane↔sessão↔worktree. Idempotente por taskId.",
      input: provisionInputSchema as unknown as Record<string, unknown>,
      async execute(input, context) {
        try {
          const request = normalizeRequest(input as ProvisionRequest);
          await authorizeCaller(context);
          const [target, location] = await resolveToolWorktrees(request.worktree, ctx.location.directory);
          policy.assertToolWorktree(target, location, request.worktree);
          const result = await provisionWorker({ ...request, worktree: target }, deps);
          return { content: JSON.stringify({ ok: true, ...result }), metadata: { ok: true, status: result.status } };
        } catch (error) {
          return errorPayload(error);
        }
      },
    });

    editor.add({
      name: STATUS_TOOL,
      description:
        "Consulta o estado de provisionamento de uma tarefa sem criar sessão nem produzir alterações. Identifica inconsistências entre o registro local, o OpenCode e o Herdr.",
      input: statusInputSchema as unknown as Record<string, unknown>,
      async execute(input, context) {
        try {
          await authorizeCaller(context);
          const result = await getWorkerStatus((input ?? {}) as StatusQuery, deps);
          return { content: JSON.stringify({ ok: true, ...result }), metadata: { ok: true, found: result.found } };
        } catch (error) {
          return errorPayload(error);
        }
      },
    });
  });
}

/**
 * Confirma, no catálogo efetivo do servidor, que as duas tools foram
 * registradas. Como o OpenCode v2.0.25 não expõe um endpoint de catálogo de
 * tools, isso permite usar `state.status === "active"` em `GET /api/plugin`
 * como prova de que as tools nativas estão disponíveis.
 */
export async function verifyHarnessTools(ctx: HarnessPluginContext): Promise<void> {
  const tools = await ctx.tool.list();
  const ids = new Set(tools.map((tool) => tool.id));
  const missing = [PROVISION_TOOL, STATUS_TOOL].filter((name) => !ids.has(name));
  if (missing.length > 0) {
    throw new HarnessError("tools_not_registered", `tools do harness não registradas: ${missing.join(", ")}`, {
      missing,
    });
  }
}
