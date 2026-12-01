import { HarnessError } from "./errors.ts";
import { asRecord, parseJson, type Runner } from "./runner.ts";
import type { PaneAgentSession, PaneInfo, PaneProcess, PaneProcessInfo } from "./types.ts";

export interface StartAgentInput {
  name: string;
  pane: string;
  sessionId: string;
  worktree: string;
  timeoutMs: number;
}

export interface HerdrAdapter {
  getPane(paneId: string): Promise<PaneInfo>;
  getProcessInfo(paneId: string): Promise<PaneProcessInfo>;
  startAgent(input: StartAgentInput): Promise<void>;
}

function normalizeAgentSession(raw: unknown): PaneAgentSession | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.value !== "string" || record.value === "") return undefined;
  return {
    agent: typeof record.agent === "string" ? record.agent : "",
    source: typeof record.source === "string" ? record.source : "",
    value: record.value,
  };
}

function normalizePane(raw: unknown): PaneInfo {
  const pane = asRecord(raw, "herdr pane");
  if (typeof pane.pane_id !== "string") {
    throw new HarnessError("invalid_pane", "o Herdr não retornou pane_id");
  }
  const info: PaneInfo = { paneId: pane.pane_id };
  if (typeof pane.workspace_id === "string") info.workspaceId = pane.workspace_id;
  if (typeof pane.tab_id === "string") info.tabId = pane.tab_id;
  if (typeof pane.cwd === "string") info.cwd = pane.cwd;
  if (typeof pane.foreground_cwd === "string") info.foregroundCwd = pane.foreground_cwd;
  if (typeof pane.agent === "string" && pane.agent !== "") info.agent = pane.agent;
  if (typeof pane.agent_status === "string") info.agentStatus = pane.agent_status;
  const session = normalizeAgentSession(pane.agent_session);
  if (session !== undefined) info.agentSession = session;
  return info;
}

function normalizeProcess(raw: unknown): PaneProcess | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : undefined;
  if (name === undefined) return undefined;
  const process: PaneProcess = { name, argv: [] };
  if (Array.isArray(record.argv)) process.argv = record.argv.filter((value): value is string => typeof value === "string");
  if (typeof record.cwd === "string") process.cwd = record.cwd;
  if (typeof record.pid === "number") process.pid = record.pid;
  return process;
}

function normalizeProcessInfo(raw: unknown): PaneProcessInfo {
  const info = asRecord(raw, "herdr pane process-info");
  const foregroundRaw = Array.isArray(info.foreground_processes) ? info.foreground_processes : [];
  const foreground = foregroundRaw
    .map((entry) => normalizeProcess(entry))
    .filter((entry): entry is PaneProcess => entry !== undefined);
  const result: PaneProcessInfo = { foreground };
  if (typeof info.pane_id === "string") result.paneId = info.pane_id;
  if (typeof info.shell_pid === "number") result.shellPid = info.shell_pid;
  return result;
}

export function createHerdrAdapter(runner: Runner, env: NodeJS.ProcessEnv = process.env): HerdrAdapter {
  const herdrBin = env.HERDR_BIN ?? "herdr";

  return {
    async getPane(paneId: string): Promise<PaneInfo> {
      const result = await runner(herdrBin, ["pane", "get", paneId]);
      if (result.code !== 0) {
        throw new HarnessError("pane_unavailable", `pane inexistente ou inacessível: ${paneId}`, {
          code: result.code,
          stderr: result.stderr.trim().slice(0, 400),
        });
      }
      const envelope = asRecord(parseJson(result.stdout, `herdr pane get ${paneId}`), "herdr pane get");
      if (envelope.error !== undefined) {
        throw new HarnessError("pane_unavailable", `Herdr reportou erro para o pane ${paneId}`, {
          error: envelope.error,
        });
      }
      const resultPayload = asRecord(envelope.result, "herdr pane get result");
      return normalizePane(resultPayload.pane);
    },

    async getProcessInfo(paneId: string): Promise<PaneProcessInfo> {
      const result = await runner(herdrBin, ["pane", "process-info", "--pane", paneId]);
      if (result.code !== 0) {
        throw new HarnessError("pane_unavailable", `process-info indisponível para o pane ${paneId}`, {
          code: result.code,
          stderr: result.stderr.trim().slice(0, 400),
        });
      }
      const envelope = asRecord(parseJson(result.stdout, `herdr pane process-info ${paneId}`), "herdr pane process-info");
      if (envelope.error !== undefined) {
        throw new HarnessError("pane_unavailable", `Herdr reportou erro para o pane ${paneId}`, {
          error: envelope.error,
        });
      }
      const resultPayload = asRecord(envelope.result, "herdr pane process-info result");
      return normalizeProcessInfo(resultPayload.process_info);
    },

    async startAgent(input: StartAgentInput): Promise<void> {
      const result = await runner(herdrBin, [
        "agent",
        "start",
        input.name,
        "--kind",
        "opencode",
        "--pane",
        input.pane,
        "--timeout",
        String(input.timeoutMs),
        "--",
        "--session",
        input.sessionId,
        input.worktree,
      ]);
      if (result.code !== 0) {
        throw new HarnessError("agent_start_failed", "o Herdr não confirmou a inicialização do worker", {
          code: result.code,
          stderr: result.stderr.trim().slice(0, 400),
        });
      }
      const stdout = result.stdout.trim();
      if (stdout !== "") {
        try {
          const envelope = asRecord(JSON.parse(stdout), "herdr agent start");
          if (envelope.error !== undefined) {
            throw new HarnessError("agent_start_failed", "Herdr reportou erro ao iniciar o worker", {
              error: envelope.error,
            });
          }
        } catch (error) {
          if (error instanceof HarnessError) throw error;
          // Saída não-JSON não é prova de prontidão, mas também não é falha
          // definitiva: a confirmação real ocorre via `pane get`.
        }
      }
    },
  };
}
