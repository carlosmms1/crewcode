// Núcleo testável do plugin companheiro `herdr.reconcile`.
//
// Contexto: o Herdr mantém o estado do pane (`idle`/`working`/`blocked`/`done`) a partir dos
// reports enviados pelo cliente do agente. Um turno que falha termina com report `blocked`, e o
// estado pode ficar preso mesmo SEM permission/question pendente — o que faz
// `herdr agent prompt` responder `agent_blocked` até uma recuperação manual.
//
// Este módulo concentra duas responsabilidades, com socket/relógio/probes injetados:
//   1. o protocolo de report do Herdr — socket unix, request JSON em UMA linha terminada por
//      `\n`, `seq` monotônica (mesma forma usada pela integração gerenciada pelo Herdr);
//   2. a decisão de reconciliar — reenviar `pane.report_agent` com `state: "idle"` APENAS quando
//      não há pendência real para a sessão.
//
// Ele não importa `@opencode/plugin`: assim é exercitado isoladamente por `tests/tooling`. O
// entrypoint `index.ts` é quem fala com o runtime do OpenCode.
import net from "node:net";

/** `source`/`agent` idênticos à integração gerenciada — o report disputa o mesmo slot de estado. */
export const REPORT_SOURCE = "herdr:opencode";
export const REPORT_AGENT = "opencode";
export const REPORT_METHOD = "pane.report_agent";
export const RECONCILE_STATE = "idle";
export const SOCKET_TIMEOUT_MS = 500;

export type ReportState = "working" | "idle" | "blocked";

export interface ReportParams {
  readonly state?: ReportState;
  readonly agent_session_id?: string;
}

/** Forma genérica de uma mensagem do socket (`pane.report_agent`, `pane.get`, `pane.list`...). */
export interface SocketMessage {
  readonly id: string;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface ReportRequest {
  readonly id: string;
  readonly method: string;
  readonly params: {
    readonly pane_id: string;
    readonly source: string;
    readonly agent: string;
    readonly seq: number;
    readonly state?: ReportState;
    readonly agent_session_id?: string;
  };
}

export interface Sequencer {
  next(): number;
  peek(): number;
}

/**
 * `seq` do protocolo: base em `Date.now() * 1000` (como a integração gerenciada) e estritamente
 * crescente, para que um report de reconciliação enviado depois do report `blocked` chegue com
 * `seq` maior e vença a ordem.
 */
export function createReportSequencer(clock: () => number = Date.now): Sequencer {
  let seq = clock() * 1000;
  return {
    next() {
      seq = Math.max(seq + 1, clock() * 1000);
      return seq;
    },
    peek() {
      return seq;
    },
  };
}

export interface ReporterOptions {
  readonly source?: string;
  readonly agent?: string;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly sequencer?: Sequencer;
}

export interface Report {
  readonly seq: number;
  readonly request: ReportRequest;
}

export interface Reporter {
  report(paneId: string, method: string, params: ReportParams): Report;
}

export function createReporter(options: ReporterOptions = {}): Reporter {
  const source = options.source ?? REPORT_SOURCE;
  const agent = options.agent ?? REPORT_AGENT;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const sequencer = options.sequencer ?? createReportSequencer(now);
  return {
    report(paneId, method, params) {
      const seq = sequencer.next();
      const request: ReportRequest = {
        id: `${source}:${now()}:${Math.floor(random() * 1_000_000)
          .toString()
          .padStart(6, "0")}`,
        method,
        params: {
          pane_id: paneId,
          source,
          agent,
          seq,
          ...(params.state === undefined ? {} : { state: params.state }),
          ...(params.agent_session_id === undefined ? {} : { agent_session_id: params.agent_session_id }),
        },
      };
      return { seq, request };
    },
  };
}

/** Endpoint do socket: named pipe no Windows, caminho do socket no resto (igual à integração). */
export function socketEndpoint(socketPath: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? `\\\\.\\pipe\\${socketPath}` : socketPath;
}

/** Request em UMA linha terminada por `\n`, como exige o protocolo do socket do Herdr. */
export function encodeReport(message: SocketMessage): string {
  return `${JSON.stringify(message)}\n`;
}

export interface ReportSocket {
  write(data: string): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  setTimeout(ms: number, listener: () => void): unknown;
  destroy(): void;
}

export type SocketConnector = (endpoint: string) => ReportSocket;

export interface TransportOptions {
  readonly connect?: SocketConnector;
  readonly platform?: NodeJS.Platform;
  readonly timeoutMs?: number;
}

function connectSocket(endpoint: string): ReportSocket {
  const socket = net.createConnection(endpoint);
  return {
    write: (data) => socket.write(data),
    on: (event, listener) => socket.on(event, listener),
    setTimeout: (ms, listener) => socket.setTimeout(ms, listener),
    destroy: () => {
      socket.destroy();
    },
  };
}

function chunkToString(chunk: unknown): string {
  if (typeof chunk === "string") return chunk;
  if (chunk instanceof Uint8Array) return new TextDecoder().decode(chunk);
  return String(chunk);
}

/** Envia o payload e libera assim que houver resposta/erro/timeout — `finish` é idempotente. */
export type SocketSend = (payload: string) => Promise<void>;

export function createSocketTransport(socketPath: string, options: TransportOptions = {}): SocketSend {
  const connect = options.connect ?? connectSocket;
  const endpoint = socketEndpoint(socketPath, options.platform ?? process.platform);
  const timeoutMs = options.timeoutMs ?? SOCKET_TIMEOUT_MS;
  return (payload) =>
    new Promise<void>((resolve) => {
      let socket: ReportSocket;
      try {
        socket = connect(endpoint);
      } catch {
        resolve();
        return;
      }
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve();
      };
      socket.setTimeout(timeoutMs, finish);
      socket.on("data", finish);
      socket.on("error", finish);
      socket.on("end", finish);
      socket.on("close", finish);
      socket.write(payload);
    });
}

function tolerantJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export type SocketRequest = (message: SocketMessage) => Promise<unknown>;

/**
 * Consulta o Herdr pelo mesmo socket: envia a mensagem e resolve com o JSON da primeira linha da
 * resposta. Qualquer falha/erro/timeout resolve `undefined` (nunca rejeita), porque a consulta de
 * ownership precisa ser fail-closed.
 */
export function createSocketQuery(socketPath: string, options: TransportOptions = {}): SocketRequest {
  const connect = options.connect ?? connectSocket;
  const endpoint = socketEndpoint(socketPath, options.platform ?? process.platform);
  const timeoutMs = options.timeoutMs ?? SOCKET_TIMEOUT_MS;
  return (message) =>
    new Promise<unknown>((resolve) => {
      let socket: ReportSocket;
      try {
        socket = connect(endpoint);
      } catch {
        resolve(undefined);
        return;
      }
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let buffer = "";
      const finish = (value: unknown): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        socket.destroy();
        resolve(value);
      };
      timer = setTimeout(() => finish(undefined), timeoutMs);
      timer.unref?.();
      socket.setTimeout(timeoutMs, () => finish(undefined));
      socket.on("data", (chunk) => {
        buffer += chunkToString(chunk);
        const newline = buffer.indexOf("\n");
        if (newline === -1) return;
        finish(tolerantJson(buffer.slice(0, newline)));
      });
      socket.on("error", () => finish(undefined));
      socket.on("end", () => finish(undefined));
      socket.on("close", () => finish(undefined));
      socket.write(encodeReport(message));
    });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readEnvelopeResult(response: unknown): Record<string, unknown> | undefined {
  return asRecord(asRecord(response)?.result);
}

/** Panes de uma resposta de `pane.list`. */
export function panesFromListResponse(response: unknown): readonly unknown[] {
  const panes = readEnvelopeResult(response)?.panes;
  return Array.isArray(panes) ? panes : [];
}

/** Pane de uma resposta de `pane.get`. */
export function paneFromGetResponse(response: unknown): unknown {
  return readEnvelopeResult(response)?.pane;
}

export function paneIdOf(pane: unknown): string | undefined {
  const paneId = asRecord(pane)?.pane_id;
  return typeof paneId === "string" && paneId !== "" ? paneId : undefined;
}

export function paneSessionOf(pane: unknown): string | undefined {
  const value = asRecord(asRecord(pane)?.agent_session)?.value;
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function paneAgentOf(pane: unknown): string | undefined {
  const agent = asRecord(pane)?.agent;
  return typeof agent === "string" && agent !== "" ? agent : undefined;
}

/**
 * Localiza o pane cujo `agent_session` aponta para a sessão. Comparar o vínculo pane↔sessão (e
 * não o `cwd`) evita reconciliar um shell ou outro worker que compartilhe o diretório.
 */
export function findPaneBySession(
  panes: readonly unknown[],
  sessionID: string,
  agent: string = REPORT_AGENT,
): string | undefined {
  for (const pane of panes) {
    if (paneSessionOf(pane) !== sessionID) continue;
    const paneAgent = paneAgentOf(pane);
    if (paneAgent !== undefined && paneAgent !== agent) continue;
    const paneId = paneIdOf(pane);
    if (paneId !== undefined) return paneId;
  }
  return undefined;
}

export interface PaneQueries {
  readonly get: (paneId: string) => Promise<unknown>;
  readonly list: () => Promise<unknown>;
}

export type PaneResolver = (sessionID: string) => Promise<string | undefined>;

/**
 * Resolve o pane a reconciliar. O `preferredPaneId` (o `HERDR_PANE_ID` do processo) só é aceito
 * quando o Herdr confirma que aquele pane está vinculado à sessão; caso contrário procura na
 * lista. Nunca devolve um pane sem vínculo explícito com a sessão.
 */
export function createPaneResolver(queries: PaneQueries, preferredPaneId?: string): PaneResolver {
  return async (sessionID) => {
    if (preferredPaneId !== undefined && preferredPaneId !== "") {
      const pane = paneFromGetResponse(await queries.get(preferredPaneId));
      if (paneSessionOf(pane) === sessionID) return paneIdOf(pane);
    }
    return findPaneBySession(panesFromListResponse(await queries.list()), sessionID);
  };
}

export type BlockerKind = "permission" | "question";

export interface BlockerTracker {
  observe(kind: BlockerKind, sessionID: string, blockerID: string): void;
  answered(kind: BlockerKind, sessionID: string, blockerID: string): void;
  hasPending(sessionID: string): boolean;
  clear(sessionID: string): void;
}

/** Pendências observadas no stream de eventos (permission/question) por sessão. */
export function createBlockerTracker(): BlockerTracker {
  const bySession = new Map<string, Set<string>>();
  const key = (kind: BlockerKind, id: string): string => `${kind}:${id}`;
  return {
    observe(kind, sessionID, blockerID) {
      if (sessionID === "" || blockerID === "") return;
      const current = bySession.get(sessionID);
      if (current) current.add(key(kind, blockerID));
      else bySession.set(sessionID, new Set([key(kind, blockerID)]));
    },
    answered(kind, sessionID, blockerID) {
      const current = bySession.get(sessionID);
      if (!current) return;
      current.delete(key(kind, blockerID));
      if (current.size === 0) bySession.delete(sessionID);
    },
    hasPending(sessionID) {
      return (bySession.get(sessionID)?.size ?? 0) > 0;
    },
    clear(sessionID) {
      bySession.delete(sessionID);
    },
  };
}

export interface ReconcileEvent {
  readonly sessionID: string;
  /** A sessão é filha (subagent de outro agente): nunca interfere. */
  readonly isChild: boolean;
  /** A sessão é a raiz deste pane/localização: só essas podem ser reconciliadas. */
  readonly isPaneRoot: boolean;
}

export type SkipReason =
  | "no-session"
  | "child-session"
  | "foreign-session"
  | "no-pane"
  | "pending-blocker"
  | "probe-failed";

export type ReconcileOutcome =
  | { readonly action: "reconciled"; readonly state: ReportState; readonly sessionID: string; readonly paneId: string; readonly seq: number }
  | { readonly action: "skipped"; readonly sessionID: string; readonly reason: SkipReason };

export interface ReconcileDeps {
  /** Pane Herdr vinculado à sessão (o `agent_session` aponta para ela). */
  readonly resolvePane: PaneResolver;
  /** Há permission/question ainda pendente para a sessão? */
  readonly hasPendingBlocker: (sessionID: string) => Promise<boolean>;
  /** Reenvia `pane.report_agent` com `state: "idle"`; devolve o `seq` usado. */
  readonly reportIdle: (paneId: string, sessionID: string) => Promise<number>;
  /** Aguarda um tick antes de decidir. */
  readonly waitTick: () => Promise<void>;
}

export interface Reconciler {
  handle(event: ReconcileEvent): Promise<ReconcileOutcome>;
}

/**
 * Decisão de reconciliação. Um turno falho SEM pendência real é reconciliado para `idle`; com
 * permission/question pendente nada é enviado (bloqueio legítimo). Qualquer dúvida — pane não
 * identificado, probe indisponível — também interrompe a reconciliação (fail-closed).
 */
export function createReconciler(deps: ReconcileDeps): Reconciler {
  return {
    async handle(event) {
      if (event.sessionID === "") return { action: "skipped", sessionID: event.sessionID, reason: "no-session" };
      if (event.isChild) return { action: "skipped", sessionID: event.sessionID, reason: "child-session" };
      if (!event.isPaneRoot) return { action: "skipped", sessionID: event.sessionID, reason: "foreign-session" };

      const paneId = await deps.resolvePane(event.sessionID);
      if (paneId === undefined) return { action: "skipped", sessionID: event.sessionID, reason: "no-pane" };

      await deps.waitTick();

      let pending: boolean;
      try {
        pending = await deps.hasPendingBlocker(event.sessionID);
      } catch {
        return { action: "skipped", sessionID: event.sessionID, reason: "probe-failed" };
      }
      if (pending) return { action: "skipped", sessionID: event.sessionID, reason: "pending-blocker" };

      const seq = await deps.reportIdle(paneId, event.sessionID);
      return { action: "reconciled", state: RECONCILE_STATE, sessionID: event.sessionID, paneId, seq };
    },
  };
}
