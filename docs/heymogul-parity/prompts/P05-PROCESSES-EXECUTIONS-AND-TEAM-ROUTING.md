# P05 — Processes, executions, release evidence, and Team routing

Work in the P00-established DSH implementation root after P01–P04. Implement only Processes, execution history, TEST release evaluation, and Team assignment routing. Preserve all earlier work and shared records.

## Read first

- Parity specification §§4–12
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p11-processes-library-routines.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p14-execution-history-detail.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p15-release-gate.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p36-assignment-triggers-agent-pools.md`
- `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/PROCESS-ENGINE-SPEC.md`
- `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/PROJECTS-AND-AGENT-DISPATCH-SPEC.md`
- Existing DSH Jobs/Agents, dispatcher, events, runs, alerts, GitHub/TEST controls, and `AGENTS.md`

## Goal

Expose the DSH control plane through the existing HeyMogul Processes and Agent Routing experiences. Do not add another process runner, project store, approval store, or navigation shell.

## Owner amendment — Agent Routing and the progressive-disclosure Job Packet (2026-12-14)

Everywhere this prompt says **Team** or **Team routing**, implement **Agent Routing** under **Settings → Agents** and contextual Project/Process/Run surfaces. There is no separate top-level Team destination. Preserve all P36 Rules & Subscriptions, Pools & Capacity, Assignment Queue, and Routing Decisions behavior. Apps remains discovery/install; Chat Spaces controls collaboration membership; Projects and Processes supply canonical work assignments. Preserve or redirect any existing routing deep link rather than breaking it.

### Job Packet generation and assignment

A job is an executable step within a canonical `process_run`, not a new top-level destination, work-item type, or parallel store. Each dispatched demo job must produce and retain an immutable, versioned Job Packet containing:

- Job ID, parent Process Run, exact ProcessSpec/version, AgentVersion, assignment/claim, and current fencing token
- Current step objective and associated canonical Project/card
- Authorized input references and specifically relevant predecessor outputs
- Permitted tools and data scope
- Acceptance criteria and required output/evidence
- Due/expiry, approval/escalation behavior, and return target

The assigned agent receives only the current Job Packet—not the entire Board, every process step, or all Space history. Additional linked context is retrieved on demand through permission-checked, audited references. Space membership alone grants no job or tool authority, and no valid current assignment means no execution.

A stale, expired, superseded, or reassigned packet cannot execute. Reassignment creates a new packet version/attempt and fencing token while preserving prior history. Results and evidence return to the same canonical run, card, artifacts, and handoff records.

Implement and test this contract with deterministic synthetic local fixtures only. This amendment does not authorize a real provider, scheduler, tool invocation, external message, or computer-control action, and it does not unfreeze Slice-7 card vocabulary.

## Physical demo contracts first

If no immutable physical ProcessSpec/version/published marker or AgentVersion record exists, implement the minimal single-tenant demo records required for truthful correlation before building their UI.

A process card or agent label alone is not a version. Every demo run must resolve and retain the exact process version and AgentVersion it used. Do not claim this establishes HeyMogul’s production physical schema.

The owner has approved these UI/navigation boundaries:

- Projects (`pm_project`) and Processes (`process`) share one `pm_work_items`-compatible backend but remain separate main-sidebar destinations.
- Processes has primary tabs **Templates | Active Runs | Routines**. Editor, Agentic Studio, Projects, and Related Agents remain contextual projections/actions rather than a competing top-level Routines destination.
- A Routine is a schedule-trigger record referencing `process_id`, not a `pm_work_items` card.
- A fired Routine spawns a runtime `process_run`, giving `process → process_run → task` execution correlation.
- `process_run` is not a work-item/card type. A spawned Task retains canonical work-item parentage and an `origin_process_run_id` or equivalent immutable run reference; never set `pm_work_items.parent_id` to a runtime run record.
- Slice-7 `process_run` and `subtask` card vocabulary remains frozen until Slices 1–3 and 6 ship end-to-end on Projects.

If implementation requires semantics beyond these approved boundaries, stop and return the missing decision rather than inventing them silently.

## Processes library

- Use primary tabs **Templates | Active Runs | Routines**.
- Templates shows process templates and published ProcessSpec versions. Active Runs shows canonical `process_run` history and detail. Routines shows schedule-trigger records linked to exact `process_id` and intended published version policy.
- Keep Visual Flow Editor, Agentic Studio, Projects, and Related Agents as contextual projections/actions over the same records.
- Cards show draft/published/archived, exact published version, project/template, trigger kind, declared schedule/timezone, last run, next declared run, and scheduler availability.
- Preserve the four P11 fixtures, including Weekly license expiry v4 and Runtime design review v2.
- A Routine does not appear on the unified Board as a card and does not have work-item transitions, dependencies, or evidence gates of its own. Its process, spawned run, and Tasks retain their respective contracts.
- Declared schedules are not Active without a real scheduler. Keep activation disabled with the specific T1 reason.
- All intake paths show one typed pre-model safety/redaction receipt and block when required provenance is absent.
- Projects and Related Agents open the same canonical records used elsewhere.

## Execution history and detail

- Preserve P14 filters and columns.
- Reuse `run-1042`, `run-1038`, `run-1035`, `run-1031`, and `run-1029` with their specified outcomes.
- History persists in the demo repository, not a browser-tab-local array.
- Detail binds run, project/work item, exact ProcessSpec version, AgentVersion, trigger/redaction provenance, correlation, attempts, policy source, evidence, and canonical updated time.
- Distinguish technical state from business outcome.
- Checks support passed/failed/not_run/not_configured/not_applicable/stale/unknown/skipped_by_policy with subject, criteria hash, checkedAt, executor, and evidence.
- Disabled, stub, missing, unconfigured, and unalerted checks never become green.
- Retry only the declared safe failed-before-effect fixture. `result_unknown` requires reconciliation, never blind replay.

## TEST release gate

- Preserve P15 candidate `runtime-slice-1+build.42`, disposable-preview target, and overall NOT ELIGIBLE fixture.
- Evaluate G1 contracts, G2 build, G3 independent exact-head review, approvals, artifact hashes, target authorization, E2E/walkthrough, budget/policy, and open conditions.
- Bind each verdict to exact artifact/candidate/criteria versions or hashes and full 40-character lowercase commit SHAs where commits are involved.
- Bot text and editable UI fields cannot flip a gate.
- Request TEST release review creates an R4 Needs You item only; it does not approve or deploy.
- Do not enable Deploy or render a Production action.

## Team assignment routing

- Tabs: Rules & Subscriptions, Pools & Capacity, Assignment Queue, Routing Decisions.
- Preserve `software-builders`, `builder-one@3` busy 1/1, `builder-two@2` eligible 1/2, and `builder-three@1` paused.
- Pool assignment for `task-14` selects Builder Two and returns the existing claim/`run-1042` for duplicate assignment.
- Direct assignment to busy Builder One queues as waiting_capacity without silent substitution.
- All-busy and no-eligible fixtures preserve work and never fabricate progress.
- Reassignment creates a new attempt/fencing token and preserves prior history.
- Late completion enters reconciliation and cannot satisfy a gate alone.

## Execution boundary

This prompt implements the demo contracts, projections, and deterministic local tests. Do not call real providers, schedulers, MCP servers, GitHub, Jenkins, OAuth, deployment targets, or external messaging. Actual provider execution and reviewer-memory proof remain separately authorized work.

## Required return

Report files changed, physical demo version records added or blockers, exact run/version correlation, routing and recovery cases exercised, exact tests/results, and remaining unknowns. Use `RESULT: P05 COMPLETE` only if no false-green release, duplicate claim, or unversioned run remains in the demonstrated path.
