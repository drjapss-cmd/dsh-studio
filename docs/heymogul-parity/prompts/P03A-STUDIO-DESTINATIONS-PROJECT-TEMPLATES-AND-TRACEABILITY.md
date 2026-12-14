# P03A — Studio destination mapping, Project Templates, and document traceability

Work in the P00-established authoritative DSH implementation root. Apply this amendment after P01–P03 and together with the currently authorized reviewer-finding fixes. Preserve all unrelated work and the exact canonical card/run/evidence contracts.

This prompt supersedes all conflicting placement instructions concerning a universal six-tab Project header, a universal eight-tab Project header, and account-menu-only Dashboard/Settings placement. It does not authorize real providers, schedulers, GitHub, external Drive writes, deployments, credentials, or external messages.

## 1. Governing product model

Use one canonical work-item backend and one shared Board engine. Support multiple versioned Project Templates rather than imposing one Studio tab set or Board presentation on every Project.

Each Project Template declares:

- Stable `template_id`, `template_version`, label, and description
- Allowed card types and hierarchy
- Board columns and available views, with explicit mappings to canonical `state_key`
- Visible Project tabs, sections, fields, and available actions
- Required evidence and gates
- Compatible Process, AgentVersion/pool, and App associations
- Optional Dashboard and project-scoped Settings behavior where appropriate

Every Project retains its exact `template_id` and `template_version`. Template edits must not silently mutate existing Projects. Moving an existing Project to another template/version requires an explicit, reviewed migration path.

Template customization never bypasses dependencies, permissions, evidence, review, or release gates.

### Required demonstration templates

- `software_delivery`: Epic → Story → Task; the existing software Board; code-run/review evidence and software release behavior.
- `marketing_campaign`: P34's template-appropriate Phase/Deliverable/Task model; no software-only code Runs or release gate.
- `business_operations`: P34's Workstream/Task model; no mandatory Epics, code Runs, or software release gate.

A future content-creation template may use different columns or views such as Calendar over the same canonical records. Do not build a full content-creation suite in this amendment.

Do not create a template-specific backend, a second Board write path, or a forked Board implementation for each template.

### App-oriented rail and plugin composition

Chat, Inbox, Projects, Processes, Drive, Knowledge, and third-party plugins use the same host app-registration and pinning model. Apps exposes **Apps | Installed | Marketplace**. **Apps → Installed** must project every installed built-in/core and third-party app exactly once from the existing host app/plugin registry, with stable identity, version, source, installed/active/disabled state, and available Open/Configure/Pin actions. Built-in core apps are labelled; this is not a plugin-only inventory or a second plugin list.

The rail contains pinned apps; **More** contains unpinned/overflow apps; **Marketplace/Plugin Market** handles discovery and installation; **Settings** handles configuration. This does not require every app to be pinned by default. Existing host install, enable/disable, update, configuration, permission, and confirmation behavior remains authoritative.

Installation, activation, pinning, and authorization are separate. Installing or activating grants no access or execution authority by itself; pinning is navigation preference only. Apps may contribute routes, panels, and actions, but never competing Project, card, run, approval, document, or evidence stores. Disabling preserves shared canonical data and reactivation must not duplicate app contributions. Preserve existing DSH Plugins, Plugin Market, Automation tasks, workspaces/sessions, integrations, permissions, and account/settings entry points until their mapped destinations are verified.

### UI → host API/control-plane → persistence boundary

Every screen, built-in/core app, and third-party plugin must read and mutate canonical data only through existing or versioned DSH host application APIs or typed control-plane service interfaces. Presentation code must not import or invoke database clients, SQL/query builders, ORM models, database credentials, or direct storage-bucket APIs. Physical table/column names and persistence implementation details must not become UI contracts; use stable API DTOs and canonical IDs.

The host API/control-plane boundary must enforce authentication context, workspace/location scope, authorization, validation, lifecycle rules, idempotency, and audit/evidence recording. UI-disabled controls are never the enforcement mechanism, and direct route/API calls must receive the same enforcement. Apps → Installed and every app lifecycle operation use the same host-registry service boundary.

An API may be an in-process typed host interface; HTTP or microservices are not required. Browser state is permitted only for ephemeral presentation state and unfinished form input, never as the canonical system of record. Drive and other storage implementations remain adapters behind these contracts.

## 2. Approved Studio capability mapping

Map capabilities by their actual scope. Do not add every original Studio tab to every Project.

### Dashboard

- Preserve the complete original Studio Dashboard through its existing mapped DSH Delivery route until its canonical projections are verified.
- A Project with a compatible template may show project-relevant risks, progress, and action items inside **Project → Overview**.
- Portfolio/global reporting remains global. Do not add a universal Project Dashboard tab.
- Every count must preserve its actual project/workspace scope and open the correctly filtered canonical records.

### Requirements and intake

- Map legacy Requirements through canonical `request`/intake, versioned plan artifacts, Brief, acceptance criteria, and typed traceability.
- Surface relevant intake/work through **Projects → Work items** and card detail.
- Do not introduce `requirement` as a new canonical physical card type.
- Preserve the existing full Requirements destination through its mapped route until request/plan/card/test correlation is verified.
- Do not silently discard legacy requirement IDs; use explicit compatibility references and typed links where required.

### Test Cases

- Treat test cases and results as evidence associated with canonical cards, runs, and artifacts.
- Add or preserve deep links from card **Evidence** and Project **Runs & Handoffs** to the correct existing test-case records.
- Preserve the cross-card Test Case library through its current mapped DSH Delivery route until the canonical evidence projection is verified.
- No disabled, stub, missing, unconfigured, or unexecuted check may be displayed as passing.

### Releases

- Releases are software-template behavior, not a universal Project or Process tab.
- Expose release eligibility through the software Project's **Runs & Handoffs** journey and the existing P15 Release Gate contract.
- Processes/Active Runs may open the same canonical run/release evidence by ID; no duplicate release store is allowed.
- Done does not mean released. No Production action is enabled.

### Projects

- The main **Projects** destination is the canonical project list and template-aware navigation surface.
- Do not add a `Projects` tab inside each Project.
- Software, marketing, and business Projects open template-appropriate detail without copying project records across Apps, Chat, Processes, or Boards.

### Insights / Analytics

- Preserve the original Analytics/Insights destination through its existing mapped route.
- Expose global analytics through **More → Analytics** when that destination is available.
- Project Overview may link to a correctly project-filtered Analytics view.
- Do not fabricate project filtering where the underlying data is global.

### Settings

Split Settings by actual ownership and scope:

- Project-specific configuration belongs in a template-driven Project settings action/section.
- Global platform, integration, permission, account, workspace, storage, and deployment-environment configuration remains in the appropriate global/host Settings destinations.
- Agent roles, Jobs, capabilities, tools, availability, pools, capacity, Auto-dispatch, and routing belong under **Settings → Agents** and contextual Agent Routing.
- Board appearance belongs to the relevant Board/Project presentation configuration without creating another administration shell.

Do not add a universal Project Settings tab containing all global Studio settings.

### Interim STUDIO account-menu group

Retain the newly added STUDIO account-menu entries while the mapping is implemented and verified. Once every affected original Studio destination has a working mapped destination and regression coverage, retire only this newly added duplicate STUDIO group.

Do not remove or rename original DSH Personal, Platform Admin, Account, Workspace Settings, integration, permission, or other pre-existing account/settings entries.

## 3. Project header rule

For the current `software_delivery` demonstration, retain the six product tabs:

`Overview | Board | Work items | Runs & Handoffs | Artifacts | Decisions`

Project-relevant Dashboard information is projected into Overview where supported. Project-scoped configuration opens through a contextual Project settings action/section rather than adding global Studio Settings as a universal tab.

Other templates may declare different tabs/views. Neither six nor eight tabs is a universal requirement.

Do not rebuild original Studio Dashboard, Requirements, Test Cases, Releases, Projects, Analytics, or Settings inside the Board. Reuse existing implementations through canonical routes and projections.

## 4. Durable document and artifact traceability

The current parity package is local source material; it is not automatically linked to the Board. Close that gap for this demonstration without introducing a second document or evidence store.

### Canonical storage

- Copy the approved parity README, parity specification, P00–P06 prompts, this amendment, and frozen design-reference manifest into the implementation root under `docs/heymogul-parity/`. Copy rather than move; do not modify the original reference package.
- Record each document's stable artifact/document ID, version, source path, SHA-256, creation/update time, and affected routes/surfaces in a manifest.
- For large or binary design references, retain the frozen source/package reference and manifest hash. Do not inline large HTML into Board cards.
- Use existing DSH artifact/document registration and persistence mechanisms. Do not create a browser-tab-local document array or a parallel artifact store.

### Board and Project projections

Demonstrate document traceability on the existing synthetic `proj-runtime` Project without presenting its 23 demo cards as the real HeyMogul implementation backlog:

- **Project → Artifacts:** list relevant specifications, prompts, design references, review reports, and test evidence with type, version, hash, source, and linked-record counts.
- **Card detail → Relations/Artifacts:** open the exact linked document/artifact version relevant to that card.
- **Project → Decisions:** link the owner decisions that affect the Project's templates, routes, gates, or lifecycle.
- **Runs & Handoffs:** link the exact run's result report, test output, screenshots, and review evidence.
- **Chat:** references open the same artifact/document ID; no copied Chat-local document record.

Use existing synthetic artifact identities where appropriate. Clearly label these links as demonstration provenance. When the real HeyMogul build backlog is later created, it must link the real cards to these canonical document versions rather than importing the synthetic demo backlog as the real plan.

### Future Drive boundary

Drive is a storage/retrieval adapter and broad global content-library presentation, not a second source of truth. It may contain specifications, prompts, designs, files, screenshots, exports, reviews, and test evidence. Canonical artifact metadata and links remain in the shared control plane; Drive holds or retrieves the content where configured.

**More → Drive** is the proposed global-library destination, not a locked final navigation decision. Preserve existing pin-to-rail behavior and do not add another permanent top-level Drive rail item by default. Regardless of final navigation placement, **Project → Artifacts** is a project-filtered projection of the same library; card detail shows only its linked documents; Chat references and run evidence resolve the same artifact ID/version. A document linked from multiple cards or Projects is one canonical artifact with multiple references, not duplicated content.

Knowledge is a curated reusable-knowledge presentation for policies, SOPs, approved guidance, and answers. A Knowledge entry may reference a Drive artifact without duplicating its content. Drive and Knowledge must not create separate copies of the same underlying document.

No external Drive connection or upload is authorized in this prompt. Demonstrate only local canonical records and adapter boundaries.

## 5. Required tests and evidence

Add focused deterministic local tests proving:

1. Every Project retains an exact template ID/version and receives only its declared hierarchy/views/actions/gates.
2. Marketing and business Projects cannot silently inherit software-only Epics, code Runs, or release gates.
3. Different template Board columns map to canonical states and invoke the same validators/write paths.
4. Template edits do not silently mutate existing Projects; migration is explicit and reviewed.
5. Dashboard/Overview counts preserve project versus global scope and open the correct filtered records.
6. Legacy Requirements retain traceability without creating a canonical `requirement` card type.
7. Test-case and Release links preserve canonical card/run/artifact identity.
8. Global Settings are not exposed as though they were project-scoped configuration.
9. Project Artifacts, card links, Decisions, Runs & Handoffs, and Chat references resolve the same document/artifact ID and version.
10. A changed document hash/version invalidates or supersedes the prior reference explicitly; it does not silently rewrite history.
11. No document, artifact, review, screenshot, or test result exists only in browser-local state.
12. No original Studio or DSH destination disappears without a verified equivalent mapped destination.
13. Core and third-party apps share the same registration/pinning contract; pin/unpin and More overflow preserve every app, pinning grants no authorization, and no app introduces a competing canonical store.
14. Apps → Installed projects every installed built-in/core and third-party app exactly once from the existing host registry; synthetic install/activate/disable/reactivate preserves permissions and shared data without duplicate contributions or real external effects.
15. Architecture/import checks prove that screens, core apps, and plugin UI never import or invoke database clients, SQL/query builders, ORM models, database credentials, or direct storage-bucket APIs; canonical reads/writes use host APIs or typed control-plane interfaces with stable DTOs and IDs.
16. Negative direct-route/API tests prove that authentication context, workspace/location scope, authorization, validation, lifecycle, idempotency, and audit/evidence rules are enforced independently of UI-disabled controls, with truthful UI failure handling.
17. An existing host test double or synthetic persistence adapter proves that UI contracts do not depend on physical tables/columns or a particular persistence implementation, without introducing a browser-local or second canonical store. HTTP/microservices are not required.

At desktop and 390 px, demonstrate:

- Software Project Overview with truthful project-scoped summary and six product tabs
- Template-appropriate marketing and business Project detail without software-only controls
- Project Artifacts and a linked card opening the same exact document version
- A Decision and a Run opening their linked evidence
- Dashboard, Requirements, Test Cases, Releases, Analytics, and scoped Settings through their mapped destinations
- Apps | Installed | Marketplace, including every installed core and third-party app with truthful state and no second plugin registry
- App pin/unpin and More overflow, including the proposed More → Drive destination, without losing Plugins, Plugin Market, Automation tasks, or host settings entry points
- Keyboard/touch navigation, overflow, focus, and truthful loading/empty/error/denied/stale states

Run the affected focused tests, the full existing local suite, and the web build. Record exact commands, counts, skips, failures, final HEAD, and working-tree status. Recapture affected screenshots on that final HEAD.

## 6. Required return

Report:

- Files changed and exact final HEAD
- Template registry/version and migration behavior implemented
- Original Studio destination → canonical HeyMogul destination matrix
- Any destinations deferred, with exact reason and preserved interim route
- Document/artifact manifest entries and canonical IDs
- Project/Card/Decision/Run/Chat links exercised
- Exact test/build results and current-HEAD screenshots
- Remaining unknowns and any real external effect (expected: none)

Use `RESULT: P03A COMPLETE` only when every mapped destination and document link is implemented with focused local evidence. Otherwise return `RESULT: P03A INCOMPLETE — <specific blockers>`. Completion remains subject to independent review and Kimi's P03 acceptance verification.
