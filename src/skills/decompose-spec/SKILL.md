---
name: decompose-spec
description: "Break an approved SDD spec or PRD into cohesive implementation tasks, with explicit traceability to stable acceptance criterion and constraint IDs. Use after approval to prepare a backlog in Plane or another project-defined tool. Do not invent or rewrite product requirements."
slash: true
---

# Decompose Spec

Turn an **approved spec** into the smallest useful set of cohesive implementation tasks, preserving end-to-end traceability.

Plan units of work. Do not redefine product behavior or replace the technical plan for executing an individual task.

## Required Reference

Before proposing or creating tasks, read [references/task-template.md](references/task-template.md) and follow its metadata conventions.

## Preconditions

Before decomposing:

1. Read the full source spec.
2. Confirm that the spec has a stable ID.
3. Confirm that the spec is `Approved`, unless the user explicitly requests a draft decomposition.
4. Extract the user story, constraint, and acceptance criterion IDs.
5. Read any ADRs or specs referenced by constraints when needed to understand task boundaries.
6. Identify open questions that would make implementation unsafe or ambiguous.

If a material question remains open, do not decide it silently while decomposing the spec.

## Responsibilities

The decomposition shall answer:

- Which cohesive units of work can be handled independently?
- What acceptance criteria does each task implement?
- Which constraints apply to each task?
- In what order should the tasks be carried out?
- Are there any dependencies or blocks?
- Does every acceptance criterion have implementation coverage?

Decomposition **must not**:

- invent new business behavior;
- weaken or reinterpret constraints;
- rewrite the approved spec to fit an implementation idea;
- create microtasks for each file/class/function;
- include a detailed implementation plan that belongs to task execution.

## Sizing Tasks

Prefer tasks that deliver a coherent, reviewable increment.

A good task should normally be:

- comprehensible without requiring several unrelated changes;
- implementable and testable as a unit;
- reviewable in a single focused PR if the project uses one PR per task;
- small enough that failure or rework does not affect unrelated work;
- large enough to avoid administrative microtasks.

Avoid decompositions like:

- "create file";
- "create interface";
- "add method";
- "write unit test" as a separate task when tests are part of the change in functionality.

Prefer cohesive, behavior-oriented tasks, such as:

- "Implement authorized customer registration flow";
- "Guarantee customer context isolation in customer access";
- "Add audit trail to client mutations."

## Traceability contract

Every implementation task shall include:

- `Spec: <SPEC-ID>`
- `Implements: <AC-ID>[, <AC-ID>...]`
- `Constraints: <C-ID>[, <C-ID>...]` when relevant

Example:

```text
Spec: SPEC-CLIENT-001
Implements: AC-01, AC-02
Constraints: C-01, C-03
```

Include user story IDs when useful. Every implementation task must cover its assigned acceptance criteria.

One criterion may require several tasks. A single task may implement several criteria when they form a cohesive change.

Do not force a one-task-per-criterion split.

References to acceptance criteria that do not belong to the task itself should use the ID of the source spec, for example `SPEC-CLIENT-001/AC-01`.

## Coverage Rules

Before decomposing:

1. Every mandatory `AC-XX` must be mapped to at least one task, unless it is explicitly marked as non-implementation verification.
2. Every task must map to at least one `AC-XX`, except tasks explicitly labeled as enabling or infrastructure work needed for later criteria.
3. Enabling tasks must identify which subsequent acceptance criteria they unblock.
4. Map each relevant constraint to the tasks that could affect it.
5. No task may contradict the source spec.

Produce a traceability matrix before task creation when feasible.

Example:

| Criteria | Tasks | Coverage |
| --- | --- | --- |
| AC-01 | Task A | Covered |
| AC-02 | Task A, Task B | Covered |
| AC-03 | Task C | Covered |

Do not consider decomposition complete while any mandatory acceptance criterion is uncovered.

## Dependencies and ordering

Express dependencies only when they are real.

Use:

- `Depends on: <task>`
- `Blocks: <task>`

Avoid artificial sequencing when tasks can be developed independently.

Order dependencies so prerequisites and foundational work come before their consumers. Prefer vertical slices over broad horizontal layers when practical.

## Integration with Plane

When the project uses Plane, confirm workspace and project in `AGENTS.md`
or with the person responsible before creating work items.

1. First prepare the proposed decomposition and traceability matrix.
2. If the project flow requires human approval, do not create work items in Plane before approval.
3. After approval, create a work item in Plane per accepted task.
4. Keep the title of the work item behavior-oriented and concise.
5. Place the traceability metadata near the top of the work item description.
6. Include expected outcomes, scope, acceptance coverage, constraints, and dependencies.
7. Reference the spec path and IDs instead of copying the whole spec into each work item.
8. Put the new implementation work into the project-defined initial backlog status — in this repository, `Backlog` or `Todo` according to the team readiness criterion.
9. Estimate each implementation task using Fibonacci story points in the `Estimate` field, following `AGENTS.md`.

If Plane tools are unavailable, write the task definitions in the same format so they can be created later without losing traceability.

## Task content

Each task shall contain:

### Title

A concise action/result, not a technical checklist.

### Traceability

- Spec
- Implements
- Constraints
- optionally User Stories

### Expected Outcome

Describe what should be true when this task is completed.

### Scope

Describe the boundaries of this work unit without prescribing unnecessary implementation details.

### Verification

List the specific acceptance criteria this task must demonstrate and any checks it must run.

### Dependencies

Only when applicable.

Do not duplicate the Global Definition of Done unless the project requires it within each task.

## Implementation Planning Boundary

The decomposition of tasks is not the technical implementation plan of the task.

Do not prescribe exact filenames, class names, SQL instructions, framework APIs or internal algorithms unless:

- the approved spec or ADR explicitly requires them; or
- the technical detail is itself an architectural constraint.

When Skipper later executes a task, create its implementation plan after reading:

1. the Plane work item, when the project uses Plane;
2. the source spec;
3. the constraints and referenced ADRs;
4. the current code.

## Tests and Acceptance Criteria

Tasks shall require verification against assigned AC IDs.

When the repository allows, encourage tests to refer to AC IDs in names or descriptions, for example:

`AC-02 - rejects client creation without permission`

Do not create separate tasks from "write tests" by default. Tests are part of the behavior implementation unless there is a legitimate independent test effort.

## Human Approval Boundary

Unless the repository policy says otherwise:

- the proposed decomposition can be generated automatically;
- wait for human approval before creating the backlog or making substantial changes to the decomposition;
- do not begin implementation merely because the tasks have been proposed.

If the user explicitly instructs you to create the tasks immediately, this instruction counts as approval for the creation of the tasks, not as permission to change the approved spec.

## Decomposition flow

1. Read and validate the approved spec.
2. Extract the `US-*`, `C-*` and `AC-*` identifiers.
3. Identify cohesive implementation slices.
4. Map every acceptance criterion to one or more proposed tasks.
5. Map relevant constraints to tasks.
6. Identify real dependencies.
7. Check task size and merge unnecessary microtasks.
8. Produce the traceability matrix.
9. Check for uncovered acceptance criteria or orphaned tasks.
10. Present the proposed set of tasks for approval when necessary.
11. Create or update Plane work items only after satisfying the approval requirement.
12. Return the IDs of any work items created and the final acceptance-criteria-to-task matrix.

## Completion Checklist

Before declaring the decomposition completed, check:

- [ ] The source spec ID is stable.
- [ ] The source spec is `Approved`, or a draft decomposition was explicitly requested.
- [ ] Every mandatory AC is covered.
- [ ] Every implementation task references at least one AC.
- [ ] The relevant constraints are mapped.
- [ ] No task invents behavior missing from the spec.
- [ ] Tasks are cohesive, not file-level microtasks.
- [ ] The dependencies are explicit only where real.
- [ ] The proposed tasks can be understood and reviewed independently.
- [ ] The traceability matrix is complete.
- [ ] Any Plane work items preserve the Spec/AC/Constraint references.

## Handoff for execution

A task is ready for execution only when it meets the project’s readiness criteria. In this repository, it needs a clear scope, assigned acceptance criteria, mapped constraints, resolved dependencies, and compliance with `AGENTS.md` completion criteria.

During execution, Skipper treats the source spec as the authority on product behavior and does not reinterpret acceptance criteria to fit the existing implementation.
