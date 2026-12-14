# P03/P03A independent re-review checklist

Review the authoritative DSH implementation root only after DeepSeek returns its consolidated final HEAD and P03A report. This is a read-only independent review unless the owner separately authorizes focused fixes.

Do not rely on DeepSeek's completion wording, old screenshots, or an earlier HEAD. Record the exact reviewed HEAD and clean/dirty tree state.

## 1. Scope and source authority

Read:

- `prompts/P03A-STUDIO-DESTINATIONS-PROJECT-TEMPLATES-AND-TRACEABILITY.md` in the parity package
- The updated parity specification, especially §§16–18
- P03/P03A return reports and the previous independent-review findings
- Existing DSH `AGENTS.md`

Confirm that unrelated reviewer findings were not regressed and that no real provider, scheduler, credential, GitHub, deployment, external Drive, or external-message effect occurred.

## 2. Project Templates

Verify from source and focused local tests:

- Every demonstrated Project has an exact `template_id` and `template_version`.
- Software, marketing, and business templates expose only their declared hierarchy, Board columns/views, fields, actions, and gates.
- Marketing/business Projects do not silently inherit software Epics, code Runs, or release gates.
- Template-specific columns map to canonical `state_key` and call the same validators/write paths.
- Template edits do not silently mutate existing Projects; migration is explicit and reviewed.
- There is one canonical backend and Board engine, not template-specific stores or forked write paths.
- No full content-creation suite was introduced beyond the declared future boundary.

## 3. Studio destination matrix

Verify each original destination by navigation and direct route/deep link where applicable:

| Surface | Expected result |
|---|---|
| Dashboard | Complete original destination remains available until canonical projection verifies; compatible Project Overview shows truthful scoped information; counts open correctly filtered records |
| Requirements | Canonical request/intake/plan/Brief/traceability mapping; legacy IDs preserved; no new physical `requirement` card type |
| Test Cases | Existing cross-card library remains reachable; card Evidence and Runs & Handoffs links resolve exact canonical records; no false-green checks |
| Releases | Software-only release journey through Runs & Handoffs/P15; shared run identity; Done is not release; no Production action |
| Projects | Main Projects destination and template-aware detail; no per-Project Projects tab or copied project records |
| Insights/Analytics | Existing destination remains reachable; More → Analytics or declared equivalent works; project filters are truthful |
| Settings | Project, global host/platform, and Settings → Agents configuration remain correctly scoped; no universal all-settings Project tab |

Confirm that neither a universal six-tab nor universal eight-tab rule was applied across unrelated Project types.

For the current software Project, verify:

`Overview | Board | Work items | Runs & Handoffs | Artifacts | Decisions`

Verify that Dashboard content projected into Overview and contextual project settings do not rebuild platform-level Studio pages inside the Board.

Only after every mapped destination verifies, confirm that the newly added duplicate STUDIO account-menu group was retired and every original DSH account/settings row remains intact. If any mapped destination is deferred, the interim STUDIO access must remain and the deferral must be named.

### App-oriented rail and plugin composition

Confirm that Chat, Inbox, Projects, Processes, Drive, Knowledge, and third-party plugins use the same host app-registration/pinning model: pinned apps appear on the rail, unpinned/overflow apps remain in More, Marketplace/Plugin Market handles discovery/install, and Settings handles configuration. Every app need not be pinned by default.

Verify **Apps | Installed | Marketplace** and specifically that **Apps → Installed** lists every installed built-in/core and third-party app exactly once with stable identity, version, source, installed/active/disabled state, and available Open/Configure/Pin actions. It must be a projection of the existing host app/plugin registry, not a plugin-only inventory or second plugin list. Built-in apps must be labelled.

Exercise the P06 lifecycle matrix with synthetic local fixtures: discover, install, installed, activate, pin/unpin, integrate, disable, and reactivate. Confirm that installation/activation/pinning grant no authorization, host permission and confirmation rules remain intact, disable preserves shared canonical data, reactivation does not duplicate contributions, and no app introduces a competing Project, card, run, approval, document, or evidence store. Existing DSH host capabilities and entry points must remain reachable until their mapped replacements verify.

## 3A. UI–API–persistence boundary

Verify from source and exact-HEAD tests:

- Every screen, core app, and third-party plugin accesses canonical data only through existing or versioned DSH host application APIs or typed control-plane service interfaces.
- Presentation code has no database-client, SQL/query-builder, ORM-model, database-credential, or direct storage-bucket imports or calls.
- Stable API DTOs/canonical IDs isolate the UI from physical tables, columns, and persistence choices; browser-local state holds only ephemeral presentation/unfinished form state.
- Authentication context, workspace/location scope, authorization, validation, lifecycle, idempotency, and audit/evidence recording are enforced at the host boundary, including direct route/API invocation—not only through UI-disabled controls.
- Apps → Installed and app lifecycle operations use the same host-registry service boundary.
- Architecture/import checks, negative direct-API tests, and an existing host test double or synthetic persistence adapter prove the boundary without creating another canonical store.
- HTTP/microservices are not mandatory; an in-process typed host interface is acceptable if it preserves these guarantees.

## 4. Document and artifact traceability

Verify:

- Approved package documents were copied, not moved, into `docs/heymogul-parity/` in the implementation root.
- The manifest records stable ID, version, source, SHA-256, timestamp, and affected surfaces.
- Existing DSH artifact/document persistence is used; there is no browser-local or parallel artifact store.
- Project → Artifacts lists relevant specifications, prompts, design references, reviews, and test evidence.
- Card Relations/Artifacts opens the exact linked artifact version.
- Decisions links the applicable owner decision.
- Runs & Handoffs opens the exact result/test/review evidence for that run.
- Chat and Drive references resolve the same artifact ID/version without duplicate content.
- The selected global Drive-library destination presents the same canonical records; **More → Drive** is currently proposed, not locked placement authority. Project Artifacts is a filtered projection; pin-to-rail behavior remains available where required; Knowledge entries reference rather than duplicate Drive content.
- Hash/version changes supersede or invalidate prior references explicitly rather than silently rewriting history.
- The synthetic `proj-runtime` fixture is labelled demonstration provenance, not the real HeyMogul implementation backlog.

No external Drive upload is required or authorized.

## 5. State machine and no hidden execution

Exercise allowed and forbidden Board transitions:

- Dependency-blocked, evidence-missing, unauthorized, stale, and cancelled-blocker cases fail closed with an explanation.
- Done does not approve, merge, release, deploy, or complete a Needs You decision.
- A Board move does not silently dispatch an agent or start execution without a valid configured trigger and current assignment.
- Any displayed Job Packet belongs to the exact current job/run, ProcessSpec/version, AgentVersion, claim, and fencing token.
- Space/roster membership alone grants no execution authority.

## 6. Responsive and accessibility checks

At desktop and 390 px, inspect:

- All software Project tabs and contextual settings
- Template-appropriate marketing/business detail
- Project Artifacts, document detail, Decision evidence, and Run evidence
- Every mapped Studio destination
- More → Drive and any pin/overflow behavior
- Keyboard/focus/touch operation, mobile overflow, dark theme, accessible labels, non-color state, and safe error/denied/stale/empty states

Specifically recheck the previously reported phone account menu, blank scroll, dark sidebar contrast, truncated bottom-bar labels, duplicate More controls, nonfunctional settings rows, Ask MOGUL overlap, tab keyboard focus, Open project scroll position, pin behavior, raw IDs, skip link, and phone settings tap.

## 7. Evidence review

Independently run or inspect reproducible evidence for:

- Focused P03/P03A contract and capability-preservation tests, including P03A tests 15–17 and P06 tests 43–45
- UI → host API/control-plane → persistence architecture/import checks, negative direct-API enforcement results, inspected interface definitions, and synthetic-adapter evidence
- Full existing local test suite, including exact skips/failures
- Web build and bundle cap
- Current-HEAD desktop and 390 px screenshots
- Document/artifact manifest hashes
- Final HEAD and working-tree status

Do not convert `not_run`, `not_configured`, skipped, disabled, stub, stale, or unknown into PASS.

## 8. Verdict format

Return one of:

- `REVIEW: SOUND — <exact HEAD>` only for paths actually inspected and tested
- `REVIEW: NEEDS FIXES — <exact HEAD>` with numbered findings, severity, exact file/route, reproduction, and required correction
- `REVIEW: NOT VERIFIED — <blockers>` when the necessary source/runtime/evidence is unavailable

Separate observed UI behavior, source-derived findings, automated test results, third-party claims, and remaining unknowns. Independent review does not itself constitute Kimi's final P03 acceptance verification or authorize P04.
