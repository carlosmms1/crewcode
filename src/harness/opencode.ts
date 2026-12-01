import { HarnessError } from "./errors.ts";
import { asRecord, parseJson, type Runner } from "./runner.ts";
import type { EffectiveAgent, ModelInfo, ModelRef } from "./types.ts";

export interface SessionInfo {
  id: string;
  agent?: string;
  model?: ModelRef;
  directory?: string;
  title?: string;
}

export interface CreateSessionInput {
  title: string;
  agent: string;
  model: ModelRef;
  directory: string;
}

export interface OpenCodeAdapter {
  /** Resolve os agentes efetivos do projeto a partir da worktree solicitada. */
  listEffectiveAgents(worktree: string): Promise<EffectiveAgent[]>;
  /** Catálogo de modelos efetivo para a worktree (transforms podem variar por location). */
  listModels(worktree: string): Promise<ModelInfo[]>;
  createSession(input: CreateSessionInput): Promise<{ id: string }>;
  getSession(sessionId: string): Promise<SessionInfo>;
}

interface RawAgent {
  id?: unknown;
  mode?: unknown;
  model?: unknown;
}

function normalizeAgent(raw: RawAgent): EffectiveAgent | undefined {
  if (typeof raw?.id !== "string") return undefined;
  const mode = raw.mode === "primary" || raw.mode === "subagent" ? raw.mode : "all";
  const agent: EffectiveAgent = { id: raw.id, mode };
  const model = raw.model;
  if (typeof model === "object" && model !== null) {
    const ref = model as Record<string, unknown>;
    if (typeof ref.providerID === "string" && typeof ref.id === "string") {
      const parsed: ModelRef = { providerID: ref.providerID, id: ref.id };
      if (typeof ref.variant === "string" && ref.variant !== "") parsed.variant = ref.variant;
      agent.model = parsed;
    }
  }
  return agent;
}

function normalizeModel(raw: unknown): ModelInfo | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const providerID = record.providerID ?? record.providerId;
  if (typeof providerID !== "string" || typeof record.id !== "string") return undefined;
  const variantsRaw = Array.isArray(record.variants) ? record.variants : [];
  const variants = variantsRaw
    .map((variant) =>
      typeof variant === "string"
        ? variant
        : typeof variant === "object" && variant !== null && typeof (variant as Record<string, unknown>).id === "string"
          ? ((variant as Record<string, unknown>).id as string)
          : undefined,
    )
    .filter((variant): variant is string => typeof variant === "string" && variant !== "");
  return { providerID, id: record.id, variants };
}

function normalizeSession(raw: unknown): SessionInfo {
  const record = asRecord(raw, "session");
  if (typeof record.id !== "string") {
    throw new HarnessError("invalid_session", "a API não retornou um session ID válido");
  }
  const info: SessionInfo = { id: record.id };
  if (typeof record.agent === "string") info.agent = record.agent;
  if (typeof record.title === "string") info.title = record.title;
  const model = record.model;
  if (typeof model === "object" && model !== null) {
    const ref = model as Record<string, unknown>;
    if (typeof ref.providerID === "string" && typeof ref.id === "string") {
      const parsed: ModelRef = { providerID: ref.providerID, id: ref.id };
      if (typeof ref.variant === "string" && ref.variant !== "") parsed.variant = ref.variant;
      info.model = parsed;
    }
  }
  const location = record.location;
  if (typeof location === "object" && location !== null && typeof (location as Record<string, unknown>).directory === "string") {
    info.directory = (location as Record<string, unknown>).directory as string;
  }
  return info;
}

export function createOpenCodeAdapter(runner: Runner, env: NodeJS.ProcessEnv = process.env): OpenCodeAdapter {
  const opencodeBin = env.OPENCODE_BIN ?? "opencode";

  const apiGet = async (route: string, cwd?: string): Promise<unknown> => {
    const result = await runner(opencodeBin, ["api", "get", route], cwd ? { cwd } : undefined);
    if (result.code !== 0) {
      throw new HarnessError("opencode_api_failed", `GET ${route} falhou`, {
        code: result.code,
        stderr: result.stderr.trim().slice(0, 400),
      });
    }
    return parseJson(result.stdout, `GET ${route}`);
  };

  return {
    async listEffectiveAgents(worktree: string): Promise<EffectiveAgent[]> {
      // A resolução do agente deve acontecer na worktree solicitada, e não no
      // diretório acidental do processo chamador.
      const result = await runner(opencodeBin, ["debug", "agents"], { cwd: worktree });
      if (result.code !== 0) {
        throw new HarnessError("opencode_agents_failed", "opencode debug agents falhou", {
          code: result.code,
          stderr: result.stderr.trim().slice(0, 400),
        });
      }
      const parsed = parseJson(result.stdout, "opencode debug agents");
      if (!Array.isArray(parsed)) {
        throw new HarnessError("invalid_output", "opencode debug agents não retornou uma lista");
      }
      return parsed
        .map((entry) => normalizeAgent(entry as RawAgent))
        .filter((agent): agent is EffectiveAgent => agent !== undefined);
    },

    async listModels(worktree: string): Promise<ModelInfo[]> {
      // `location` é um parâmetro query `deepObject` (explode). O CLI só o
      // aplica quando a query vai embutida no caminho; sem ele, o catálogo é o
      // da location padrão do serviço, não o da worktree.
      const route = `/api/model?location[directory]=${encodeURIComponent(worktree)}`;
      const envelope = asRecord(await apiGet(route), "GET /api/model");
      const data = Array.isArray(envelope.data) ? envelope.data : [];
      return data.map((entry) => normalizeModel(entry)).filter((model): model is ModelInfo => model !== undefined);
    },

    async createSession(input: CreateSessionInput): Promise<{ id: string }> {
      const payload = JSON.stringify({
        title: input.title,
        agent: input.agent,
        model: input.model,
        location: { directory: input.directory },
      });
      const result = await runner(opencodeBin, ["api", "post", "/api/session", "--data", payload]);
      if (result.code !== 0) {
        throw new HarnessError("session_create_failed", "POST /api/session falhou", {
          code: result.code,
          stderr: result.stderr.trim().slice(0, 400),
        });
      }
      const envelope = asRecord(parseJson(result.stdout, "POST /api/session"), "POST /api/session");
      const session = normalizeSession(envelope.data);
      return { id: session.id };
    },

    async getSession(sessionId: string): Promise<SessionInfo> {
      const envelope = asRecord(await apiGet(`/api/session/${sessionId}`), `GET /api/session/${sessionId}`);
      return normalizeSession(envelope.data);
    },
  };
}
