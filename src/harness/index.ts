// Provisioner Core — execução determinística de provisionamento de workers
// OpenCode v2 sob lifecycle Herdr. Reutilizado pelo CLI e pelo plugin.
export * from "./types.ts";
export { HarnessError, fail, isHarnessError } from "./errors.ts";
export type { Runner, CommandResult, RunOptions } from "./runner.ts";
export { defaultRunner, parseJson, asRecord } from "./runner.ts";
export {
  parseModelRef,
  formatModelRef,
  normalizeRequest,
  assertModelAvailable,
  DEFAULT_TIMEOUT_MS,
  AGENT_RESOLUTION_ATTEMPTS,
  AGENT_RESOLUTION_INTERVAL_MS,
} from "./config.ts";
export { createGitAdapter, type GitAdapter } from "./git.ts";
export { createOpenCodeAdapter, type OpenCodeAdapter, type SessionInfo } from "./opencode.ts";
export { createHerdrAdapter, type HerdrAdapter } from "./herdr.ts";
export { createStore, type Store } from "./store.ts";
export {
  createProvisioner,
  createDefaultDeps,
  type Provisioner,
  type ProvisionerDeps,
  type ProvisionPolicy,
} from "./provisioner.ts";

import { createProvisioner, type ProvisionerDeps } from "./provisioner.ts";
import type { ProvisionRequest, ProvisionResult, StatusQuery, StatusResult } from "./types.ts";

/** Conveniência: provisiona um worker com adaptadores reais (CLI/plugin). */
export async function provisionWorker(
  raw: ProvisionRequest,
  deps: ProvisionerDeps,
): Promise<ProvisionResult> {
  return createProvisioner(deps).provision(raw);
}

/** Conveniência: consulta/reconcilia o estado sem efeitos colaterais. */
export async function getWorkerStatus(
  query: StatusQuery,
  deps: ProvisionerDeps,
): Promise<StatusResult> {
  return createProvisioner(deps).status(query);
}
