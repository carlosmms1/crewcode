import { AGENT_ID_PATTERN, formatModelRef } from "./harness/config.ts";
import { fail } from "./harness/errors.ts";
import type { ProvisionPolicy } from "./harness/provisioner.ts";

interface HarnessPolicyConfig {
  workerModels: Readonly<Record<string, readonly string[]>>;
  protectedBranches: readonly string[];
  toolAgents: readonly string[];
  requireSeparateToolWorktree: boolean;
}

interface HarnessPolicy extends ProvisionPolicy {
  assertToolCaller(agent: string): void;
  assertToolWorktree(target: string, location: string, requestedWorktree: string): void;
}

const MODEL_REF_PATTERN = /^[^/\s#]+(?:\/[^/\s#]+)+(?:#[^/\s#]+)?$/;
const BRANCH_PATTERN = /^\S+$/;

function validateList(values: readonly string[], pattern: RegExp, field: string): readonly string[] {
  if (!Array.isArray(values)) fail("invalid_policy", `lista inválida na política: ${field}`);
  const list = [...values];
  if (list.some((value) => typeof value !== "string" || !pattern.test(value))) {
    fail("invalid_policy", `lista inválida na política: ${field}`);
  }
  return Object.freeze(list);
}

export function createHarnessPolicy(config: HarnessPolicyConfig): HarnessPolicy {
  const { workerModels, protectedBranches, toolAgents, requireSeparateToolWorktree } = config;
  if (typeof workerModels !== "object" || workerModels === null || Array.isArray(workerModels)) {
    fail("invalid_policy", "workerModels deve mapear agentes para listas de modelos");
  }
  if (typeof requireSeparateToolWorktree !== "boolean") {
    fail("invalid_policy", "requireSeparateToolWorktree deve ser booleano");
  }
  const workers = new Map<string, readonly string[]>();
  for (const [agent, models] of Object.entries(workerModels)) {
    if (!AGENT_ID_PATTERN.test(agent)) fail("invalid_policy", `agente inválido na política: ${agent}`);
    workers.set(agent, validateList(models, MODEL_REF_PATTERN, `workerModels.${agent}`));
  }
  const branches = new Set(validateList(protectedBranches, BRANCH_PATTERN, "protectedBranches"));
  const callers = validateList(toolAgents, AGENT_ID_PATTERN, "toolAgents");

  const modelsFor = (agent: string): readonly string[] => {
    const models = workers.get(agent);
    if (models === undefined) {
      fail("agent_not_allowed", `agente não provisionável como worker: ${agent}`, {
        agent,
        allowed: [...workers.keys()],
      });
    }
    return models;
  };

  return Object.freeze<HarnessPolicy>({
    assertAgentAllowed(agent) {
      modelsFor(agent);
    },
    assertBranchAllowed(branch) {
      if (branches.has(branch)) {
        fail("protected_branch", `provisionamento recusado na branch protegida: ${branch}`, { branch });
      }
    },
    assertModelAllowed(agent, model) {
      const allowed = modelsFor(agent);
      const requested = formatModelRef(model);
      if (!allowed.includes(requested)) {
        fail(
          "model_not_allowed",
          `modelo ${requested} não é permitido para o agente ${agent}; permitidos: ${allowed.join(", ")}`,
          { agent, requested, allowed: [...allowed] },
        );
      }
    },
    assertToolCaller(agent) {
      if (!callers.includes(agent)) {
        fail("unauthorized_agent", `agente não autorizado a usar o harness: ${agent}`, {
          agent,
          authorized: [...callers],
        });
      }
    },
    assertToolWorktree(target, location, requestedWorktree) {
      if (requireSeparateToolWorktree && target === location) {
        fail("invalid_request", "provisionamento recusado na localização do próprio orquestrador", {
          worktree: requestedWorktree,
        });
      }
    },
  });
}

export const crewCodePolicy = createHarnessPolicy({
  workerModels: {
    rico: ["opencode-go/deepseek-v4.1-flash#high", "opencode-go/deepseek-v4.1-flash#low"],
    recruta: ["opencode-go/deepseek-v4.1-flash#high", "opencode-go/deepseek-v4.1-flash#low"],
    kowalski: ["opencode-go/deepseek-v4.1-flash#high", "opencode-go/deepseek-v4.1-flash#max"],
  },
  protectedBranches: ["main", "master", "HEAD"],
  toolAgents: ["skipper"],
  requireSeparateToolWorktree: true,
});
