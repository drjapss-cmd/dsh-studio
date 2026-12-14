# P04 — HeyMogul Chat and Inbox over shared cards, runs, and decisions

Work in the P00-established DSH implementation root after P01–P03. Implement only Chat, group handoff projection, Inbox, and decision detail. Preserve the shell, canonical card contract, Projects, and shared fixture identities.

## Read first

- Parity specification §§4–11
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p03-inbox-needs-you-activity.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p04-approval-detail.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p05-chat-sessions-roster.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/prompts/p06-group-handoff-run.md`
- Existing DSH comments, mentions, drawer discussion, alerts, runs, and artifacts
- Existing DSH `AGENTS.md`

## Goal

Add the missing HeyMogul Chat and Inbox experiences without creating a chat-local backlog, an inbox-local approval store, or a separate run/evidence record.

All Chat, Inbox, Projects, and Processes views must reference the same canonical demo records.

## Owner amendment — unified Chat, Spaces, and progressive disclosure (2026-12-14)

Read this frozen Google-designed unified communications mockup before implementing P04:

`/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/references/heymogul_unified_communications_hub.html`

Reference SHA-256: `04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774`.

It is the P04 visual/UX reference for unified communications; the existing HeyMogul prompt pack remains authoritative for the other surfaces. Do not modify the reference, run it as a standalone application, or recreate working DSH host chrome. Reuse the host shell, drawer, panel controls, workspace/session infrastructure, settings, Plugins, and Plugin Market.

- The main rail is **Inbox, Chat, Projects, Processes, Apps, More**; remove the separate **Team** destination as part of P04 without removing agent administration or routing capabilities.
- Chat exposes **Inbox | DMs | Spaces | Sessions**. Translate the existing Sessions/Roster requirements into this model without losing their capabilities.
- A Space is a blended human + AI collaboration container with a declared type such as `department`, `project`, `operations`, or `group`; it is not automatically an authoritative organizational team.
- Space Inspector shows human members, active agents, linked canonical Projects/Processes, associated Tasks/approvals, shared files, and Space settings/permissions.
- Selecting an agent opens an Agent Profile drawer with local demo equivalents of Overview, Identity, instructions/personality, Skills, Memory, Library, Routines, Access, Model, Permissions, History, and Usage. Screen, Browser, Routines, and Data controls may be presented only as truthful local simulations or explicitly disabled controls; no real provider or computer-control action is authorized.
- Apps is the discovery/install destination; **Settings → Agents** holds workspace-wide agent roles, capabilities, tools, permissions, and availability. Space membership supplies collaboration context, never execution authority by itself.
- The @ invocation preview shows the exact authorized **Job Packet** context the agent would receive. P04 renders/previews this contract; P05 owns deterministic assignment and packet generation.
- The preview identifies the current job/run, exact process and AgentVersion, associated card, objective, authorized input references and predecessor outputs, tool/data scope, acceptance/evidence requirements, expiry/escalation, and return target.
- Explicitly show that the agent receives the current Job Packet rather than the entire Board or Process. No valid current assignment means no execution. Additional context is represented by permission-checked references for P05's on-demand retrieval behavior.

This amendment supersedes any earlier requirement for a separate top-level Team menu. If P01 has already run, apply this navigation correction in P04 rather than redoing P01.

## Chat requirements

- Preserve Sessions/Roster, Pinned projects, thread header, message list, Inspector, and composer.
- `proj-runtime` pinned/project thread opens the same P03 Project.
- Agent entries show AgentVersion/model-profile labels and safe last activity; human presence is separate.
- Roster membership does not grant agent access or tool permission.
- Message states: sending, streaming, waiting_approval, tool_running, cancelled, failed, reconnecting with last canonical cursor.
- @ selection shows the exact authorized demo context the agent would receive.
- Proposal cards show type/risk/version and open Needs You; they do not complete consequential approval inside Chat.
- Preserve Chief of Staff `chief@5`, Operations hybrid group, insurance update R3 request version 7, and the authorized-context invocation fixture.

All send/stream/stop/retry behavior in this prompt is clearly marked local simulation. Do not call a provider.

## Group handoff run

- Keep group chat and add P06 Run panel: Overview, Handoffs, Artifacts, Gates.
- Reuse `proj-runtime / epic-slice-1 / story-typed-handoffs / task-14 / run-1042`.
- Each handoff requires direct agent or pool target, return target, expected artifact/schema, instructions, due/expiry, risk, attempt, correlation, and terminal state.
- Preserve Architect → Security and QA → Independent Reviewer fixtures.
- Ordinary group messages and file uploads cannot complete a handoff.
- Unaddressed completion prose is flagged `Not counted as handoff completion`.
- Cancel sets `cancel_requested`, not terminal `cancelled`.

## Inbox requirements

- Tabs: Needs You, Activity, Tasks, All.
- Filters: Status, Source app, Risk, Assignee, Age.
- Activity and standalone Tasks never increment the Needs You decision count.
- R0–R2 may support Review/Dismiss as specified; R3/R4 use Review decision only.
- No consequential list-level Approve.
- Preserve payer packet, intake backlog handoff, standing-policy completion, QA Activity, and front-desk Task fixtures from P03.

## Decision detail

- Two-column desktop and one-column mobile detail using the existing HeyMogul style.
- Show typed kind, requester AgentVersion, process/run/step, source, named resolver, expiry, exact effect, redacted argument/request hash, prior attempts, and safe artifacts.
- Separate Requested → Decision → Execution.
- Approval requires confirmation and produces `approved—not executed`, never an executed effect.
- Reject requires a reason. Cancel/close does not decide.
- Stale version/hash disables decision. Double confirmation returns the existing decision without a second effect.
- `result_unknown` requires reconciliation and cannot be blindly retried.

## Collaboration persistence

Use shared comments/revisions/mentions/alerts. Do not duplicate a comment into independent Chat, card, and Inbox prose stores. If full comment revisions or watchers are not implemented in this slice, label them explicitly as deferred rather than pretending clipped history is a complete audit trail.

## Responsive and verification

At desktop and 390 px verify list → thread → Inspector navigation, mobile decision consequences before actions, accessible mention selection, badge/count consistency, deep links, and every Preview state. No real provider or external effect is permitted.

## Required return

Report files changed, shared records used, cross-surface journey exercised, exact tests and results, deferred collaboration behavior, and remaining gaps. Use `RESULT: P04 COMPLETE` only when Chat and Inbox preserve canonical project/run/decision identity and no approval bypass exists.
