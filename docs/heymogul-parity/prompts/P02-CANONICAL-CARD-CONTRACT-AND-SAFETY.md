# P02 — Canonical card contract and non-bypassable safety

Work in the P00-established DSH implementation root after P01. This prompt changes the domain/control plane and its focused tests. Do not redesign the shell or implement Chat, Inbox, Processes, external integrations, or deployment screens.

## Read first

1. Parity specification, especially §§7–10 and §12:
   `/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md`
2. Canonical HeyMogul extracts:
   `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/card-schema-extract-20261212/`
3. Existing DSH `AGENTS.md`
4. Existing `src/host/v8-card.js`, `card-graph.js`, `v8-contract.js`, `v8-events.js`, `v8-gateway.js`, `regulated.js`, `auto-accept.js`, create/update/import paths, and their tests

## Goal

Create one storage-independent canonical card/evidence contract. Fast/Slow remains local execution metadata. SQLite remains acceptable for this single-tenant demonstration.

Do not create a second card model for Fast Lane, Chat, Projects, or Processes.

## Implement canonical modules

Extract or adapt these logical boundaries without unnecessary repository restructuring:

- `card-contract`
- `card-graph`
- `workflow-engine`
- `evidence-gates`
- `execution-policy`

Pure functions must not depend on SQLite, HTTP, provider sessions, the clock, or random IDs; inject those concerns at the application boundary.

### Card hierarchy

Enforce the parity specification §8.1 parent matrix exactly on create, update, split, and import. Reject unknown parents, self-parenting, cycles, disallowed types, and excess depth.

Do not introduce `requirement`, `subtask`, or `process_run` as new canonical physical item types. Keep `request` as distinct intake. Legacy values may exist only behind an explicit compatibility/migration mapping.

Projects (`pm_project`) and Processes (`process`) share the unified work-item backend but remain separate sidebar projections. A Routine is a schedule-trigger record referencing `process_id`, not a work item. A `process_run` is a runtime execution record spawned by a process or Routine, not a Slice-7 card. Tasks created for that run retain canonical work-item parentage and an `origin_process_run_id`/equivalent run correlation; do not parent a `pm_work_items` row to a runtime `process_run` record. Keep Slice-7 `process_run` and `subtask` card vocabulary frozen until Slices 1–3 and 6 ship end-to-end on Projects.

### Dependencies and typed links

- Use blocked card → blocker direction consistently.
- Reject self-edges, cycles, unknown blockers, and ancestor deadlocks.
- Treat missing and cancelled blockers as open until the edge is removed or replaced.
- Use the same fail-closed blocker calculation in claim and scheduler paths.
- Implement `relates_to`, `discovered_from`, `follow_on_of`, `duplicates`, and `supersedes` as typed nonblocking links.
- Wire validation and persistence through create, update, split, and import.
- Reject or explicitly report unresolved imports; never silently discard dependency references.

### Evidence and write authority

- Require `^[0-9a-f]{40}$` for every accepted head commit SHA and relevant verdict/deployment/merge binding.
- Invalidate earlier review and TEST evidence when the head moves.
- Compare actual changed paths with the authorized write set before accepting `build.submitted`.
- Preserve deterministic host-owned event writes, authenticated/server-derived actor identity, leases, and idempotency.
- Keep cross-family builder/reviewer separation.

### Safety

- Explicit Fast cannot suppress required regulated/PHI/security/auth/database-migration/harness/high-risk handling.
- Screen the complete untrusted intake/brief payload where required and define fail-closed handling for generated children.
- Disable automatic System acceptance for this demonstration. Human release remains explicit and separate from execution.
- Remove the ability of an ordinary human movement override to bypass canonical evidence/release gates.
- Disable ordinary hard deletion. Use cancellation and preserve evidence, history, run IDs, and rationale.
- Preserve first-failure fallback/revise, second-failure Delivery Manager, and cap → blocked/human behavior.
- If provider-level reviewer memory cannot be proven disabled, mark the execution path unverified and fail closed for real review execution; do not treat prompt text as proof.

## Focused tests

Add deterministic tests for:

1. Every allowed and forbidden parent combination
2. Self-parent, parent-cycle, and excess-depth rejection
3. Dependency cycle, unknown blocker, cancelled blocker, and blocker replacement
4. All five typed links plus self/duplicate/invalid links
5. Create/update/split/import all invoking the same validators
6. Fast unable to bypass required security/PHI review
7. Full-payload intake screening and generated-child refusal behavior
8. Short, uppercase, malformed, and stale SHAs rejected
9. Changed paths outside the write set rejected
10. Head movement invalidating prior evidence
11. Same-family review rejected and unverified provider memory failing closed
12. Automatic System acceptance rejected
13. Hard deletion unavailable and cancellation preserving evidence
14. Duplicate/concurrent events not creating duplicate claims or effects

Run only local tests; no provider, integration, webhook, migration, deployment, or external-service calls.

## Required return

Provide:

- Files changed and module boundaries created
- Every write path now calling graph/evidence validators
- Safety behavior changed
- Exact test command and results, including failures
- Remaining source-derived versus runtime-unknown behavior
- `RESULT: P02 COMPLETE` only if all focused tests pass; otherwise leave implementation visibly incomplete and report blockers
