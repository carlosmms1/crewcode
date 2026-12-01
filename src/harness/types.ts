// Tipos públicos do Provisioner Core do harness (OpenCode v2 + Herdr).
// O core é independente do plugin e do CLI; ambos consomem estes contratos.

export type AgentMode = "primary" | "subagent" | "all";

export interface ModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

export interface EffectiveAgent {
  id: string;
  mode: AgentMode;
  model?: ModelRef;
  hidden?: boolean;
}

export interface ModelInfo {
  providerID: string;
  id: string;
  variants: string[];
}

export interface PaneAgentSession {
  agent: string;
  source: string;
  value: string;
}

export interface PaneInfo {
  paneId: string;
  workspaceId?: string;
  tabId?: string;
  cwd?: string;
  foregroundCwd?: string;
  agent?: string;
  agentSession?: PaneAgentSession;
  agentStatus?: string;
}

export interface PaneProcess {
  name: string;
  argv: string[];
  cwd?: string;
  pid?: number;
}

export interface PaneProcessInfo {
  paneId?: string;
  shellPid?: number;
  foreground: PaneProcess[];
}

export interface GitContext {
  worktree: string;
  toplevel: string;
  gitDir: string;
  commonDir: string;
  branch: string;
  headCommit: string;
  /** true quando o diretório é uma worktree vinculada (não o checkout primário). */
  linkedWorktree: boolean;
}

/**
 * Estados de *provisionamento* (infraestrutura), deliberadamente separados do
 * FSM de tarefa do Skipper (READY/IN_PROGRESS/REVIEW/...).
 */
export type ProvisionStatus =
  | "failed"
  | "session_created"
  | "worker_started_unconfirmed"
  | "active_validated"
  | "inconsistent";

export interface ProvisionError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ProvisionEvent {
  at: string;
  type: string;
  detail?: Record<string, unknown>;
}

export interface WorkerRecord {
  taskId: string;
  worker: string;
  agent: string;
  model: ModelRef;
  worktree: string;
  branch: string;
  pane: string;
  workspace?: string;
  sessionId: string;
  status: ProvisionStatus;
  timestamps: {
    requestedAt: string;
    sessionCreatedAt?: string;
    startedAt?: string;
    confirmedAt?: string;
    updatedAt: string;
  };
  attempts: number;
  events: ProvisionEvent[];
  errors: ProvisionError[];
}

export interface ProvisionRequest {
  taskId: string;
  worker: string;
  agent: string;
  worktree: string;
  pane: string;
  /** Override deliberado no formato `provider/model` ou `provider/model#variant`. */
  modelOverride?: string;
  timeoutMs?: number;
  title?: string;
}

export interface ProvisionResult {
  taskId: string;
  worker: string;
  agent: string;
  model: ModelRef;
  worktree: string;
  branch: string;
  pane: string;
  workspace?: string;
  sessionId: string;
  status: ProvisionStatus;
  idempotent: boolean;
  attempts: number;
  error?: ProvisionError;
}

export interface StatusQuery {
  taskId?: string;
  worktree?: string;
  pane?: string;
}

export interface OpencodeCheck {
  sessionId: string;
  exists: boolean;
  agent?: string;
  model?: ModelRef;
  directory?: string;
  matches: boolean;
}

export interface HerdrCheck {
  pane: string;
  exists: boolean;
  agentSession?: string;
  foregroundCwd?: string;
  matches: boolean;
}

export interface StatusResult {
  taskId?: string;
  found: boolean;
  consistent: boolean;
  status?: ProvisionStatus;
  record?: WorkerRecord;
  opencode?: OpencodeCheck;
  herdr?: HerdrCheck;
  inconsistencies: string[];
}
