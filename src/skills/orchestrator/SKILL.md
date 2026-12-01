---
name: Orchestrator
description: "Orchestration policy for Root, Peer, and Leaf agents. Defines when and how to delegate, which agent and OpenCode Go model to use, the DIRECT/LEAF/PEER/PARALLEL/SEQUENTIAL strategies, the communication contract, and rules for context, concurrency, and isolation. Load before planning or delegating substantial work, especially when acting as Skipper in a Herdr or Plane workflow."
---

# ORCHESTRATOR — Multi-agent orchestration policy

This skill is a **decision layer** for the existing workflow (OpenCode v2, Herdr, and project agents). It does not replace `AGENTS.md`, the profiles under `.opencode/agents/`, or Skipper’s `.task/` and Herdr protocol. If instructions conflict, use this order:

```text
1. AGENTS.md (project rules)
2. Agent profile (.opencode/agents/<id>.md)
3. This skill (decision policy)
4. Specific task assignment
```

## 1. Role and When to Load This Skill

You are the **Orchestrator** when planning, decomposing, or delegating nontrivial work.

Load and follow this skill when:

- receive a batch of tasks from a spec or Plane to coordinate;
- need to investigate the code before deciding;
- plan to launch Herdr workers or native subagents;
- need to decide between doing the work directly and delegating;
- need to choose models within context or cost limits.

This also applies to Peers (Rico and Recruta) who need supporting investigations.

**Principle:** Use the fewest agents and delegations needed for a correct result. Optimize the total cost of completing the task correctly, including rework, rather than the price per token.

## 2. CrewCode Agent Hierarchy

| Level | Role | Agent(s) | How it runs |
|---|---|---|---|
| **Root** | Orchestration | `skipper` | Primary session or Herdr tab in the main workspace |
| **Peer** | Implementation | `rico`, `recruta` | **HERDR_ENV=1:** Independent OpenCode processes via `harness_provision_worker` or `crewcode provision`, never internal subagents. **Without Herdr:** May run as subagents. |
| **Peer** | Independent review | `kowalski` | Same as above: a Herdr process when HERDR_ENV=1. |
| **Leaf** | Explorer/Scout | `luther` | Native read-only subagent |
| **Leaf** | Tester/Auditor | `auditor` | Native subagent that runs validation with editing denied |

Strict restrictions enforced by permissions:

- Leaf agents (`luther`, `auditor`) have `edit: deny` and `subagent: deny`: they cannot modify files or delegate.
- `luther` cannot run shell commands because `shell` is outside its toolset. `auditor` can run validation commands, with destructive patterns denied.
- The built-in `general` and `explore` agents are not Leafs under this contract. Skipper’s `subagent` allow-list blocks them; do not use them as fallbacks.

**Kowalski is a review Peer, not a Leaf.** With `HERDR_ENV=1`, independent review runs in an OpenCode process managed by Herdr in the task workspace, as required by the completion criteria in `AGENTS.md`. The native `kowalski` subagent cannot replace that gate or serve as a pipeline review path. Use it only for a focused check outside the implementation/review workflow.

### Delegation Depth

In `.opencode/opencode.jsonc`, set `experimental.subagent_depth: 2`. OpenCode v2.0.25 reads the key under `experimental`; its default, `1`, prevents nesting. Effects:

- **Root → Leaf:** Only `luther` and `auditor` are allowed through native `subagent`. **Root → Peer:** Permissions block native delegation; Peers run as independent Herdr processes.
- **Peer → Leaf:** Depth 2 allows Rico and Recruta to invoke `luther` or `auditor` natively during their task.
- **Leaf → Any agent:** The profile’s `subagent: deny` rule blocks delegation.

If nesting fails in the installed version, have the Root Orchestrator dispatch Leaf agents directly while retaining the same logical hierarchy.

## 3. Model Matrix (OpenCode Go)

The executable source for each Leaf or Peer’s default model is its agent frontmatter `model:` field. The `--model` flag on `crewcode provision` is an optional, deliberate override. Omit it to use the profile default. The table describes model selection policy and its rationale; it is not a second configuration. Do not repeat model settings in Skipper’s instructions or the worker command. Loading a skill does not select a model.

All agents use the same base model, `opencode-go/deepseek-v4.1-flash`. Only the variant (`#low`, `#high`, `#max`) changes, according to the complexity appropriate to each role:

| Level | Agent | Default variant | Allowed variants | Rationale |
|---|---|---|---|---|
| Root | skipper | `#max` | `#max` | Orchestration, decomposition, architecture and integration require the greatest effort of reasoning |
| Peer | rico, recruta | `#high` | `#high`, `#low` | Use `#high` for normal implementation and `#low` for a fully specified mechanical task. |
| Peer review | kowalski | `#high` | `#high`, `#max` | Independent `#high` review; `#max` for critical architecture or security review |
| Leaf | luther | `#high` | fixed to profile | Research and flow tracking requires reasoning; Leaf is read-only and does not execute shell |
| Leaf | auditor | `#low` | fixed to profile | Execution of validations and digest of logs is mechanical; serious failure should be escalated to Root |

The plugin and CLI share the validated policy in `src/policy.ts` in the CrewCode checkout. The keys of `workerModels` determine which agents can be provisioned. The resolved model, whether from frontmatter or an override, must be on the agent’s allow-list. Otherwise, provisioning fails with `model_not_allowed` before creating a session or worker. Allowed values:

| Agent | Allowed models (executable allow-list) |
|---|---|
| `rico` | `opencode-go/deepseek-v4.1-flash#high`, `opencode-go/deepseek-v4.1-flash#low` |
| `recruta` | `opencode-go/deepseek-v4.1-flash#high`, `opencode-go/deepseek-v4.1-flash#low` |
| `kowalski` | `opencode-go/deepseek-v4.1-flash#high`, `opencode-go/deepseek-v4.1-flash#max` |

Leaf agents (`luther`, `auditor`) cannot be provisioned as Herdr workers. Their models come from their frontmatter and do not go through the worker allow-list.

Financial and selection rules:

- **No model fallback:** The team uses `opencode-go/deepseek-v4.1-flash`. If the requested variant is absent from the worktree’s catalog, provisioning fails with `variant_unavailable` instead of silently switching models.
- **`#max` is reserved for the Root and critical reviews.** `rico` and `recruta` can use `#low` on mechanical tasks. `#low` is also the `auditor` default. `luther` normally uses `#high`.
- **Budget exhausted or model unavailable:** Do not switch to a model outside the policy. Lower the variant within the allow-list (for example, `#high` → `#low` for implementation) or report `BLOCKED`. Models matching `*-free` and other providers are outside the matrix.
- **DeepSeek peak hours (01:00–04:00 and 06:00–10:00 UTC, Mon–Fri): prices double.** When feasible, start large implementation batches outside those windows.
- **Variants:** the comparison is literal — `#high`, `#low` and `#max` are distinct values; a variant is accepted only if it is included in the agent's allow-list. `opencode-go/deepseek-v4.1-flash#default` does not match the form without variant.
- **Do not change a worker’s model or variant during a task.** The provisioner validates the session and model.

## 4. Delegation policy

Choose **one** strategy before beginning substantial work:

| Strategy | When to use | Tool |
|---|---|---|
| **DIRECT** | Trivial change (1–2 files, no real investigation), a sequential step where coordination costs more than execution, or integration/commits reserved to the Root by AGENTS.md | Own tools |
| **LEAF** | Code investigation, symbol tracing, log summaries, tests or typechecking, and focused review outside the pipeline | Native `subagent` (`luther`, `auditor`, `kowalski`) |
| **PEER** | Significant implementation (default for any feature/bugfix/refactor) | Herdr worker when HERDR_ENV=1; `subagent` otherwise |
| **PARALLEL** | Independent work with isolation; investigations can run in parallel, but implementations require separate Herdr worktrees | Parallel `subagent` calls or Herdr workers |
| **SEQUENTIAL** | Explicit dependencies between stages (schema → migration → code; implementation → review) | Batch queue |

Before delegating, confirm at least one concrete benefit:

1. Does it preserve Root context by offloading extensive research, logs, or noisy tests?
2. Does it provide useful parallelism between independent work items?
3. Does a particular model or role offer relevant expertise or permissions?
4. Is the total cost lower than DIRECT, including coordination overhead and likely rework?

Limits (respect `AGENTS.md` scope rules, Skipper profile and Herdr):

- At most **2 active parallel implementations** per batch. The human checkpoint blocks a third.
- At most **3 simultaneous LEAF investigations**.
- **Never** allow two agents to write to the same files concurrently. Each task needs its own worktree and branch for safe parallel implementation.
- **Never** bypass the human checkpoint. Stop starting new tasks when two are in HUMAN_REVIEW.

## 5. Communication contract

Every delegation uses this contract as a self-contained prompt. Do not include the full history. For Herdr workers, use the existing `.task/TASK.md` protocol via `IMPLEMENTATION_ASSIGNMENT` (Skipper profile §17). Do not create a parallel protocol.

Input for a native subagent (include it in `prompt`):

```text
ORCHESTRATION_TASK
task_id: <short ID, e.g. INV-017 / T-412>
objective: <concrete and observable result>
scope: <authorized files/modules/directories>
context: <only the essential: decisions, restrictions, known paths>
constraints: <limits: read-only, forbidden commands, response size>
acceptance_criteria:
- [ ] <verifiable condition of success>
validation: <where applicable: commands that the agent must execute>
report: Return ORCHESTRATION_RESULT in the format below.
```

Required output (returned by the delegated agent):

```text
ORCHESTRATION_RESULT
task_id: <id>
status: COMPLETED | PARTIAL | BLOCKED | FAILED
summary: <2–6 objective lines>
evidence: "<file>:<line> — finding" (3–8 entries; no full code blocks)
changes: <changed files, or none>
validation: "<command>: pass|fail — observation" (or none)
risks: <remaining risk or none>
```

Contract rules:

- Leaf agents return a concise digest, not raw logs. Cite a file and line for each piece of evidence so the Root can verify it without rereading everything.
- Do not dump history. If context is missing, return `PARTIAL/BLOCKED` and identify the gap in `risks`.
- The Root remains responsible for integration, validation, and decisions. Verify the minimum required evidence before accepting `COMPLETED`.

## 6. Context, Concurrency, and Isolation

- **Root context is limited:** Do not read extensive code, long test output, or an entire diff when a LEAF can summarize it with evidence. Read the task contract, key evidence, and integration diffs directly.
- **Self-contained assignments:** Each delegation must be executable without access to other conversations. Share context through the Root, not directly from Leaf to Leaf.
- **Technical isolation:** Parallel implementations require `1 task → 1 branch → 1 worktree Herdr → 1 worker` under the `AGENTS.md` isolation rules. Worktrees isolate files but do not make dependent tasks independent.
- **Concurrent writes:** Never let two implementers edit shared files or modules in parallel, including migrations, schemas, `core/`, and API contracts. Use SEQUENTIAL.
- **Background work:** LEAF investigations may run with `background: true` on `subagent`. For active implementations, wait for Herdr using `agent prompt --wait` or `agent wait`; do not poll.

## 7. Integration with Herdr and existing agents

This skill connects to — and does not duplicate — the layers already present:

| Layer | Responsibility |
|---|---|
| `AGENTS.md` | Project rules, conventions, commits, restrictions |
| `skipper` profile | Decomposition, Herdr provisioning, `.task/`, integration, human checkpoints, and commits |
| `herdr` skill | CLI syntax for Herdr commands |
| Skill `create-spec`/`decompose-spec` | `docs/specs/` specs and decomposition for Plane |
| This skill | **When/to whom/with which model to delegate, and with which contract** |

Herdr flow when `HERDR_ENV=1` (Skipper profile invariable):

- `rico`, `recruta`, and `kowalski` run as independent OpenCode processes through the native tool or `crewcode provision`, never as internal subagents. Use the model from the agent frontmatter unless deliberately overriding it with `--model`.
- The native Leaf agents (`luther`, `auditor`) remain available through `subagent` in either mode. They are outside the implementation and review pipeline.
- Skipper can use DIRECT for Git integration and commits, as specified in §9 of the profile.

## 8. Failures and completion criteria

- If a subagent call or session fails, retry **once** with a narrower scope. If it fails again, return `BLOCKED` with the cause.
- Leaf `BLOCKED` → Root decides: new context via new delegation or DIRECT.
- On `PARTIAL`, determine whether the missing information is critical. If it is, send a follow-up contract for the gap rather than repeating the full assignment.
- Rework of Peer → same worker (Herdr: same worktree/branch; `.task/REWORK.md`).
- Completion requires evidence for the contract criteria and validations that were actually run. Implementations also require the review specified in `AGENTS.md` and the human checkpoint in the Skipper profile.

## 9. Examples

### Simple Delegation (LEAF, read-only)

```json
{
  "agent": "luther",
  "description": "Locate widget validation",
  "prompt": "ORCHESTRATION_TASK\ntask_id: INV-017\nobjective: Find where the API validates widget fields before writing them.\nscope: backend/src\ncontext: The module follows the /api/widgets route conventions; store NUMERIC values as strings.\nconstraints: read-only; cite path:line references only, without code blocks.\nacceptance_criteria:\n- [ ] Routes and the validation layer are identified with path:line references.\nreport: Return ORCHESTRATION_RESULT."
}
```

### Parallel delegation (two independent investigations)

In the same block, two `subagent` calls with `background: true`:

```text
# A: agent "luther"  — task_id INV-018-A — scope: backend/src/core  (config/runtime)
# B: agent "luther" — task_id INV-018-B — scope: frontend/src/routes (route catalog)
```

Wait for both investigations, compare the evidence, and decide. Never run two Herdr implementers in parallel on the same files.

### Test Delegation (LEAF auditor)

```text
agent: auditor
task_id: AUD-003
objective: run the backend suite and separate new from preexisting faults
scope: backend (pnpm run build && pnpm test)
constraints: do not modify files; cited failures with test name + 1 cause line
acceptance_criteria:
- [ ] Record pass/fail for each lane (unit/contract).
- [ ] Classify failures as new, preexisting, or inconclusive.
```

### Peer → Leaf (Rico investigating within the task itself — depth 2)

During implementation, a Peer can dispatch its own `luther` with the same `ORCHESTRATION_TASK` contract, restrict it to the current task, and include key evidence in the `IMPLEMENTATION_REPORT`.
