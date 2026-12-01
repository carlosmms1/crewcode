---
name: create-spec
description: "Create or refine a human-readable product specification (PRD) before implementation, using stable spec, user story, constraint, and acceptance criterion IDs. Use for new features, behavior changes, business rules, workflows, permissions, or integrations that need a specification before breaking the work into tasks."
slash: true
---

# Create Spec

Create or refine a product specification that serves as a human-readable source of truth for further decomposition into tasks and implementation.

The specification describes **what problem is being solved, what behavior is expected, what is non-negotiable and how success is verified**. It should not become an implementation plan.

## Required Reference

Before creating a new spec, read [references/spec-template.md](references/spec-template.md) and follow its structure.

## Core Principles

1. **Spec before tasks.** Do not decompose the implementation work while the spec is still being drafted, unless the user explicitly asks for a decomposition draft.
2. **Write for people first.** Prefer clear product or domain language over details about a framework, database, endpoint, class, or file.
3. **Stable traceability.** Assign stable IDs to the spec, user stories, constraints, and acceptance criteria.
4. **Observable acceptance.** Criteria should describe externally observable behavior or another verifiable domain outcome.
5. **Constraints are non-negotiable.** Use them only for requirements the implementation cannot violate.
6. **Do not invent business rules.** If information is missing, record it as an open question or an explicit assumption instead of silently making a decision.
7. **Respect the existing architecture.** Read the relevant ADRs and existing specs when the requested behavior crosses an established architectural decision or domain rule.
8. **Keep the scope explicit.** Declare important exclusions when they avoid ambiguity or undue increase in scope.

## Specification Lifecycle

Use these statuses unless the repository sets another convention:

- `Draft`: in refinement; should not be treated as ready for implementation.
- `Approved`: reviewed by a human and ready to decompose into tasks.
- `Implemented`: All mandatory acceptance criteria have been implemented and verified.
- `Deprecated`: no longer represents active behavior of the product.

Never mark a spec `Approved` on the user’s behalf unless the user explicitly approves it or the repository already defines an automated approval rule.

## Stable identifiers

### Spec ID

Use:

`SPEC-<DOMAIN>-NNN`

Rules:

- `<DOMAIN>` is a short, stable, capitalized domain identifier such as `CLIENT`, `AUTH`, `ACCOUNTING` or `BUDGET`.
- `NNN` is a zero-padded sequence number such as `001`.
- Never reuse an existing spec ID.
- Before choosing an ID, look for existing specs with IDs in the same domain.
- Keep ID stable throughout the spec life cycle, including in later revisions.

Example:

`SPEC-CLIENT-001`

### User Story IDs

Use `US-01`, `US-02`,... inside the spec.

### Constraint IDs

Use `C-01`, `C-02`,... inside the spec.

### Acceptance criterion IDs

Use `AC-01`, `AC-02`,... inside the spec.

Do not renumber existing IDs just because an item has been removed or reordered. Stable IDs are references used by tasks, tests, revisions, and history.

## Required PRD Structure

Every spec that guides implementation must contain these four sections in this order:

1. **Problem / Context**
2. **Solution / User Stories**
3. **Constraints / Non-negotiable Implementation Rules**
4. **Acceptance Criteria**

Optional support sections can come later, especially:

- Out of Scope
- Open Questions
- References
- Traceability

Do not add sections only for the document to appear complete.

## 1. Problem / Context

Explain:

- the current situation;
- who is affected;
- any pain point, limitation, risk, or unmet need;
- why solving it matters.

Don't prescribe implementation here.

Good:

> Representatives without permission to register clients depend on the administrative team, and the system has no explicit rule that distinguishes these workflows.

Avoid:

> Add a Boolean `canCreateClient` in the `users` table.

The latter is a choice of implementation, not the problem.

## 2. Solution / User Stories

Describe expected capabilities and behaviors from the perspective of the user or domain.

Prefer user stories when the role and goal add useful context:

`US-01 — As a <role>, I want <capability>, so that <outcome>.`

A user story expresses intent. Acceptance criteria define verifiable success.

Do not force user story syntax onto purely internal behavior if it obscures the requirement. A concise statement of the behavior is fine.

## 3. Constraints / Non-negotiable Implementation Rules

List only requirements that implementation must preserve regardless of the technical solution chosen.

Examples:

- preserve isolation between tenants or customers;
- audit every mutation;
- maintain backward compatibility with established public contracts;
- respect an architectural boundary required by an ADR;
- keep financial entries balanced.

Each constraint must have a stable ID:

`C-01 — <constraint>`

If a constraint comes from an ADR or another spec, state the source explicitly.

Constraints usually describe **what must remain true**, rather than **how to implement it**.

## 4. Acceptance Criteria

Each acceptance criterion shall have a stable ID and be independently verified.

Prefer Given / When / Then concise when this improves accuracy:

```text
AC-01 — Authorized registration
Given an authenticated representative with permission to register customers
When they request registration for a valid client
Then the client is created and associated with the correct context
```

Given / When / Then is recommended, not mandatory. A concise declarative criterion is valid when clearer.

Every acceptance criterion must be:

- observable or objectively verifiable by another means;
- testable;
- unambiguous;
- focused on behavior/result, not implementation;
- independent enough to be referenced by one or more tasks.

Avoid vague criteria such as:

- "work properly";
- "have good performance";
- "follow good practice."

If a quality attribute matters, make it measurable or explicitly restricted.

## Review ADRs and Existing Specs

Before finalizing the constraints:

1. Look in `docs/adr/`, if it exists, for architectural decisions related to the feature.
2. Search `docs/specs/` for overlapping or previous domain rules.
3. Link to relevant ADRs and specs rather than copying their full contents.
4. If the requested behavior conflicts with an accepted ADR or approved spec, identify the conflict explicitly. Do not silently override it.

Use this conceptual distinction:

- ADR = why an architectural decision was made.
- Spec = what behavior is required and which constraints apply.

Where present, also consult `docs/ARQUITETURA-E-REGRAS.md` for architecture and stable domain rules, and `AGENTS.md` for repository working agreements.

## Scope Control

Add an `Out of Scope` section where related behavior might otherwise be assumed to be included.

Use it to prevent scope creep; do not list every feature the spec does not cover.

## Open Questions and Assumptions

If material information is missing:

- add an `Open Questions` section;
- clearly identify the unresolved decision;
- do not invent an answer;
- keep the spec as `Draft` as long as an unresolved issue prevents reliable implementation.

State minor assumptions explicitly if they do not change product behavior.

## Traceability

At the time of creation, the spec owns the requirement IDs; implementation tasks do not yet need to exist.

When tasks are later derived, each task shall refer to:

- the spec ID;
- the acceptance criteria that it implements;
- the applicable constraints it must satisfy.

Example:

```text
Spec: SPEC-CLIENT-001
Implements: AC-01, AC-03
Constraints: C-01
```

References to acceptance criteria outside the task’s own spec must include the source spec ID, such as `SPEC-CLIENT-001/AC-01`, to avoid ambiguity.

Never renumber an existing AC just because the work was decomposed differently.

## File path

Follow the repository conventions when they exist. Otherwise, prefer:

`docs/specs/features/SPEC-<DOMAIN>-NNN-<short-kebab-title>.md`

Examples:

- `docs/specs/features/SPEC-CLIENT-001-client-registration.md`
- `docs/specs/features/SPEC-AUTH-002-session-expiration.md`

Domain or architecture specs can stay in `docs/specs/domain/` or `docs/specs/architecture/` when this better reflects its purpose.

## Completion Checklist

Before presenting the spec as ready for human approval, check:

- [ ] The spec ID is unique and stable.
- [ ] The status is present.
- [ ] Problem/context explains why work exists without prescribing implementation.
- [ ] Solution/user stories describe the expected capabilities.
- [ ] Every constraint has a stable ID `C-XX`.
- [ ] Every acceptance criterion has a stable ID `AC-XX`.
- [ ] Acceptance criteria are objective and testable.
- [ ] Relevant ADRs/specs were consulted and referenced.
- [ ] Material ambiguity is explicit.
- [ ] Important out-of-scope behaviors are declared when necessary.
- [ ] The spec does not contain decomposition of implementation tasks unless explicitly requested.

## Handoff

After producing a `Draft`, request human review when interaction is available.

Only an `Approved` spec should normally proceed to the `decompose-spec` skill.
