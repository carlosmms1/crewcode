import path from "node:path";
import { fail } from "./errors.ts";
import type { ModelInfo, ModelRef, ProvisionRequest } from "./types.ts";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const AGENT_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;

/**
 * Reconsulta de agentes efetivos na worktree.
 *
 * Numa worktree recém-criada a primeira leitura de `opencode debug agents` pode
 * retornar apenas os agentes builtin (o serviço ainda não indexou o projeto) e
 * a leitura seguinte já enxerga os agentes do projeto. Para que o
 * provisionamento conclua na primeira tentativa — sem o warm-up manual de
 * reexecutar o CLI no diretório — o provisioner reconsulta
 * `listEffectiveAgents` quando o agente pedido não aparece na lista, até
 * `AGENT_RESOLUTION_ATTEMPTS` leituras, aguardando
 * `AGENT_RESOLUTION_INTERVAL_MS` entre elas. Um agente realmente inexistente
 * esgota as tentativas (limite superior de
 * `(ATTEMPTS - 1) * INTERVAL_MS` de espera) e falha como antes, com
 * `agent_not_found`.
 */
export const AGENT_RESOLUTION_ATTEMPTS = 3;
export const AGENT_RESOLUTION_INTERVAL_MS = 250;

export function parseModelRef(value: string): ModelRef {
  const hashIndex = value.indexOf("#");
  const base = hashIndex === -1 ? value : value.slice(0, hashIndex);
  const variant = hashIndex === -1 ? undefined : value.slice(hashIndex + 1);
  const slashIndex = base.indexOf("/");
  if (slashIndex <= 0 || slashIndex === base.length - 1) {
    fail("invalid_model", `modelo deve usar provider/model com variant opcional: ${value}`);
  }
  if (variant !== undefined && variant === "") {
    fail("invalid_model", `variant vazia em ${value}`);
  }
  const ref: ModelRef = { providerID: base.slice(0, slashIndex), id: base.slice(slashIndex + 1) };
  if (variant !== undefined) ref.variant = variant;
  return ref;
}

export function formatModelRef(ref: ModelRef): string {
  return ref.variant ? `${ref.providerID}/${ref.id}#${ref.variant}` : `${ref.providerID}/${ref.id}`;
}

/** O serviço normaliza sessões sem variante explícita para variant="default". */
export function normalizeVariant(variant: string | undefined): string | undefined {
  return variant && variant !== "default" ? variant : undefined;
}

export function assertModelAvailable(models: ModelInfo[], ref: ModelRef): void {
  const model = models.find((entry) => entry.providerID === ref.providerID && entry.id === ref.id);
  if (model === undefined) {
    fail("model_unavailable", `modelo indisponível no serviço: ${ref.providerID}/${ref.id}`);
  }
  if (ref.variant === undefined) return;
  if (model.variants.length === 0) {
    fail(
      "variant_unavailable",
      `o modelo ${ref.providerID}/${ref.id} não tem variantes; use-o sem "#"`,
    );
  }
  if (!model.variants.includes(ref.variant)) {
    fail("variant_unavailable", `variante "#${ref.variant}" indisponível para ${ref.providerID}/${ref.id}`, {
      available: model.variants,
    });
  }
}

function requireString(raw: unknown, field: string): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    fail("invalid_request", `campo obrigatório ausente ou inválido: ${field}`);
  }
  return raw.trim();
}

export function normalizeRequest(raw: ProvisionRequest): ProvisionRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    fail("invalid_request", "requisição de provisionamento deve ser um objeto");
  }
  const taskId = requireString(raw.taskId, "taskId");
  if (!/^[A-Za-z0-9._:@-]{1,120}$/.test(taskId)) {
    fail("invalid_request", `taskId inválido: ${taskId}`);
  }
  const worker = requireString(raw.worker, "worker");
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(worker)) {
    fail("invalid_request", `worker inválido (use [a-z][a-z0-9_-]{0,31}): ${worker}`);
  }
  const agent = requireString(raw.agent, "agent");
  if (!AGENT_ID_PATTERN.test(agent)) {
    fail("invalid_request", `agent inválido: ${agent}`);
  }
  const worktree = requireString(raw.worktree, "worktree");
  if (!path.isAbsolute(worktree)) {
    fail("invalid_request", `worktree deve ser um caminho absoluto: ${worktree}`);
  }
  const pane = requireString(raw.pane, "pane");
  // O Herdr identifica panes como `p<base36>` (ex.: `w3:p1J`, `w3:pQ`), não
  // apenas `p<dígitos>`; o formato numérico era o do exemplo da skill.
  if (!/^(?:[A-Za-z0-9_-]+:)?p[0-9A-Za-z]+$/.test(pane)) {
    fail("invalid_request", `pane inválido: ${pane}`);
  }
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (raw.timeoutMs !== undefined) {
    if (!Number.isInteger(raw.timeoutMs) || raw.timeoutMs <= 0) {
      fail("invalid_request", `timeoutMs deve ser um inteiro positivo: ${String(raw.timeoutMs)}`);
    }
    timeoutMs = raw.timeoutMs;
  }
  const request: ProvisionRequest = { taskId, worker, agent, worktree, pane, timeoutMs };
  if (raw.modelOverride !== undefined && raw.modelOverride !== "") {
    request.modelOverride = raw.modelOverride;
  }
  request.title = raw.title !== undefined && raw.title !== "" ? raw.title : `Herdr worker: ${worker}`;
  return request;
}
