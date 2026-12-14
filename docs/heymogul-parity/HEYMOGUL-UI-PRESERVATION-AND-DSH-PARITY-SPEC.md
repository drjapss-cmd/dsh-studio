# HeyMogul UI Preservation and DSH Parity Specification

Date: 2026-12-13
Status: Owner-requested implementation specification; no implementation performed by this document
Target: A single-tenant DeepSeek Harness Studio demonstration that looks and behaves like Andrew’s current HeyMogul prototype while preserving one canonical card, run, and evidence contract

## 1. Decision

The current HeyMogul/Gemini prototype is the **visual, navigation, and product-surface authority**. DeepSeek Harness Studio (DSH) is a **control-plane and execution-mechanism reference**.

The implementation must bring DSH up to the HeyMogul experience. It must not redesign HeyMogul around DSH styling, DSH administration navigation, or DSH terminology.

Owner UI/navigation boundary for this demonstration:

- Keep one unified `pm_work_items`-compatible backend while presenting **Projects** (`pm_project`) and **Processes** (`process`) as separate main-sidebar destinations.
- Place **Routines** inside Processes as `Templates | Active Runs | Routines`, never as a separate top-level sidebar item.
- A Routine is a schedule-trigger record referencing a `process_id`; it is not a `pm_work_items` card. When fired it spawns a runtime `process_run`, producing the execution hierarchy `process → process_run → task`.
- `process_run` is an execution record, not a work-item/card type. Slice 7 (`process_run`, `subtask`) remains frozen as work-item vocabulary until Slices 1–3 and 6 ship end-to-end on Projects.
- Keep one unified DSH Board with **Kanban | Table** and a **Root Type** filter. Projects and Processes are different filtered views over shared records, not separate board backends.

The demonstration keeps:

- The existing HeyMogul shell and visual language
- Inbox, Chat, Projects, Process/Processes, Team, Apps, and More
- Sites and Knowledge inside More, including pin-to-rail behavior; Projects and Processes remain distinct primary destinations even when their pin/placement is customized
- Existing account/workspace/location navigation and the normal HeyMogul login model
- Existing responsive behavior, Preview state controls, and synthetic-data badge
- Canonical Projects, Processes, Team, Chat, Inbox, runs, artifacts, and evidence as projections of shared records

The demonstration changes only what is required to add the canonical card contract, execution behavior, evidence gates, and DSH-backed local demonstration capabilities.

## 2. Authority and conflict resolution

Use these authorities in order for their respective domains:

1. **Visual shell, navigation, routes, responsive behavior, and existing product surfaces:** the current HeyMogul prototype and its Gemini prompt pack.
2. **Card, hierarchy, state, collaboration, execution, evidence, and governance semantics:** the canonical HeyMogul Slice 1–3 and 6 extracts and owner-approved amendments.
3. **DSH mechanisms:** deterministic event writes, Job-scoped execution, model-family review, retry handling, progressive context loading, alerts, and local-runner integration.
4. **The v8 workbook:** a requirements and field-inventory input only. It is not authority where it conflicts with HeyMogul or verified behavior.

Visual parity does not preserve outdated contract mistakes. In particular:

- `requirement` is not introduced as a HeyMogul physical item type.
- `request` remains a distinct intake concept.
- `subtask` and `process_run` are not new physical item types in this demonstration.
- P35’s legacy `Task/Subtask` presentation is reconciled to canonical Epic → Story → Task behavior without changing the screen’s overall layout or purpose.
- The workbook’s four broad stages do not replace HeyMogul `state_key`, stage runs, or the specified lifecycle.
- DSH Fast Lane is a local execution profile, not a HeyMogul workflow-pack amendment.

## 3. Source references

### HeyMogul UX authority

- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/README.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/GEMINI-PROMPTS.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/SCREEN-CHANGE-LOG.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/LIVE-SCREEN-INVENTORY.md`

Primary surface prompts: P03–P06, P11–P15, P33–P37.

### Canonical HeyMogul contract

- `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/card-schema-extract-20261212/`
- `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/PROJECTS-AND-AGENT-DISPATCH-SPEC.md`
- `/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/PROCESS-ENGINE-SPEC.md`

### DSH evidence

- Read-only audit copy: `/Users/mogulos/mogul-os/.kimi-work/deepseek-board-review-20261213/dsh-studio/`
- Workbook extraction: `/Users/mogulos/mogul-os/.kimi-work/deepseek-board-review-20261213/workbook-summary.json`
- Original candidate tree: `/Users/mogulos/dev/dsh-studio`

The audit copy is evidence, not the implementation target. P00 must establish the authoritative implementation worktree and running-bundle provenance before any later prompt is applied.

## 4. Non-negotiable preservation contract

### 4.1 Shell and navigation

KEEP the existing HeyMogul application shell, including:

- Left navigation rail and its current visual hierarchy
- Inbox and its fixture-driven badge
- Chat and its fixture-driven badge
- Projects and Process/Processes as separate main-sidebar destinations over one unified work-item backend
- Team
- Apps
- More and its overflow/pin-to-rail interaction
- Sites and Knowledge in More unless already pinned; Projects and Processes retain their distinct primary destinations
- Current account/workspace/location scope presentation
- Current route patterns and deep links
- Existing spacing, typography, color, icon, card, drawer, dialog, badge, and responsive conventions

DO NOT:

- Substitute the DSH Settings or administration navigation for the HeyMogul shell
- Add a separate agent login or imply that workspace users authenticate through DSH
- Remove or rename Inbox, Chat, Projects, Processes, Team, Apps, Sites, or Knowledge
- Add Routines as a separate top-level sidebar item
- Create a second application shell, second backlog, second project/process board backend, second run store, or second approval store
- Replace the unified Kanban/Table Board with separate Projects and Processes board implementations
- Move primary workflows into DSH-specific administrative panels

### 4.2 Prototype truthfulness

Where a capability is simulated, preserve a compact, visible:

> Prototype — synthetic data — no real external effects

Keep the development-only Preview state selector where specified. It may change local fixture state only.

Do not describe an unexecuted capability as live, connected, healthy, approved, executed, deployed, or released. Loading, empty, error, denied, stale, and unknown must remain distinct.

## 5. Canonical routes and preserved surfaces

| Surface | Canonical route or placement | Required preservation |
|---|---|---|
| Inbox | `/w/:workspaceId/l/:locationId/inbox` | Needs You, Activity, Tasks, All; filters; typed decisions; no consequential list-level approval |
| Decision detail | `/w/:workspaceId/l/:locationId/inbox?item=:actionItemId` | Hash-bound review; decision separate from execution; stale/unknown handling |
| Chat | `/w/:workspaceId/l/:locationId/chat` | Sessions/Roster, Pinned projects, thread, Inspector, composer, explicit agent invocation |
| Group handoff run | `/w/:workspaceId/l/:locationId/chat/group/:threadId?run=:runId` | Overview, Handoffs, Artifacts, Gates; typed targets and return targets |
| Processes | `/w/:workspaceId/l/:locationId/processes` | Primary tabs `Templates | Active Runs | Routines`; contextual editor, Agentic Studio, Projects, Related Agents |
| Execution detail | `/w/:workspaceId/l/:locationId/processes?view=executions&run=:runId` | Canonical history, attempts, checks, evidence, recovery, technical versus business outcome |
| Release gate | `/w/:workspaceId/l/:locationId/processes?view=release&run=:runId` | Deterministic TEST admission; false-green prevention; no Production control |
| Projects | `/w/:workspaceId/l/:locationId/projects` | Workspace/app projections, filters, canonical project identity and templates |
| Software Project | `/w/:workspaceId/l/:locationId/projects/:projectId?view=board&workItem=:workItemId` | P03A is the approved 2026-12-14 placement authority: the current software template retains Overview, Board, Work items, Runs & Handoffs, Artifacts, Decisions; Dashboard/Settings and other Studio capabilities map by actual scope and template, never by a universal six/eight-tab rule. Preserve working original destinations and interim access until every mapping verifies |
| Assignment routing | `/w/:workspaceId/l/:locationId/team/routing?project=:projectId&workItem=:workItemId` | Rules, pools, capacity, claims, recovery, direct versus pool behavior |

Projects and Processes are separate main-sidebar destinations over the same backend. Chat, Apps, and Processes may show filtered projections of Projects. They must open the same project ID and must not create local copies. Routines exist only inside Processes and are schedule-trigger records, not cards.

## 6. DSH-to-HeyMogul capability mapping

| DSH capability | HeyMogul presentation | Shared record or contract |
|---|---|---|
| Card creation and brief | Projects → New work item and card detail | Canonical work item and brief |
| Parent hierarchy and dependencies | Projects → Work items, Board, Relations | Canonical parent and edge records |
| Five typed nonblocking links | Card detail → Relations | Canonical typed links |
| Job and model assignment | Team, card assignment, routing drawer | AgentVersion, Job, pool, and claim records |
| Fast/Slow execution | Assignment/run detail → Execution profile | Runner metadata only; never a safety waiver |
| Claim and active run | Project card, Runs & Handoffs, Team routing | One active fenced claim per ordinary Task |
| Retry and Delivery Manager escalation | Run detail → Attempts and Recovery | Run attempts, policy provenance, Needs You |
| Cross-family review | Card/run detail → Independent Review | Exact-head verdict and reviewer identity |
| Security/HIPAA review | Run detail → required gate | Non-bypassable security verdict where applicable |
| CI, TEST, and E2E evidence | Run detail and Release Gate | Typed evidence bound to exact candidate |
| Human release | Inbox → Needs You decision detail | Authenticated human decision separate from execution |
| Comments and mentions | Chat and card Discussion | Shared comments/revisions/mentions, not duplicate prose state |
| Human Alerts | Inbox Activity or Needs You by kind | Typed alert/decision records |
| Jobs, Skills, tools, Control Plane | Existing Team/settings via progressive disclosure | Versioned configuration and effective permissions |
| Domain/surface routing | Project/card settings and routing | Stable domain/surface key plus renamable label |

## 7. Shared synthetic continuity

Reuse the existing HeyMogul fixture identities so all screens tell one story:

- `proj-runtime` — HeyMogul Agent Runtime, `software_delivery`
- `epic-slice-1`
- `story-typed-handoffs`
- `task-14` — Implement return-handoff contract
- `task-15` — Remediate review finding
- `run-1042` — Runtime design review / Runtime Slice 1 correlation as defined by the existing prompts
- `chief@5` — Chief of Staff AgentVersion
- `cred-agent@3` — Credentialing AgentVersion
- `software-builders` pool
- `builder-one@3` — 1/1 busy
- `builder-two@2` — 1/2 eligible
- `builder-three@1` — paused
- Request version 7 and its stale/hash behavior
- `redactor@2` and the pre-model safety receipt where process intake is shown

Required cross-surface journey:

```text
Chat pinned project or planning thread
→ proj-runtime
→ epic-slice-1 / story-typed-handoffs / task-14
→ software-builders assignment
→ Builder Two selected while direct Builder One waits
→ existing claim/run-1042 returned for duplicate assignment
→ expected artifacts and exact commit evidence
→ independent exact-head review
→ Needs You decision
→ separate TEST release evaluation
```

A chat message, unaddressed completion statement, file upload, or Board Done transition cannot independently satisfy a handoff, review, Needs You decision, or release gate.

Stored commit SHAs must be full 40-character lowercase hexadecimal strings. The UI may abbreviate them visually only when the full value remains copyable and evidence bindings use the full value.

## 8. Canonical card and relationship contract

### 8.1 Item types and allowed parents

| Item | Allowed parents |
|---|---|
| `process`, `campaign` | Root types |
| `idea` | `pm_project`, `process`, `campaign` |
| `epic` | `pm_project`, `campaign` |
| `feature` | `pm_project`, `epic`, `campaign` |
| `story` | `pm_project`, `epic`, `feature`, `process`, `campaign`, `request` |
| `bug`, `spike` | `pm_project`, `epic`, `feature`, `campaign` |
| `task` | `feature`, `story`, `process`, `campaign`, `request` |

Reject unknown parents, self-parenting, cycles, disallowed types, and excess depth on every create, update, split, and import path.

### 8.2 Dependencies and links

- `dependsOn` means this card is blocked by the referenced blocker.
- Reject self-dependencies, cycles, unknown blockers, and ancestor deadlocks.
- A missing or cancelled blocker remains open until the edge is removed or replaced.
- Claim and scheduling paths must use the same fail-closed blocker calculation.
- Support exactly the five typed nonblocking link kinds: `relates_to`, `discovered_from`, `follow_on_of`, `duplicates`, `supersedes`.
- Do not treat workbook `related_links` strings as a substitute for typed card relationships.

### 8.3 Fields and progressive disclosure

All required fields may exist in storage/API without overwhelming the create form.

Use progressive disclosure:

- **Summary:** title, type, project, parent, priority, owner, release
- **Brief:** goal, acceptance criteria, Always/Ask/Never boundaries, deliverables
- **Relations:** dependencies, dependency classification, typed links, initiative/epic/wave references
- **Context:** domain/surface, Context Index Ref, context tags, expected context budget
- **Execution:** current Job, AgentVersion/pool, execution profile, estimate, claim/run state
- **Evidence:** changed paths, exact head SHA, artifacts, review/security verdicts, CI/TEST receipts
- **Advanced:** control-plane-owned IDs, timestamps, revision count, retry history, failure reasons

Control-plane-owned fields are read-only in ordinary editing. Review Owner and Related Links require real UI/import behavior if included in the demonstration.

## 9. Lifecycle and state semantics

### 9.1 Unified Board

Keep one DSH Board implementation with **Kanban | Table** and a **Root Type** filter. Projects (`pm_project`) and Processes (`process`) open different filtered projections of this Board and the same card detail/write paths; they do not have separate board backends.

For the HeyMogul P35 software-delivery Project fixture, the Kanban projection is:

- Backlog
- Ready
- In progress
- In review
- Blocked
- Done

These are product projections, not permission to invent a second lifecycle. Map them explicitly to canonical `state_key` and transition rules. Do not create a separate Process board lifecycle.

Board Done means the card’s defined completion conditions are met. It does not mean approved for release, deployed, or merged. Slice-7 `process_run` and `subtask` remain unavailable as Root Type or card-type options.

### 9.2 Routines, runs, and processes

A Routine is a schedule-trigger record referencing a `process_id`, not a `pm_work_items` card and not a top-level sidebar destination. When fired it spawns a runtime `process_run`, producing `process → process_run → task` execution correlation.

A `process_run` is not a work-item/card row. A spawned Task retains canonical work-item parentage and stores an immutable `origin_process_run_id` or equivalent run reference. Do not set a work item’s `parent_id` to a runtime run record.

Run state remains separate from card state and technical state remains separate from business outcome.

Support the existing HeyMogul states relevant to each surface, including:

- queued, claimed, running, waiting_capacity, waiting_approval, waiting_retry
- succeeded, failed, cancelled, result_unknown, recovery_required
- not_run, not_configured, not_applicable, stale, unknown, skipped_by_policy
- duplicate_suppressed, trigger_disabled, no_eligible_agent

Do not use workbook example cells containing agent IDs as Run State values.

### 9.3 Inbox and approval

Approval and execution are separate events. A stale version/hash invalidates review. Double submission returns the existing decision without another effect. `result_unknown` requires reconciliation and cannot be blindly retried.

## 10. Non-bypassable safety and evidence rules

1. Explicit Fast execution cannot suppress required PHI/security/auth/database-migration/harness/high-risk review.
2. Full untrusted intake and brief content is screened where required; generated child content has defined fail-closed handling.
3. Optional Presidio is only a local screening adapter, not the complete PHI authorization/redaction contract.
4. Human release is unconditional for this demonstration; automatic System acceptance is disabled.
5. Human movement override cannot bypass the canonical evidence and release gates.
6. Head, review, security, CI, TEST, and merge evidence use exact 40-character lowercase commit SHAs.
7. Head movement invalidates prior review and TEST evidence.
8. Actual changed paths are checked against the authorized write set before build submission is accepted.
9. Reviewer and builder must be different agents and model families.
10. Reviewer provider memory must be demonstrably disabled; prompt text alone is insufficient proof.
11. First failure invokes fallback/revise, second invokes Delivery Manager, and the cap stops automatic attempts for human handling.
12. Merge and Production remain human-controlled. No Production deployment is included in this demonstration.
13. Cards are cancelled, never hard-deleted; evidence and decision rationale are preserved.
14. An uncertain external outcome is never blindly retried.

## 11. Surface-specific requirements

### 11.1 Projects and card detail

- Preserve P34/P35 navigation, tabs, project identity, and planning/run/artifact/decision links.
- New/edit forms use the canonical type and parent rules.
- Board moves validate dependencies and required evidence and explain rejected moves.
- Card detail shows assignment, active claim/run, expected artifacts, handoffs, independent review, Needs You, and relations.
- DSH’s extra workbook fields appear through progressive disclosure rather than a new DSH-style administration screen.
- Domain uses a stable key and renamable label, not free-text identity.

### 11.2 Chat and group handoffs

- Preserve P05 Sessions/Roster, Pinned projects, thread, Inspector, and composer.
- Roster membership never grants agent access or tool permission.
- Proposal review opens Needs You; consequential approval is not completed inside chat.
- Group run panel preserves P06 Overview, Handoffs, Artifacts, Gates.
- Every handoff has a target, return target, expected artifact/schema, correlation, attempt, and terminal state.
- Ordinary messages and uploads do not complete canonical handoffs.

### 11.3 Inbox

- Preserve P03 Needs You, Activity, Tasks, All and filters.
- Activity and standalone Tasks never increment the decision count.
- R3/R4 items open detail review; no list-level consequential approval.
- P04 detail separates Requested → Decision → Execution and handles stale, expired, rejected, and unknown outcomes.

### 11.4 Processes and executions

- Processes uses primary tabs `Templates | Active Runs | Routines`; editor, Agentic Studio, Projects, and Related Agents remain contextual projections/actions.
- Templates exposes process templates and published ProcessSpec versions; Active Runs exposes canonical `process_run` history/detail; Routines exposes schedule-trigger records linked to `process_id`.
- Routines are not cards and do not appear on the unified Board or in the main sidebar.
- A declared schedule is not Active unless a real scheduler exists.
- All intake channels show pre-model redaction provenance and block when required safety is absent.
- P14 run history is durable within the demo repository, not scoped to a browser tab.
- Every run retains its exact process version, AgentVersion, and origin correlation; spawned Tasks retain canonical work-item parentage and an immutable origin-run reference.
- Disabled, stub, missing, unconfigured, or unalerted checks never become green.
- P15 TEST release eligibility is deterministic; no Deploy or Production control is enabled in this phase.

### 11.5 Team and assignment routing

- Preserve P36 Rules & Subscriptions, Pools & Capacity, Assignment Queue, Routing Decisions.
- Direct busy assignment queues without silent substitution.
- Pool assignment may choose another eligible Builder.
- Duplicate assignment returns the existing claim/run.
- Reassignment fences the old writer and preserves history.

## 12. Shared implementation boundaries

Reuse DSH logic through canonical modules rather than copying its application wholesale:

```text
card-contract
card-graph
workflow-engine
evidence-gates
execution-policy
context-disclosure
collaboration
```

New host-specific services provide:

```text
tenant-scope
application-commands
persistence adapter
worker runtime
integration adapters
UI projections
```

For this single-tenant demo, SQLite is acceptable. Use one server-side demo scope configuration for synthetic account/workspace/location fixtures. Hardcoded demo IDs are fixtures, not authorization. The production HeyMogul implementation must derive and enforce scope independently.

Pure card, graph, transition, and evidence functions should remain storage-independent so the same contract tests can later run against HeyMogul’s Supabase adapter.

## 13. Responsive, accessibility, and state verification

Every new or changed surface must:

- Fit the existing HeyMogul shell at desktop and 390 px phone width
- Preserve visible focus, logical keyboard order, accessible names, non-color status labels, contrast, reduced motion, and 44 px-class touch targets
- Convert wide tables to cards or an equivalent accessible presentation
- Keep primary blockers and consequences before actions
- Provide relevant loading, populated, empty, safe error, denied, stale, and recovery states
- Ensure every control navigates, opens an explained surface, changes declared local state, downloads safe fixture data, or is disabled with a specific reason

## 14. Acceptance matrix

| Area | Pass condition |
|---|---|
| Shell | Current HeyMogul navigation and visual language remain; no DSH shell replacement |
| Navigation | Inbox, Chat, Projects, Processes, Team, Apps, More, Sites, Knowledge remain reachable; Projects and Processes are distinct main-sidebar destinations |
| Authentication | No separate DSH/agent login is introduced |
| Unified Board | One Kanban/Table Board with Root Type filter serves Projects and Processes over one backend; no duplicate board implementations |
| Processes | Primary tabs are `Templates | Active Runs | Routines`; Routines has no separate top-level destination |
| Routines and runs | Routine references `process_id`, is not a card, and spawns a correlated runtime `process_run`; Tasks retain canonical work-item parentage and origin-run reference |
| Slice 7 freeze | `process_run` and `subtask` do not appear as work-item or Root Type options |
| Projects | Chat, Apps, Processes, and Board open the same `proj-runtime` record |
| Hierarchy | Canonical parent rules enforced on every write path |
| Dependencies | Missing/cancelled blockers fail closed; cycles and dangling imports are rejected |
| Links | Five typed nonblocking links work through API and UI |
| Card detail | Required brief, relations, execution, and evidence fields are usable through progressive disclosure |
| Chat | Proposal approval cannot bypass Needs You; handoffs require typed targets and artifacts |
| Inbox | Decision counts, review detail, and execution outcomes match canonical records |
| Runs | Duplicate claims are suppressed; retries and uncertain outcomes follow policy |
| Review | Cross-family, memory-off, exact-head review is enforced and tested |
| Safety | Fast execution cannot bypass required security/PHI review |
| Evidence | Actual changed paths and exact SHAs are enforced; head movement invalidates evidence |
| Release | Done is not release; no false-green TEST gate or Production action |
| Cancellation | No hard-delete path; cancellation preserves evidence |
| Responsive | Desktop and 390 px checks pass for every changed surface |
| Truthfulness | Fixture, source-derived, tested, and unknown states are not misrepresented |

## 15. Explicit non-goals and unknowns

This phase does not establish:

- Production multi-tenancy or RLS
- Production credentials or integrations
- Real schedules or external messages
- Production merge/deployment
- Real PHI processing
- Provider-level memory behavior without a dedicated proof
- A real ProcessSpec/AgentVersion physical store merely by adding labels to the UI
- A successful agent execution merely by implementing dispatch code

The original DSH tree, running source, and built bundle must be reconciled in P00. Test counts and execution claims require reproducible evidence. No claim in the workbook or prior completion notes is accepted as runtime proof without that evidence.

## 16. Owner amendment — unified Chat, Spaces, Agent Profile, and Job Packets (2026-12-14)

This section supersedes earlier references to a required top-level **Team** destination, including §§1, 4.1, 5, 6, 11.5, and 14. It does not remove agent administration, assignment routing, pools, capacity, claims, or recovery behavior.

### 16.1 Navigation and collaboration

- Main rail: **Inbox, Chat, Projects, Processes, Apps, More**. Sites and Knowledge remain in More or pinned as already allowed.
- Chat exposes **Inbox | DMs | Spaces | Sessions**. A Space is a blended human + AI collaboration container typed as `department`, `project`, `operations`, or `group`; it is not automatically an authoritative org-chart team.
- Space Inspector contains human/agent membership, linked canonical Projects/Processes, associated Tasks/approvals, files, settings, and permissions.
- Agent Profile provides truthful local demo surfaces for Overview, Identity, instructions/personality, Skills, Memory, Library, Routines, Access, Model, Permissions, History, and Usage. Screen/Browser/Routines/Data controls remain simulated or explicitly disabled; no real provider or computer-control execution is authorized.
- Apps handles discovery/install; **Settings → Agents** holds global roles, capabilities, tools, permissions, availability, and Agent Routing. Projects/Processes/Runs expose contextual assignment. Space membership supplies collaboration context only.
- Assignment routing moves from the old Team presentation to Settings → Agents and contextual routing surfaces; preserve or redirect existing deep links.

### 16.2 Progressive-disclosure Job Packet

An agent profile defines reusable capabilities; a current assigned Job Packet defines the immediate job. A job is an executable step within a canonical `process_run`, not a new card type, top-level destination, or parallel store.

Every dispatched demo job produces and retains an immutable, versioned Job Packet binding the job/run, exact ProcessSpec/version, AgentVersion, assignment/claim and fencing token, current objective/card, authorized input references and relevant predecessor outputs, tools/data scope, acceptance/evidence requirements, expiry/escalation, and return target.

The agent receives only the current Job Packet—not the whole Board, full Process, or all Space history. Additional linked context is fetched on demand with permission checks and an audit record. Space membership alone grants no execution or tool authority; no valid current assignment means no execution. Stale, expired, superseded, or reassigned packets fail closed. Reassignment creates a new packet version/attempt and fencing token while retaining history. Results and evidence return to canonical run/card/artifact/handoff records.

P04 renders the authorized Job Packet preview and the new Chat/Spaces/Agent Profile experience. P05 generates and assigns packets and enforces scoped retrieval. P06 tests minimal disclosure, assignment authority, packet fencing, and canonical evidence return. All behavior remains deterministic local simulation without real providers, schedulers, external messages, or computer control. Slice-7 card vocabulary remains frozen.

### 16.3 Frozen design references and keeping DSH current

The Google-designed unified communications mockup is frozen at:

`/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/references/heymogul_unified_communications_hub.html`

SHA-256: `04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774`.

It is the P04 Chat/Spaces visual/UX reference. Do not modify it, import it as a standalone app, or use it to recreate working DSH host chrome. Reuse the DSH host shell and map the mockup's layouts and interactions onto canonical shared records.

The existing HeyMogul/Gemini prototype remains the visual reference for other surfaces. When that site changes, add a new dated/versioned frozen reference under `references/`, record its SHA-256 and affected routes, and amend the relevant future prompt with a focused visual/behavior delta. Do not auto-synchronize files, overwrite earlier evidence, rebuild completed slices wholesale, or let DSH styling become the design authority. Changes to already implemented surfaces require an explicit owner-approved correction plus focused P06-style regression evidence.

## 17. Owner-approved Project Template boundary (2026-12-14)

HeyMogul supports multiple versioned Project Templates over one canonical work-item backend and one shared Board engine. A template declares its stable ID/version, label, allowed card types and hierarchy, Board columns/views, visible tabs/sections, fields, available actions, required evidence/gates, and compatible Process/agent/app associations.

- `software_delivery` uses Epic → Story → Task and its software Board, code-run/review evidence, and release behavior.
- `marketing_campaign` and `business_operations` use P34's template-appropriate hierarchy and actions and never silently inherit software-only Epics, code Runs, or release gates.
- A future content-creation template may use a different Board configuration or additional views such as Calendar while retaining the same canonical records and write paths. This does not authorize building that full suite in P03.
- Template-specific columns map explicitly to canonical `state_key`; template customization never bypasses dependencies, permissions, evidence, or release gates.
- Every Project retains its exact `template_id` and `template_version`. Template edits do not silently mutate existing Projects; changing an existing Project's template/version requires explicit, reviewed migration.
- Dashboard, Settings, and other optional Project tabs are template- and scope-driven, not universal. Platform, agent, integration, permission, and other global settings remain in their appropriate global destinations.

Neither a universal six-tab nor universal eight-tab Project header is accepted. P03A is the approved Studio-destination and placement authority. P03 must demonstrate template isolation using the existing software, marketing, and business fixtures without separate stores or forked Board implementations; P06 adds focused template/version, lifecycle-mapping, and migration-drift tests.

## 18. App-oriented navigation and canonical document traceability (2026-12-14)

### 18.1 Apps, pinning, and preserved host capabilities

Chat, Inbox, Projects, Processes, Drive, Knowledge, and third-party plugins participate in the same app-registration and pinning model. This refines §16.1 and earlier navigation wording without requiring every app to be pinned by default.

- Apps exposes **Apps | Installed | Marketplace**. **Apps → Installed** is the unified installed-app inventory: every installed built-in/core and third-party app appears exactly once with stable identity, version, source, installed/active/disabled state, and available Open/Configure/Pin actions. Built-in core apps are labelled as such.
- Installed is a projection of the existing DSH host app/plugin registry, not a second plugin list or store. Existing host install, enable/disable, update, configuration, permission, and confirmation behavior remains authoritative.
- The rail contains pinned apps; **More** contains unpinned and overflow apps; **Marketplace/Plugin Market** handles discovery and installation; **Settings** handles configuration. Installation, activation, pinning, and authorization are four separate states/events.
- Pinning is a navigation preference, never authorization. Installing or activating an app also grants no access or execution authority by itself. App visibility, scope visibility, record access, administration, and consequential-action authority remain separate and fail closed.
- An app may contribute routes, panels, and actions through the host registration model. It may not introduce a competing Project, card, run, approval, document, or evidence store. Disabling an app preserves shared canonical data and leaves dependent actions explained or fail-closed; reactivation must not duplicate registrations or contributions.
- Existing DSH host settings, integrations, permissions, Plugins, Plugin Market, Automation tasks, workspaces, sessions, and account entry points remain reachable until their equivalent mapped destinations are verified.
- **More → Drive** remains the proposed global-library placement, not locked final navigation authority. Pinning remains available; no additional permanent Drive rail item is required by default.

Owner-supplied Apps reference: `references/20261214-apps-installed-reference.png`, SHA-256 `940909f1ce95fe6e08159c862b68f0d94baef0f37dc282e2ffc9eb40a40490b4`. It establishes the Apps | Installed | Marketplace presentation and reuse of the host plugin manager; it does not authorize a parallel plugin registry or real installation/removal effects in the demo.

### 18.2 One document library, multiple projections

**Drive** is the broad global content library for specifications, prompts, designs, files, screenshots, exports, reviews, and test evidence. **Knowledge** is the curated reusable-guidance surface for policies, SOPs, approved answers, and guidance; Knowledge entries reference Drive artifacts rather than duplicating them.

The same canonical artifact/document ID and immutable version resolve through every projection:

- **Project → Artifacts:** a project-filtered projection of the shared library.
- **Card → Relations/Artifacts:** the exact linked artifact/version.
- **Decisions, Runs & Handoffs, and Chat:** references to the same canonical artifact/version, including exact run results, tests, screenshots, and review evidence.

A document linked from multiple cards, Projects, Spaces, or Knowledge entries remains one canonical artifact with multiple typed references. A hash/version change explicitly supersedes or invalidates the earlier reference; it never silently rewrites history. Disabled, missing, unconfigured, stale, or unexecuted evidence never becomes passing evidence.

For P03A, copy the approved parity README, specification, P00–P06 prompts, amendment, and frozen design-reference manifest into the implementation root under `docs/heymogul-parity/`. Record stable IDs, versions, source paths, SHA-256 hashes, timestamps, and affected routes/surfaces in a manifest, and register them through existing DSH artifact/document persistence. Do not create browser-local or parallel document stores. The synthetic `proj-runtime` links are demonstration provenance, not the real HeyMogul implementation backlog.

Drive may use storage/retrieval adapters, but no external Drive connection, upload, or other external write is authorized by this specification.

### 18.3 UI → host API/control-plane → persistence boundary

All screens, built-in/core apps, and third-party plugins access canonical data only through existing or versioned DSH host application APIs or typed control-plane service interfaces. Presentation code never imports or invokes database clients, SQL/query builders, ORM models, database credentials, or direct storage-bucket APIs. Stable API DTOs and canonical IDs isolate the UI from physical tables, columns, and persistence implementation choices.

Authentication context, workspace/location scope, authorization, validation, lifecycle rules, idempotency, and audit/evidence recording are enforced at the host API/control-plane boundary, not merely by hidden or disabled UI controls. Direct route/API invocation receives identical enforcement. Apps → Installed and app lifecycle operations use the same host-registry service boundary.

The interface may be in-process and typed; HTTP and microservices are not mandatory. Browser-local state is limited to ephemeral presentation state and unfinished form input, never canonical records. Drive and other storage systems are adapters behind these contracts. Exact-HEAD acceptance requires architecture/import checks, negative direct-API enforcement tests, and an existing host test double or synthetic persistence adapter demonstrating persistence-independent UI contracts without creating a second canonical store.
