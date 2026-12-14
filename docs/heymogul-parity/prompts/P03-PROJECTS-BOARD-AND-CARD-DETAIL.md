# P03 — HeyMogul Projects, Board, and card detail over the canonical contract

Work in the P00-established DSH implementation root after P01–P02. Implement only Projects, the software Board, work-item detail, relations, and their shared fixtures. Preserve the P01 shell and P02 contract.

## Read first

- Parity specification §§4–12
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p34-projects-workspace-app-types.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p35-software-delivery-project-hierarchy.md`
- Existing DSH board, table, drawer, create dialog, labels, domain, and spec-import modules
- Existing DSH `AGENTS.md`

## Goal

Make the current HeyMogul experience a single unified card UI over the P02 canonical contract. Projects (`pm_project`) and Processes (`process`) remain separate main-sidebar destinations, but both use the same backend and the same unified DSH Board. Do not create separate project/process board implementations or a second DSH backlog.

## Implement

### Owner-approved Project Template boundary (2026-12-14)

Support multiple versioned Project Templates over the same canonical backend and one shared Board engine. A template declares its stable ID/version, label, allowed card types and hierarchy, Board columns/views, visible tabs/sections, fields, available actions, required evidence/gates, and compatible Process/agent/app associations.

- `software_delivery` uses Epic → Story → Task and the existing six-column software Board with its code-run/review/release evidence.
- `marketing_campaign` and `business_operations` retain P34's template-appropriate hierarchy and actions; they must not inherit software-only Epics, code Runs, or release gates.
- A future content-creation template may declare a different Board or additional views such as Calendar, but it still reads/writes the same canonical work items. Do not build that full content suite in P03.
- Different Board columns and visible controls are template projections mapped explicitly to canonical `state_key` and safety rules, not separate Board backends or permission to bypass gates.
- Each Project retains its `template_id` and exact `template_version`. Later template edits must not silently rewrite existing Projects; changing an existing Project's template/version requires an explicit, reviewed migration path.
- Dashboard, Settings, and other optional Project tabs are template/scope decisions, not universal requirements. Global platform/agent/integration settings remain in their global settings destinations.

P03 must prove template isolation with the existing software, marketing, and business fixtures. Do not create a separate store or fork the Board implementation for each template.

### Projects

- Preserve `/w/:workspaceId/l/:locationId/projects` and the software Project route from the parity specification.
- Keep workspace/app/type/status/owner filters as projections of the same demo repository.
- Preserve `proj-runtime`, `epic-slice-1`, `story-typed-handoffs`, `task-14`, `task-15`, and `run-1042` continuity.
- **Owner-approved placement amendment 2026-12-14:** apply `P03A-STUDIO-DESTINATIONS-PROJECT-TEMPLATES-AND-TRACEABILITY.md`. Capabilities map by actual Project/global scope and versioned Project Template rather than a universal six/eight-tab rule. The current software Project retains its six product tabs; other templates declare their own views. Original Studio/DSH capabilities retain working mapped destinations, and document/artifact links must remain traceable across Projects, cards, Decisions, Runs, Chat, Drive, and Knowledge.
- Planning thread, handoff, run, artifact, decision, and release links preserve canonical IDs.

### Unified Board

Provide exactly one DSH Board implementation with:

- **Kanban | Table** view toggle
- **Root Type** filter, including `pm_project` and `process` projections
- Shared workspace/app/type/status/owner filtering
- Shared card detail and write paths regardless of which sidebar projection opened the card

Use the HeyMogul P35 Kanban projection for the Projects software-delivery fixture:

- Backlog
- Ready
- In progress
- In review
- Blocked
- Done

Map every displayed column explicitly to canonical state. Do not create a separate Process board lifecycle. Board Done never means approved, merged, deployed, or released. Invalid moves explain their blocker and make no change. Slice-7 `process_run` and `subtask` do not appear as Root Type or work-item options.

### Create/edit and hierarchy

- Use the P02 item types and parent matrix.
- Reconcile P35’s legacy `Task/Subtask` wording to canonical Epic → Story → Task without redesigning the screen.
- Create/edit forms expose valid parents only and call the same server-side validators as every other write path.
- Implement domain/surface selection using a stable key and renamable label, not free-text identity.

### Progressive card detail

Use the existing HeyMogul visual language and progressive disclosure:

- Summary
- Brief
- Relations
- Context
- Execution
- Evidence
- Advanced/control-plane fields

Include usable controls for dependencies and all five typed links. Include Related Links and Review Owner if those workbook fields remain in the demonstration. Control-plane-owned run/evidence fields remain read-only.

Do not overwhelm the initial create form with all workbook fields. Storage/API completeness and create-form simplicity are separate requirements.

### Shared fixtures and states

- `task-14` uses the software-builders pool, `run-1042`, and In review.
- `task-15` remains Blocked by `q-9` with a Needs You link.
- Preserve expected artifacts, exact commit evidence, independent review, and outstanding Needs You.
- Include loading, populated, empty_backlog, dependency_blocked, waiting_capacity, in_review, evidence_missing, late_completion, stale_plan, error, and denied where relevant.

## Explicit exclusions

- No second project, plan, backlog, or evidence store
- No DSH-specific create modal replacing the HeyMogul design
- No automatic acceptance, merge, deploy, or Production action
- No hard deletion
- No real provider, scheduler, GitHub, Jenkins, OAuth, database, or external-message call

## Verification

At desktop and 390 px, verify:

- Board columns become the specified accessible mobile presentation
- Work-item hierarchy remains understandable
- Relations and evidence precede consequential actions
- Full IDs and SHAs remain copyable even when visually abbreviated
- Every control has a local result or explicit disabled reason
- All Preview states render without false live claims

## Required return

Report files changed, fixture flow demonstrated, controls/states tested, exact test results, remaining UI gaps, and any P34/P35 wording reconciled to canonical semantics. Use `RESULT: P03 COMPLETE` only when the Board and card detail use the P02 contract end to end.
