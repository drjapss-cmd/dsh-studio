# P06 — Shared contract tests and visual verification

Work in the P00-established DSH implementation root after P01–P05. This is a verification and focused-fix prompt. Do not add new product scope, external integrations, real provider calls, deployments, schedules, credentials, or Production behavior.

## Read first

- `/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md`
- All P00–P05 result reports
- Existing DSH `AGENTS.md` and package test/build scripts

## Purpose

Prove the implemented demonstration rather than describing intended behavior. Separate source-derived findings, automated test results, observed UI behavior, third-party claims, and remaining unknowns.

## Owner amendment — Chat references, Agent Routing, and Job Packet proof (2026-12-14)

Apply these corrections throughout this prompt; they supersede conflicting earlier Team/navigation wording:

- The visual matrix includes the frozen Google-designed unified communications reference at `/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/references/heymogul_unified_communications_hub.html`, SHA-256 `04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774`.
- Verify Chat **Inbox | DMs | Spaces | Sessions**, blended human + AI Space rosters, Space Inspector, Agent Profile drawer, and truthful disabled/simulated computer controls at desktop and 390 px.
- The main rail contains Inbox, Chat, Projects, Processes, Apps, and More, with no separate Team destination. Agent discovery remains in Apps; global configuration and Agent Routing remain reachable through Settings → Agents and contextual work/run surfaces. No agent administration or P36 routing capability may be lost.
- Replace the shared-journey and shared-record references to Team with Agent Routing while preserving the same canonical IDs and stores.
- Verify the DSH host shell and controls were reused; the reference HTML was not installed as a competing standalone application shell.

Add focused deterministic tests proving that:

25. The same agent receives different Job Packets for different jobs, each bound to the exact job/run, process/version, AgentVersion, assignment, and fencing token.
26. A Job Packet excludes unrelated cards, conversations, and process steps; neither the full Board nor the full Process is implicitly disclosed.
27. Space membership alone grants no job or tool authority, and no valid current assignment means no execution.
28. On-demand context retrieval enforces the declared scope and leaves an auditable access record.
29. Stale, expired, superseded, or reassigned Job Packets fail closed; reassignment issues a new packet version/attempt and fencing token.
30. Job results, artifacts, and evidence return to the canonical run/card/handoff records without a chat-local or job-local duplicate store.
31. Every Project retains an exact `template_id`/`template_version`; its declared hierarchy, columns, views, fields, actions, and gates are applied without a template-specific backend.
32. Marketing, business-operations, and future content templates cannot silently inherit software-only Epics, code Runs, or release gates; template-specific Board columns map to canonical states and use the same write/validation paths.
33. Changing a template definition does not silently mutate an existing Project; any template/version migration is explicit and reviewed. Optional Dashboard/Settings tabs are template/scope-driven rather than imposed universally.
34. Project Artifacts, card Relations/Artifacts, Decisions, Runs & Handoffs, Chat, Drive, and Knowledge resolve the same canonical artifact ID/version without browser-local or duplicate document stores.
35. Document hashes/versions are recorded; changed versions explicitly supersede or invalidate prior references rather than silently rewriting history. Synthetic `proj-runtime` links are labelled demonstration provenance, not the real HeyMogul backlog.
36. Core and third-party apps share the same registration/pinning contract; pinning is not authorization, More/overflow preserves unpinned apps, and no app introduces a competing Project/card/run/approval/document store.
37. Apps → Installed lists every installed built-in/core and third-party app exactly once with stable identity, version, source, installed/active/disabled state, and applicable Open/Configure/Pin actions; it projects the existing host registry rather than maintaining a second plugin list.
38. Synthetic install and activation create no duplicate registration/contribution and grant no data, tool, or execution authority; host permissions and confirmations remain enforced.
39. Pin/unpin and More overflow change navigation preference only and never change installation, activation, or authorization state.
40. Cross-app integration resolves the same canonical Project/card/run/approval/artifact IDs without copied app-local records.
41. Disable preserves shared canonical data and makes unavailable/dependent actions explained or fail-closed; reactivation restores the same app identity without duplicated routes, panels, or actions.
42. Built-in/core apps are labelled and cannot be silently removed; third-party lifecycle operations preserve existing host permission boundaries and produce no real external effects.

Apply the P03A destination matrix and document-traceability requirements to the canonical and visual matrices. More → Drive remains proposed rather than locked navigation placement; artifact identity and linking are mandatory regardless of final placement.

### App installation and lifecycle matrix

Use only synthetic local fixtures and the existing host app/plugin registry. Record PASS, FAIL, or NOT TESTED with evidence for every row at desktop and 390 px where visual behavior applies.

| Stage | Required proof |
|---|---|
| Discover | Apps/Marketplace shows stable app identity, version, source, and installation state without implying installed apps are available for reinstall |
| Install | A permitted synthetic install creates one host registration and makes the app appear in Apps → Installed; denial produces no partial registration |
| Installed | Chat, Inbox, Projects, Processes, Drive, Knowledge, and installed third-party plugins appear exactly once with truthful built-in/third-party and active/disabled status |
| Activate | Activation enables declared contributions only; it grants no permissions, dispatch, provider calls, schedules, or external effects |
| Pin / unpin | Rail and More update without changing installation, activation, permissions, or canonical data |
| Integrate | Chat, Projects, Processes, Drive, Knowledge, and plugins open shared canonical records by ID rather than copies |
| Disable | Contributed functionality becomes unavailable or explicitly disabled, dependencies fail safely, and all shared canonical data remains intact |
| Reactivate | The same installed identity and contributions return without duplicates, duplicated stores, or new authority |

### UI → host API/control-plane → persistence proof

43. Architecture/import checks prove that screens, built-in/core apps, and third-party plugin UI do not import or invoke database clients, SQL/query builders, ORM models, database credentials, or direct storage-bucket APIs; canonical reads/writes use host application APIs or typed control-plane interfaces with stable DTOs and IDs.
44. Negative direct-route/API tests prove that authentication context, workspace/location scope, authorization, validation, lifecycle, idempotency, and audit/evidence rules are enforced independently of UI-disabled controls, with truthful UI failure handling.
45. An existing host test double or synthetic persistence adapter demonstrates that UI contracts do not depend on physical tables/columns or a particular persistence implementation; no browser-local or second canonical store is introduced. HTTP/microservices are not required.

Apps → Installed and all lifecycle operations must cross the same host-registry service boundary. Record the inspected API/interface definitions and the exact architecture, negative-enforcement, and adapter evidence.

## 1. Canonical contract tests

Run or add focused deterministic tests for:

1. Every allowed and forbidden parent combination
2. Self-parent, parent-cycle, and excess-depth rejection
3. Dependency cycle, unknown blocker, cancelled blocker, and blocker replacement
4. All five typed links and invalid/self/duplicate links
5. Create/update/split/import invoking identical validators
6. Fast execution unable to bypass required security/PHI review
7. Full-payload intake screening and fail-closed generated-child behavior
8. Short, uppercase, malformed, and stale SHAs rejected
9. Changed paths outside the authorized write set rejected
10. Head movement invalidating prior review and TEST evidence
11. Same-family review rejected and provider-memory-unverified real review failing closed
12. Automatic System acceptance rejected
13. Human movement override unable to bypass evidence/release gates
14. Hard deletion unavailable and cancellation preserving evidence
15. Duplicate/concurrent assignment returning one existing claim/run
16. Direct busy assignment queuing while pool assignment selects an eligible Builder
17. Reassignment fencing the previous writer
18. `result_unknown` preventing blind retry
19. Disabled/stub/missing/unconfigured/unalerted checks never becoming green
20. Needs You decision remaining separate from execution and stale requests invalidating approval
21. Projects and Processes using the same unified backend while remaining separate sidebar projections
22. Routine referencing a `process_id`, never existing as a work-item card or top-level sidebar destination
23. Fired Routine spawning one correlated `process_run`, with spawned Tasks retaining canonical work-item parentage and an immutable origin-run reference
24. `process_run` and `subtask` remaining unavailable as Root Type or card-type options while Slice 7 is frozen

Use only synthetic local fixtures. No external calls.

## 2. Shared-record journey test

Exercise and record evidence for:

```text
Chat pinned proj-runtime
→ Project Board
→ epic-slice-1 / story-typed-handoffs / task-14
→ software-builders assignment
→ Builder Two selected; direct Builder One waits
→ duplicate event returns existing run-1042
→ artifacts and exact commit evidence
→ independent exact-head review
→ Needs You decision
→ separate TEST release evaluation
```

Confirm Chat, Inbox, Projects, Processes, Settings → Agents/Agent Routing, artifacts, and decisions use the same IDs and store. Confirm no ordinary chat message or Board Done transition completes a review or release gate.

## 3. Visual preservation matrix

At desktop and 390 px, inspect every changed route:

- Inbox and decision detail
- Chat and group run
- Processes, execution detail, release gate
- Projects and software Board/card detail
- Agent Routing under Settings → Agents and contextual work/run surfaces
- Apps | Installed | Marketplace, including the complete installed core/third-party inventory, lifecycle states, and host-registry projection
- Apps, More, Projects, Drive, Sites, and Knowledge navigation, including app pin/unpin and overflow

For each, record:

- PASS observed
- FAIL with exact defect
- NOT TESTED with reason

Verify:

- Current HeyMogul look and shell remain the design authority
- Inbox, Chat, Projects, Processes, Apps, and More remain present; there is no separate Team destination
- Projects and Processes are separate main-sidebar destinations over the same backend
- Processes shows primary tabs `Templates | Active Runs | Routines`; Routines has no separate top-level destination
- Sites, Knowledge and pin-to-rail remain available
- Exactly one unified DSH Board provides Kanban | Table and a Root Type filter; no separate Project/Process board backends exist
- Routine records do not appear as cards; `process_run` and `subtask` do not appear as card/Root Type options
- No separate DSH/agent login exists
- Synthetic-data badge and Preview states remain truthful
- Keyboard/focus/accessibility/touch behavior works
- Every control has a result or explicit disabled reason
- No second administration shell was introduced

## 4. Existing regression suite

Inspect package scripts and run the appropriate existing local test suite and build without changing dependencies unless the owner separately authorizes it. Do not convert unrelated pre-existing failures into silent passes. Record exact commands, pass/fail counts, and failing test names.

Do not claim “25/25,” “full suite passed,” or equivalent unless the command output supports the exact statement.

## 5. Focused fixes

Fix only defects directly violating P00–P05 or the parity specification. Re-run the affected tests and visual checks after each fix. Do not expand into CMS, roadmap rollups, Production tenancy/RLS, real PHI, real integrations, or new features.

## Required final evidence packet

Return:

- Implementation root, branch, HEAD, and working-tree status
- Files changed in P06
- Exact test/build commands and results
- Canonical contract matrix
- UI → host API/control-plane → persistence architecture/import checks, inspected interface definitions, negative direct-API enforcement results, and synthetic-adapter evidence for tests 43–45
- Shared-record journey evidence
- Desktop and 390 px visual matrix
- Remaining defects and explicit unknowns
- Third-party claims still unverified
- Statement confirming whether any real external effect occurred

Use `RESULT: DEMO VERIFIED` only for the paths actually tested. Otherwise use `RESULT: NOT VERIFIED — <remaining blockers>`; do not present static implementation as successful execution.
