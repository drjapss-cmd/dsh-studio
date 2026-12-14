# DSH → HeyMogul single-tenant parity package

This package contains the owner-requested UI preservation specification and atomic implementation prompts.

No DSH or HeyMogul product files were changed while creating this package.

## Current P03 handoff (2026-12-14)

1. Give DeepSeek **only P03A**, together with the current consolidated reviewer-finding fixes.
2. Wait for DeepSeek's final exact HEAD and P03A report.
3. Give Claude the focused P03/P03A independent-review checklist against that exact HEAD.
4. Return both DeepSeek's report and Claude's verdict to Kimi for independent P03 acceptance verification. Do not start P04 before that acceptance.

## Files

- `HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md` — authoritative UX, navigation, shared-record, safety, and acceptance contract for this demonstration.
- `prompts/P00-BASELINE-AND-PROVENANCE.md`
- `prompts/P01-HEYMOGUL-SHELL-AND-NAVIGATION.md`
- `prompts/P02-CANONICAL-CARD-CONTRACT-AND-SAFETY.md`
- `prompts/P03-PROJECTS-BOARD-AND-CARD-DETAIL.md`
- `prompts/P03A-STUDIO-DESTINATIONS-PROJECT-TEMPLATES-AND-TRACEABILITY.md` — consolidated owner-approved Studio mapping, Project Template, and document-linking amendment
- `prompts/P04-CHAT-AND-INBOX.md`
- `prompts/P05-PROCESSES-EXECUTIONS-AND-TEAM-ROUTING.md`
- `prompts/P06-CONTRACT-TESTS-AND-VISUAL-VERIFICATION.md`
- `reviews/P03-INDEPENDENT-REVIEW-CHECKLIST-20261214.md` — focused Claude re-review after DeepSeek's consolidated final HEAD

## Product decisions locked by the owner

- The current HeyMogul/Gemini prototype is the visual and UX authority. DSH must converge toward it.
- The frozen Google-designed unified communications mockup at `references/heymogul_unified_communications_hub.html` is the P04 Chat/Spaces reference (SHA-256 `04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774`). It is a design reference, not a standalone replacement application.
- The rail is a pinned app launcher. Core experiences such as Chat, Inbox, Projects, Processes, Drive, and Knowledge use the same app-registration/pinning model as host plugins without giving any app a competing canonical store. Apps exposes Apps | Installed | Marketplace; Installed is a unified projection of the existing host registry containing every installed built-in/core and third-party app exactly once, not a second plugin list. Marketplace handles discovery/install, More holds overflow/unpinned apps, and installation, activation, pinning, and authorization remain separate.
- **UI/API/persistence decoupling:** every screen, core app, and plugin accesses canonical data only through DSH host application APIs or typed control-plane interfaces—never direct database, ORM, SQL, credential, or storage-bucket access. The host boundary enforces scope, authorization, validation, lifecycle, idempotency, and audit/evidence rules. HTTP/microservices are optional; exact-HEAD architecture, negative-enforcement, and synthetic-adapter evidence is mandatory before this boundary is considered verified.
- Inbox, Chat, Projects, Processes, Apps, More, Sites, and Knowledge must not be lost. The separate Team menu is removed; Chat Spaces handles blended human + AI collaboration, Apps handles discovery/install, and Settings → Agents plus contextual Agent Routing preserves configuration, pools, capacity, and assignments.
- P04 renders the authorized Job Packet preview; P05 generates and assigns minimal versioned Job Packets with on-demand scoped context; P06 proves progressive disclosure, assignment authority, fencing, and canonical evidence return.
- Projects (`pm_project`) and Processes (`process`) are separate main-sidebar destinations over one unified work-item backend.
- **P03A is the approved Studio placement authority.** Capabilities map by actual scope rather than a universal six/eight-tab rule. The current software Project retains six product tabs; other templates declare their own views. Original Studio/DSH capabilities retain working mapped destinations, with the new STUDIO account-menu duplicate retained only until those mappings verify.
- **Owner-approved Project Template boundary:** versioned Project Templates declare their own hierarchy, Board columns/views, tabs, fields, actions, evidence/gates, and compatible Process/agent/app associations over one canonical backend and Board engine. Software, marketing, business-operations, and future content templates must not silently inherit one another's controls or lifecycle. Existing Projects retain their exact template version and require explicit migration rather than silent template drift.
- **Document traceability:** canonical artifact/document IDs link Project Artifacts, card Relations/Artifacts, Decisions, Runs & Handoffs, Chat, Drive, and Knowledge without duplicate content. Drive is the broad content library; Knowledge is curated reusable knowledge referencing the same artifacts. More → Drive is proposed navigation, not locked placement authority. The Board must link exact document versions and evidence rather than leaving the parity package as orphaned local files.
- Processes has primary tabs `Templates | Active Runs | Routines`; Routines is not a top-level sidebar item.
- A Routine is a schedule-trigger record referencing `process_id`, not a work-item card.
- A fired Routine spawns a runtime `process_run`; Tasks retain canonical work-item parentage and immutable origin-run correlation.
- DSH has one unified Board with Kanban | Table and a Root Type filter, not separate Project and Process board backends.
- Slice-7 `process_run` and `subtask` remain frozen as work-item/card vocabulary until Slices 1–3 and 6 ship end-to-end on Projects.
- There is no separate DSH/agent login and no Production deployment in this phase.

## How to use with the DSH implementation session

1. Give the session this README and the parity specification.
2. Paste **one prompt file at a time**, in order. Do not combine full prompts.
3. P00 is read-only. Supply its result and the owner-selected authoritative implementation root to every later prompt.
4. After each prompt, require the exact return report named in that prompt. Do not proceed on a claimed completion with failing tests or unresolved provenance.
5. Keep each prompt’s result with the package so later prompts can use it without reconstructing prior decisions.
6. Do not paste P01–P06 into the read-only audit copy. Its only role is evidence:
   `/Users/mogulos/mogul-os/.kimi-work/deepseek-board-review-20261213/dsh-studio/`
7. Do not modify the existing HeyMogul/Gemini prototype. It is the visual reference, not the implementation target.

## Verification boundary

These prompts authorize focused implementation in the resolved DSH worktree when the owner pastes them into the implementation session. They do not authorize commits, merges, resets, Production deployment, real provider calls, credentials, external messages, schedules, migrations, or other external effects without separate owner direction.

P06 must distinguish observed UI behavior, source-derived implementation, automated test results, third-party claims, and unknowns. Static implementation is not a successful live execution.
