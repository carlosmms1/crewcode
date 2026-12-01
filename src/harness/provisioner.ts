import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  AGENT_RESOLUTION_ATTEMPTS,
  AGENT_RESOLUTION_INTERVAL_MS,
  assertModelAvailable,
  formatModelRef,
  normalizeRequest,
  normalizeVariant,
  parseModelRef,
} from "./config.ts";
import { HarnessError, fail, isHarnessError } from "./errors.ts";
import { createGitAdapter, type GitAdapter } from "./git.ts";
import { createHerdrAdapter, type HerdrAdapter } from "./herdr.ts";
import { createOpenCodeAdapter, type OpenCodeAdapter } from "./opencode.ts";
import { defaultRunner, type Runner } from "./runner.ts";
import { createStore, type Store } from "./store.ts";
import type {
  EffectiveAgent,
  ModelRef,
  PaneInfo,
  PaneProcessInfo,
  ProvisionError,
  ProvisionEvent,
  ProvisionRequest,
  ProvisionResult,
  ProvisionStatus,
  StatusQuery,
  StatusResult,
  WorkerRecord,
} from "./types.ts";
import type { SessionInfo } from "./opencode.ts";

export interface ProvisionPolicy {
  assertAgentAllowed(agent: string): void;
  assertBranchAllowed(branch: string): void;
  assertModelAllowed(agent: string, model: ModelRef): void;
}

export interface ProvisionerDeps {
  policy: ProvisionPolicy;
  repositoryDirectory: string;
  git: GitAdapter;
  opencode: OpenCodeAdapter;
  herdr: HerdrAdapter;
  storeFactory: (commonDir: string) => Store;
  now: () => Date;
  /**
   * Espera entre reconsultas de agentes efetivos. Injetável para manter os
   * testes determinísticos (sem timers reais); em produção usa `setTimeout`.
   * Ausente ⇒ `defaultSleep`.
   */
  sleep?: (ms: number) => Promise<void>;
}

export interface Provisioner {
  provision(raw: ProvisionRequest): Promise<ProvisionResult>;
  status(query: StatusQuery): Promise<StatusResult>;
}

export function createDefaultDeps(
  policy: ProvisionPolicy,
  runner: Runner = defaultRunner,
  env: NodeJS.ProcessEnv = process.env,
  now: () => Date = () => new Date(),
  repositoryDirectory = env.HARNESS_REPO_DIR ?? process.cwd(),
): ProvisionerDeps {
  return {
    policy,
    repositoryDirectory,
    git: createGitAdapter(runner),
    opencode: createOpenCodeAdapter(runner, env),
    herdr: createHerdrAdapter(runner, env),
    storeFactory: (commonDir) => createStore(commonDir),
    now,
    sleep: defaultSleep,
  };
}

/** Espera de produção entre reconsultas; testes injetam uma versão sem timer. */
function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Resolve o agente efetivo da worktree reconsultando `listEffectiveAgents`
 * quando ele não aparece na primeira leitura (cache frio de worktree nova).
 * Limitado a `AGENT_RESOLUTION_ATTEMPTS` leituras, com espera de
 * `AGENT_RESOLUTION_INTERVAL_MS` apenas entre tentativas. Erros do adapter não
 * são mascarados: propagam imediatamente como hoje.
 */
async function resolveEffectiveAgent(
  opencode: OpenCodeAdapter,
  worktree: string,
  agentId: string,
  sleep: (ms: number) => Promise<void>,
): Promise<EffectiveAgent | undefined> {
  for (let attempt = 1; attempt <= AGENT_RESOLUTION_ATTEMPTS; attempt += 1) {
    const agents = await opencode.listEffectiveAgents(worktree);
    const agent = agents.find((entry) => entry.id === agentId);
    if (agent !== undefined) return agent;
    if (attempt < AGENT_RESOLUTION_ATTEMPTS) await sleep(AGENT_RESOLUTION_INTERVAL_MS);
  }
  return undefined;
}

function iso(date: Date): string {
  return date.toISOString();
}

function samePath(a: string | undefined, b: string): boolean {
  if (a === undefined) return false;
  return path.resolve(a) === path.resolve(b);
}

function event(at: string, type: string, detail?: Record<string, unknown>): ProvisionEvent {
  const entry: ProvisionEvent = { at, type };
  if (detail !== undefined) entry.detail = detail;
  return entry;
}

function toResult(record: WorkerRecord, idempotent: boolean, error?: WorkerRecord["errors"][number]): ProvisionResult {
  const result: ProvisionResult = {
    taskId: record.taskId,
    worker: record.worker,
    agent: record.agent,
    model: record.model,
    worktree: record.worktree,
    branch: record.branch,
    pane: record.pane,
    sessionId: record.sessionId,
    status: record.status,
    idempotent,
    attempts: record.attempts,
  };
  if (record.workspace !== undefined) result.workspace = record.workspace;
  if (error !== undefined) result.error = error;
  return result;
}

function identityDiffs(
  record: WorkerRecord,
  expected: { worker: string; agent: string; model: ModelRef; worktree: string; pane: string },
): string[] {
  const diffs: string[] = [];
  if (record.worker !== expected.worker) diffs.push(`worker: ${record.worker} != ${expected.worker}`);
  if (record.agent !== expected.agent) diffs.push(`agent: ${record.agent} != ${expected.agent}`);
  if (formatModelRef(record.model) !== formatModelRef(expected.model)) {
    diffs.push(`model: ${formatModelRef(record.model)} != ${formatModelRef(expected.model)}`);
  }
  if (path.resolve(record.worktree) !== path.resolve(expected.worktree)) {
    diffs.push(`worktree: ${record.worktree} != ${expected.worktree}`);
  }
  if (record.pane !== expected.pane) diffs.push(`pane: ${record.pane} != ${expected.pane}`);
  return diffs;
}

function sessionMismatches(
  session: SessionInfo,
  expected: { agent: string; model: ModelRef; worktree: string },
): string[] {
  const mismatches: string[] = [];
  if (session.agent !== expected.agent) mismatches.push(`agent: ${String(session.agent)} != ${expected.agent}`);
  if (session.model === undefined) {
    mismatches.push("model: ausente na sessão");
  } else {
    if (session.model.providerID !== expected.model.providerID || session.model.id !== expected.model.id) {
      mismatches.push(
        `model: ${session.model.providerID}/${session.model.id} != ${expected.model.providerID}/${expected.model.id}`,
      );
    }
    if (normalizeVariant(session.model.variant) !== expected.model.variant) {
      mismatches.push(`variant: ${String(session.model.variant)} != ${String(expected.model.variant)}`);
    }
  }
  if (!samePath(session.directory, expected.worktree)) {
    mismatches.push(`location.directory: ${String(session.directory)} != ${expected.worktree}`);
  }
  return mismatches;
}

function paneAvailable(pane: PaneInfo): boolean {
  return pane.agent === undefined && pane.agentSession === undefined;
}

const SHELL_NAMES = new Set([
  "zsh",
  "bash",
  "sh",
  "fish",
  "dash",
  "ksh",
  "tcsh",
  "csh",
  "nu",
  "xonsh",
  "pwsh",
  "powershell",
  "elvish",
]);

/**
 * Um pane só está disponível se o foreground é o shell (ou nada além dele).
 * Um editor, comando ou agente em foreground torna o pane impróprio.
 */
function foregroundIsShell(info: PaneProcessInfo): boolean {
  return info.foreground.every((process) => SHELL_NAMES.has(process.name));
}

export function createProvisioner(deps: ProvisionerDeps): Provisioner {
  const now = deps.now;
  const sleep = deps.sleep ?? defaultSleep;

  const repositoryCommonDir = async (): Promise<string> => {
    try {
      const anchor = await deps.git.inspect(await realpath(deps.repositoryDirectory));
      return await realpath(anchor.commonDir);
    } catch {
      fail("repository_unavailable", "não foi possível localizar o repositório do harness", {
        directory: deps.repositoryDirectory,
      });
    }
  };

  const assertRepository = async (commonDir: string, target: string): Promise<void> => {
    if (await realpath(commonDir) !== await repositoryCommonDir()) {
      fail("external_worktree", "diretório fora do repositório do harness", { worktree: target });
    }
  };

  const confirmPane = async (record: WorkerRecord): Promise<{ status: ProvisionStatus; detail: string[] }> => {
    let pane: PaneInfo;
    try {
      pane = await deps.herdr.getPane(record.pane);
    } catch (error) {
      return { status: "inconsistent", detail: [isHarnessError(error) ? error.message : "pane indisponível"] };
    }
    const detail: string[] = [];
    const sessionValue = pane.agentSession?.value;
    if (sessionValue !== record.sessionId || pane.agentSession?.agent !== "opencode") {
      detail.push(`agent_session: ${String(sessionValue)} != ${record.sessionId}`);
    }
    if (!samePath(pane.foregroundCwd, record.worktree)) {
      detail.push(`foreground_cwd: ${String(pane.foregroundCwd)} != ${record.worktree}`);
    }
    return { status: detail.length === 0 ? "active_validated" : "inconsistent", detail };
  };

  const refreshExisting = async (store: Store, record: WorkerRecord): Promise<ProvisionResult> => {
    const at = iso(now());
    let session: SessionInfo | undefined;
    try {
      session = await deps.opencode.getSession(record.sessionId);
    } catch (error) {
      const message = isHarnessError(error) ? error.message : "falha ao consultar a sessão";
      record.status = "inconsistent";
      record.errors.push({ code: "session_missing", message });
      record.events.push(event(at, "inconsistent", { reason: "session_missing" }));
      record.timestamps.updatedAt = at;
      await store.upsert(record);
      return toResult(record, true, record.errors[record.errors.length - 1]);
    }

    const mismatches = sessionMismatches(session, {
      agent: record.agent,
      model: record.model,
      worktree: record.worktree,
    });
    if (mismatches.length > 0) {
      record.status = "inconsistent";
      record.errors.push({
        code: "session_mismatch",
        message: "a sessão persistida diverge do provisionamento registrado",
        details: { mismatches },
      });
      record.events.push(event(at, "inconsistent", { reason: "session_mismatch", mismatches }));
      record.timestamps.updatedAt = at;
      await store.upsert(record);
      return toResult(record, true, record.errors[record.errors.length - 1]);
    }

    // Sessão íntegra: primeiro confirma um vínculo já ativo, sem criar sessão.
    const confirmation = await confirmPane(record);
    if (confirmation.status === "active_validated") {
      record.status = "active_validated";
      record.timestamps.confirmedAt = record.timestamps.confirmedAt ?? at;
      record.events.push(event(at, "active_validated", { idempotent: true }));
      record.timestamps.updatedAt = at;
      await store.upsert(record);
      return toResult(record, true);
    }

    // Recuperação limitada: somente estados em que o start não foi confirmado
    // podem reutilizar a sessão preservada. Estados inconsistentes continuam
    // fail-closed para evitar iniciar um segundo processo sobre vínculo ambíguo.
    if (record.status === "session_created" || record.status === "worker_started_unconfirmed") {
      const resumeError = async (error: HarnessError): Promise<ProvisionResult> => {
        const failedAt = iso(now());
        record.status = "session_created";
        record.attempts += 1;
        record.errors.push(error.toProvisionError());
        record.events.push(event(failedAt, "worker_resume_failed", { code: error.code }));
        record.timestamps.updatedAt = failedAt;
        await store.upsert(record);
        return toResult(record, true, error.toProvisionError());
      };

      let pane: PaneInfo;
      try {
        pane = await deps.herdr.getPane(record.pane);
      } catch (error) {
        return resumeError(
          isHarnessError(error) ? error : new HarnessError("pane_unavailable", "pane indisponível para retomar worker"),
        );
      }
      if (!paneAvailable(pane)) {
        return resumeError(new HarnessError("pane_busy", `o pane ${record.pane} já está ocupado`));
      }
      if (!samePath(pane.foregroundCwd, record.worktree)) {
        return resumeError(
          new HarnessError("pane_worktree_mismatch", `o pane ${record.pane} não está na worktree registrada`, {
            foregroundCwd: pane.foregroundCwd,
            worktree: record.worktree,
          }),
        );
      }
      let processInfo: PaneProcessInfo;
      try {
        processInfo = await deps.herdr.getProcessInfo(record.pane);
      } catch (error) {
        return resumeError(
          isHarnessError(error) ? error : new HarnessError("pane_unavailable", "process-info indisponível"),
        );
      }
      if (!foregroundIsShell(processInfo)) {
        return resumeError(
          new HarnessError("pane_busy", `o pane ${record.pane} não está em um shell disponível`, {
            foreground: processInfo.foreground.map((process) => process.name),
          }),
        );
      }

      const resumedAt = iso(now());
      record.attempts += 1;
      record.events.push(event(resumedAt, "worker_resume_requested", { sessionId: record.sessionId }));
      try {
        await deps.herdr.startAgent({
          name: record.worker,
          pane: record.pane,
          sessionId: record.sessionId,
          worktree: record.worktree,
          timeoutMs: 30_000,
        });
      } catch (error) {
        const harnessError = isHarnessError(error)
          ? error
          : new HarnessError("agent_start_failed", (error as Error).message);
        // attempts já foi incrementado para esta tentativa.
        record.attempts -= 1;
        return resumeError(harnessError);
      }
      record.status = "worker_started_unconfirmed";
      record.timestamps.startedAt = iso(now());
      record.timestamps.updatedAt = record.timestamps.startedAt;
      record.events.push(event(record.timestamps.startedAt, "worker_resumed", { sessionId: record.sessionId }));
      await store.upsert(record);

      const resumed = await confirmPane(record);
      const confirmedAt = iso(now());
      if (resumed.status === "active_validated") {
        record.status = "active_validated";
        record.timestamps.confirmedAt = confirmedAt;
        record.events.push(event(confirmedAt, "active_validated", { resumed: true }));
        record.timestamps.updatedAt = confirmedAt;
        await store.upsert(record);
        return toResult(record, true);
      }
      record.status = "inconsistent";
      const error: ProvisionError = {
        code: "worker_unconfirmed",
        message: "o vínculo do worker retomado não foi confirmado",
        details: { detail: resumed.detail },
      };
      record.errors.push(error);
      record.events.push(event(confirmedAt, "inconsistent", { reason: "worker_unconfirmed", detail: resumed.detail }));
      record.timestamps.updatedAt = confirmedAt;
      await store.upsert(record);
      return toResult(record, true, error);
    }

    record.status = "inconsistent";
    const error: ProvisionError = {
      code: "worker_unconfirmed",
      message: "o vínculo entre pane, sessão e worktree não foi confirmado",
      details: { detail: confirmation.detail },
    };
    record.errors.push(error);
    record.events.push(event(at, "inconsistent", { reason: "worker_unconfirmed", detail: confirmation.detail }));
    record.timestamps.updatedAt = at;
    await store.upsert(record);
    return toResult(record, true, error);
  };

  const runProvision = async (store: Store, request: ProvisionRequest, worktree: string, git: Awaited<ReturnType<GitAdapter["inspect"]>>): Promise<ProvisionResult> => {
    const agent = await resolveEffectiveAgent(deps.opencode, worktree, request.agent, sleep);
    if (agent === undefined) {
      fail("agent_not_found", `agente não encontrado na worktree: ${request.agent}`);
    }
    if (agent.mode === "subagent") {
      fail("agent_incompatible", `agente ${request.agent} está em modo subagent e não pode executar como worker principal`, {
        mode: agent.mode,
      });
    }

    let model: ModelRef;
    if (request.modelOverride !== undefined) {
      model = parseModelRef(request.modelOverride);
    } else if (agent.model !== undefined) {
      model = agent.model;
    } else {
      fail("model_unresolved", `agente ${request.agent} não define modelo e nenhum override foi informado`);
    }
    deps.policy.assertModelAllowed(request.agent, model);
    const models = await deps.opencode.listModels(worktree);
    assertModelAvailable(models, model);

    const existing = await store.get(request.taskId);
    if (existing !== undefined) {
      const diffs = identityDiffs(existing, {
        worker: request.worker,
        agent: request.agent,
        model,
        worktree,
        pane: request.pane,
      });
      if (diffs.length > 0) {
        fail("task_conflict", `a tarefa ${request.taskId} já possui provisionamento com identidade diferente`, {
          taskId: request.taskId,
          diffs,
        });
      }
      if (existing.sessionId !== "") {
        // Idempotência: sessão existente nunca é recriada nem apagada.
        return refreshExisting(store, existing);
      }
      // Falha anterior sem sessão: permite nova tentativa, preservando o histórico.
    }

    const requestedAt = iso(now());
    const attempts = (existing?.attempts ?? 0) + 1;
    const record: WorkerRecord = {
      taskId: request.taskId,
      worker: request.worker,
      agent: request.agent,
      model,
      worktree,
      branch: git.branch,
      pane: request.pane,
      sessionId: "",
      status: "failed",
      timestamps: { requestedAt, updatedAt: requestedAt },
      attempts,
      events: [
        ...(existing?.events ?? []),
        event(requestedAt, "provision_requested", {
          agent: request.agent,
          model: formatModelRef(model),
          worktree,
          pane: request.pane,
        }),
      ],
      errors: existing?.errors ?? [],
    };

    let pane: PaneInfo;
    pane = await deps.herdr.getPane(request.pane);
    if (!paneAvailable(pane)) {
      fail("pane_busy", `o pane ${request.pane} já está ocupado por outro processo/agente`, {
        pane: request.pane,
        agent: pane.agent,
      });
    }
    if (!samePath(pane.foregroundCwd, worktree)) {
      fail("pane_worktree_mismatch", `o pane ${request.pane} não está na worktree solicitada`, {
        pane: request.pane,
        foregroundCwd: pane.foregroundCwd,
        worktree,
      });
    }
    // Pane sem agente ainda pode estar com um comando/editor em foreground.
    const processInfo = await deps.herdr.getProcessInfo(request.pane);
    if (!foregroundIsShell(processInfo)) {
      fail("pane_busy", `o pane ${request.pane} não está em um shell disponível`, {
        pane: request.pane,
        foreground: processInfo.foreground.map((process) => process.name),
      });
    }
    if (pane.workspaceId !== undefined) record.workspace = pane.workspaceId;

    const recordError = async (code: string, error: HarnessError, status: ProvisionStatus): Promise<ProvisionResult> => {
      const at = iso(now());
      record.status = status;
      record.errors.push(error.toProvisionError());
      record.events.push(event(at, "provision_failed", { code }));
      record.timestamps.updatedAt = at;
      await store.upsert(record);
      const provisionError: ProvisionError = { code: error.code, message: error.message };
      if (error.details !== undefined) provisionError.details = error.details;
      return toResult(record, false, provisionError);
    };

    try {
      const created = await deps.opencode.createSession({
        title: request.title ?? `Herdr worker: ${request.worker}`,
        agent: request.agent,
        model,
        directory: worktree,
      });
      record.sessionId = created.id;
      record.status = "session_created";
      record.timestamps.sessionCreatedAt = iso(now());
      record.timestamps.updatedAt = record.timestamps.sessionCreatedAt;
      record.events.push(event(record.timestamps.sessionCreatedAt, "session_created", { sessionId: created.id }));
      await store.upsert(record);
    } catch (error) {
      const harnessError = isHarnessError(error) ? error : new HarnessError("session_create_failed", (error as Error).message);
      // Sessão não criada: estado terminal, sem sessão para preservar.
      return await recordError("session_create_failed", harnessError, "failed");
    }

    let session: SessionInfo;
    try {
      session = await deps.opencode.getSession(record.sessionId);
    } catch (error) {
      const harnessError = isHarnessError(error) ? error : new HarnessError("session_unreadable", (error as Error).message);
      return await recordError("session_unreadable", harnessError, "session_created");
    }
    const mismatches = sessionMismatches(session, { agent: request.agent, model, worktree });
    if (mismatches.length > 0) {
      const harnessError = new HarnessError(
        "session_mismatch",
        "a sessão criada não corresponde ao worker solicitado",
        { mismatches, sessionId: record.sessionId },
      );
      return await recordError("session_mismatch", harnessError, "inconsistent");
    }

    try {
      await deps.herdr.startAgent({
        name: request.worker,
        pane: request.pane,
        sessionId: record.sessionId,
        worktree,
        timeoutMs: request.timeoutMs ?? 30_000,
      });
      record.timestamps.startedAt = iso(now());
      record.status = "worker_started_unconfirmed";
      record.timestamps.updatedAt = record.timestamps.startedAt;
      record.events.push(event(record.timestamps.startedAt, "worker_started", { sessionId: record.sessionId }));
      await store.upsert(record);
    } catch (error) {
      const harnessError = isHarnessError(error) ? error : new HarnessError("agent_start_failed", (error as Error).message);
      // Sessão criada permanece preservada para reconciliação manual.
      return await recordError("agent_start_failed", harnessError, "session_created");
    }

    const confirmation = await confirmPane(record);
    if (confirmation.status === "active_validated") {
      record.status = "active_validated";
      record.timestamps.confirmedAt = iso(now());
      record.events.push(event(record.timestamps.confirmedAt, "active_validated"));
    } else {
      record.status = "inconsistent";
      record.errors.push({
        code: "worker_unconfirmed",
        message: "o vínculo entre pane, sessão e worktree não foi confirmado",
        details: { detail: confirmation.detail },
      });
      record.events.push(event(iso(now()), "inconsistent", { reason: "worker_unconfirmed", detail: confirmation.detail }));
    }
    record.timestamps.updatedAt = iso(now());
    await store.upsert(record);
    // Erros históricos permanecem no registro (observáveis), mas não são
    // propagados como erro do resultado quando o provisionamento está válido.
    if (record.status === "inconsistent") {
      return toResult(record, false, record.errors[record.errors.length - 1]);
    }
    return toResult(record, false);
  };

  return {
    async provision(raw: ProvisionRequest): Promise<ProvisionResult> {
      const request = normalizeRequest(raw);
      deps.policy.assertAgentAllowed(request.agent);
      let worktree: string;
      try {
        worktree = await realpath(request.worktree);
      } catch {
        fail("worktree_missing", `worktree inexistente: ${request.worktree}`);
      }
      const git = await deps.git.inspect(worktree);
      await assertRepository(git.commonDir, worktree);
      if (!git.linkedWorktree) {
        fail("worktree_not_isolated", "provisionamento recusado: o diretório não é uma worktree vinculada exclusiva", {
          worktree,
        });
      }
      deps.policy.assertBranchAllowed(git.branch);
      const store = deps.storeFactory(git.commonDir);
      return store.withLock(request.taskId, () => runProvision(store, request, worktree, git));
    },

    async status(query: StatusQuery): Promise<StatusResult> {
      const baseDir = query.worktree ?? deps.repositoryDirectory;
      let commonDir: string;
      try {
        const worktree = await realpath(baseDir);
        commonDir = (await deps.git.inspect(worktree)).commonDir;
      } catch (error) {
        throw new HarnessError("status_unavailable", "não foi possível localizar o estado do harness", {
          baseDir,
          cause: isHarnessError(error) ? error.code : (error as Error).message,
        });
      }
      await assertRepository(commonDir, baseDir);
      const store = deps.storeFactory(commonDir);
      const all = await store.list();
      let record: WorkerRecord | undefined;
      if (query.taskId !== undefined) {
        record = all.find((entry) => entry.taskId === query.taskId);
      } else {
        record = all.find((entry) => {
          if (query.worktree !== undefined && path.resolve(entry.worktree) === path.resolve(query.worktree)) return true;
          if (query.pane !== undefined && entry.pane === query.pane) return true;
          return false;
        });
      }
      if (record === undefined) {
        return { taskId: query.taskId, found: false, consistent: false, inconsistencies: ["provisionamento não encontrado"] };
      }

      const result: StatusResult = {
        taskId: record.taskId,
        found: true,
        consistent: true,
        status: record.status,
        record,
        inconsistencies: [],
      };

      if (record.sessionId !== "") {
        try {
          const session = await deps.opencode.getSession(record.sessionId);
          const mismatches = sessionMismatches(session, {
            agent: record.agent,
            model: record.model,
            worktree: record.worktree,
          });
          result.opencode = {
            sessionId: record.sessionId,
            exists: true,
            agent: session.agent,
            model: session.model,
            directory: session.directory,
            matches: mismatches.length === 0,
          };
          for (const mismatch of mismatches) result.inconsistencies.push(`opencode: ${mismatch}`);
        } catch {
          result.opencode = { sessionId: record.sessionId, exists: false, matches: false };
          result.inconsistencies.push("opencode: sessão registrada não existe");
        }
      } else {
        result.inconsistencies.push("provisionamento sem sessão criada");
      }

      try {
        const pane = await deps.herdr.getPane(record.pane);
        const sessionMatches =
          pane.agentSession?.value === record.sessionId && pane.agentSession?.agent === "opencode";
        const cwdMatches = samePath(pane.foregroundCwd, record.worktree);
        result.herdr = {
          pane: record.pane,
          exists: true,
          agentSession: pane.agentSession?.value,
          foregroundCwd: pane.foregroundCwd,
          matches: sessionMatches && cwdMatches,
        };
        if (!sessionMatches) {
          result.inconsistencies.push(
            `herdr: agent_session ${String(pane.agentSession?.value)} != ${record.sessionId}`,
          );
        }
        if (!cwdMatches) {
          result.inconsistencies.push(`herdr: foreground_cwd ${String(pane.foregroundCwd)} != ${record.worktree}`);
        }
      } catch {
        result.herdr = { pane: record.pane, exists: false, matches: false };
        result.inconsistencies.push("herdr: pane registrado não existe");
      }

      result.consistent = result.inconsistencies.length === 0;
      return result;
    },
  };
}
