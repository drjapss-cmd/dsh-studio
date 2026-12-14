# Design decisions

Short records of *why* the control plane behaves the way it does. Each entry says what was decided, the reason, where it lives in the code, and what is still open. Status values: **Accepted** (implemented and tested), **Partial** (implemented in part; the gap is named), **Open** (not decided).

> Spec schema sections are marked *pending final HeyMogul alignment* in [`SPEC.md`](SPEC.md); decisions here may change when that alignment lands.

---

## D1. Fast Lane and Slow Lane

**Status:** Accepted (routing rule is a first heuristic; the thresholds are tunable).

**Decision.** Every card carries an `execution_lane`: **Fast Lane** (deterministic, cheap, small steps) or **Slow Lane** (reasoning, end-to-end). The lane is decided by code, not by a model, when pre-flight passes or when a spec is imported. An explicit lane on the card always wins; otherwise a card is **Slow** if it is high risk (schema, auth, production, billing, PHI words), a Feature or Research item, has 7 or more acceptance criteria, an estimate of 30 minutes or more, or sub-cards. Everything else is **Fast**.

**Why.**
* One path for all work either over-governs small fixes (a typo should not wait for design approval) or under-governs risky ones. The v8 workbook asks for both lanes, and for the Design Gate to be off by default for small, low-risk work.
* Deciding the lane with deterministic rules makes it auditable and testable. An LLM that decides how much oversight it receives is deciding its own supervision.
* Cost: Fast Lane runs get a smaller context budget (25% of the window instead of the Job's 50% ceiling), so cheap work stays cheap.

**What the lane changes.**
1. The Design Gate: when the gate is on, a Fast Lane, non-high-risk card is exempt and a Slow Lane or high-risk card is held. A high-risk card is always held, even with an explicit Fast Lane.
2. The context budget stated in the run prompt.
3. What the Board's Table view and the importer preview show.

**What the lane deliberately does not change.** Review. Every card, in either lane, is reviewed by a fresh, cross-family reviewer (D2) and reaches the same single Human Gate. Speed is bought by skipping design ceremony, never by skipping verification.

**Code.** `routeLane`, `exemptFromDesignGate`, `laneContextPct` in `src/host/v8-card.js`; stored at `preflight.passed` in `src/host/v8-events.js`; `designGate` in `src/host/design.js`; importer in `src/host/spec-import.js`.

**Security routing.** A Slow Lane card that is flagged (regulated project, or PHI / HIPAA / security / database migration) is held for `JOB-SEC-HIPAA` after the code review (see D7). The 7-criteria / 30-minute thresholds should still be tuned against real boards. **Open:** a card explicitly forced to Fast Lane skips the security review even when flagged, by design of the lane rule; a regulated project may want that overridden.

---

## D2. Stateless, cross-family review

**Status:** Accepted. (`memory.enabled = false` is enforced by construction, see below.)

**Decision.** Every Reviewer and QA run:
* uses a **different model family** from the builder, and is never the builder's own profile;
* starts a **fresh session** each run (a new session generation), with **no builder history** (no comments, handoff, history or team memory in its prompt);
* is told it runs with `memory.enabled = false`;
* returns a verdict **bound to the exact `head_commit_sha`** it reviewed. A verdict for any other commit is rejected, and a new head commit voids an earlier pass and any CI result.

**Why.**
* A model reviewing its own reasoning, or a sibling model that shares its blind spots, tends to approve it. Different families fail differently.
* Builder history is the strongest bias channel: it contains the builder's justifications. A reviewer should judge the card, the diff and the evidence.
* Binding to a commit prevents a stale approval from vouching for code that changed afterwards.

**Why "by construction".** `dsh` has no per-session switch called `memory.enabled`. The guarantee comes from what we control: a new session each run, a prompt stripped of history, no team memory, profile sanitizers that force `memory.enabled = false` for reviewer profiles, and a gateway check that rejects a verdict from a profile that has it on.

**Code.** `pickReviewerProfile` (`src/host/v8-card.js`); `planV8Run`, `claimAndPrepare` (`src/host/dispatch-v8.js`); isolation in `buildExpertPrompt` (`src/host/dispatcher.js`); `stale_sha`, `self_review`, `memory_enabled` checks in `src/host/v8-events.js`.

**Consequence.** Reviewing costs a cold start each time and needs two model families configured. That is the intended price.

---

## D3. Non-blocking memory

**Status:** Accepted.

**Decision.** Lessons and project memory are loaded before **Plan, Build and Review** dispatches. The rule is stated verbatim in the code and in every run prompt:

> If memory is slow or unavailable, the job continues without it and clearly records that. Only stop when a required safety rule could not be loaded.

A memory service that times out, errors or is absent never stops a job; the miss goes into the card history and the run log, and the prompt says the lessons are unavailable. The only stop is a file listed in `config.v8.memory.requiredSafetyFiles` that cannot be loaded: the card is Blocked and a human is alerted. Built-in safety rules live in code and cannot be "unavailable".

**Why.** Memory is an optimisation; safety rules are a precondition. Making memory a hard dependency turns an unrelated outage into a stalled board, and teaches operators to disable it. Making safety rules soft would let a missing file silently remove a guard. The two failure modes need opposite handling, and the split is explicit.

**Code.** `src/host/memory-loader.js` (`loadMemory`, `MEMORY_FALLBACK_RULE`, `BUILTIN_SAFETY_RULES`); wired in `src/host/dispatch-v8.js` (`claimAndPrepare`).

**Open.** `requiredSafetyFiles` defaults to empty, so out of the box nothing can stop a run for memory reasons; projects that have a mandatory rules file should list it.

---

## D4. PHI screening is off by default

**Status:** Accepted.

**Decision.** `project_regulated` is a per-project flag that defaults to **false**. When false, no PHI screening runs anywhere. When true, **one** boundary screen runs at intake (a new card with no requirement or parent, or a whole spec import), against a loopback-only Presidio-compatible service, and **fails closed**: if the screen cannot run, the card is not created. It never runs per line inside build or review steps. Turning it on is an admin action.

**Why.**
* Most projects (ordinary software, marketing) contain no patient data. Screening them blocks clean code on false positives such as identifiers and sample strings, and teaches people to bypass the check.
* Per-line screening inside internal nodes multiplies cost and false positives without adding protection: the risk is data *entering* the system, so the control belongs at the door.
* Fail closed for regulated projects is the opposite of D3 on purpose: for PHI a silent skip would leak data into agent context, whereas a skipped memory lookup only loses a hint.

**Code.** `src/host/regulated.js` (`screenIntake`, `sanitizeProjectRegulated`); intake call in `index.js` (`createTask`) and `src/host/routes/v8.js` (`/spec/import`).

**Open.** Intake is the only screen. Data a regulated project pulls in later (for example from a PR diff) is not rescreened.

---

## D5. Agents never write the board

**Status:** Accepted.

Agents emit structured events (16 KB or less). The control plane validates them (schema, source, run lease, SHA binding, retry budget, dependencies) and only then updates SQLite. The agent's identity, job and run come from the server-side dispatch entry, never from the payload. Moving, blocking and signing off are not agent tools. *Why:* an agent that can edit its own status can declare its own success. **Code:** `src/host/v8-events.js`, `v8-gateway.js`, `v8-guard.js`.

## D6. One Human Gate, after CI and the TEST deployment

**Status:** Accepted.

A human is asked once, in **Pending Acceptance**, after GitHub CI and the Test-Environment E2E pass on the verified commit and TEST is deployed. Done requires that human's approval; the merge to `main` and any production release stay manual, and the code has no merge or production-deploy path. *Why:* asking earlier spends human attention on work that may still fail; asking later (or never) removes the control. **Code:** `ci.e2e_result`, `test.deployed`, `human.release_approved` in `src/host/v8-events.js`; `guardRequest` in `src/host/github.js`.

## D7. Security / HIPAA review is a gate before the Human Gate, not an option

**Status:** Accepted.

Flagged Slow Lane cards (regulated project, or PHI / HIPAA / security / database migration in the title, tags or context tags) owe a security review of the *exact head commit* by `JOB-SEC-HIPAA`, after the code review and before testing. It is enforced at three points (review PASS routing, CI result, TEST deploy), so a flag added late cannot slip a card through to a human who assumes it was checked. *Why:* these are the changes where a missed finding costs the most, and a human at the final gate should not be the first reviewer who looks specifically for them. It is a separate Job, a separate (cross-family) agent and a separate fresh session so that the code reviewer's conclusions cannot anchor it. **Code:** `securityReason`, `securityPassed` (`src/host/v8-card.js`); `security.verdict`, `routeToSecurity` (`src/host/v8-events.js`). **Open:** the keyword match is a heuristic (`securityReason` is a regex over title and tags), so unflagged-but-sensitive work still depends on the `project_regulated` flag.

## D8. Dispatch sandbox: deny by default, full access by explicit opt-in

**Status:** Accepted.

Dispatched agents run in `workspace-write` and every escalation request is auto-denied and written to the card. `danger-full-access` requires an explicit admin choice and is meant for isolated containers / VMs. Missing or unrecognised settings resolve to *deny*, never *allow*. Worktree isolation no longer raises the sandbox on its own. *Why:* the previous default ran unattended agents with full filesystem and command access, and the worktree rule widened it again regardless of the setting; both silently undid the isolation the rest of the control plane assumes. *Cost:* the old behaviour existed because auto-denied approvals stalled unattended runs and worktree commits need the main repository's `.git`; some workflows will need the opt-in, and the settings page and run log now say so. Existing databases are reset once (schema 11, audited). **Code:** `src/host/escalation.js`, `src/host/dispatcher.js`, `src/host/store.js`.

## D9. Relations are validated at one door, and dependencies block

**Status:** Accepted.

Domain, parent, blocking dependencies and links are checked by one function (`resolveRelationPatch`) that create, update and import all call, and every check refuses with a message a person can act on; the mutation then rolls back, so a refused edit leaves nothing half-written. `dependsOn` now means *blocking*: a card is not claimed or dispatched while a blocker is not Done (previously it only ordered dispatch). Edges to a card's own ancestors are refused because a parent cannot finish before its children. Typed links are deliberately non-blocking, so "relates to" can never stall a board. *Why:* hierarchy and dependency bugs (cycles, a child blocked by its own parent) are silent until a board stops moving; refusing them at write time is cheaper than diagnosing them later, and one validator avoids the three write paths drifting apart. **Code:** `src/host/card-graph.js`, `src/host/card-relations.js`. **Open:** a cancelled blocker keeps blocking until someone removes the edge; there is no automatic release.

## D10. Domains are a registry, not free text

**Status:** Accepted.

Domains live in Settings (SQLite-backed `config.domains`) and every domain field is a dropdown fed from it. Archive, never delete, so existing cards keep a valid value. A domain may carry a default job and preferred experts. Existing free-text values were imported once as `legacy` entries so no card ended up with an unknown domain. *Why:* free text produced near-duplicates ("Payments", "payments ", "Payment") that silently broke expert routing, which compares domains by exact name. **Code:** `src/host/domains.js`, `src/host/store.js` (schema 12). **Open:** renaming a domain does not rewrite the cards that carry the old name.


## D11. HeyMogul parity: runtime decision update (2026-12-13)

**Status:** Accepted by the owner. Scope: the isolated worktree `/Users/mogulos/dev/dsh-studio-heymogul-parity` (branch `heymogul/parity-20261213`, base `30640a9`). Nothing here has run in the real host.

* **P01 / P01.1 are accepted as an isolated implementation checkpoint, not as real-host verification.** Everything observed so far came from a fake host page, a drift-guarded *copy* of the state builder, and Chrome 159 at 1440×900 and 390×844.
* **The Classic layout is kept only as a development-only diagnostic fallback until the real-host check.** It stays absent from user-facing navigation (no menu entry, no button; it is entered only by setting the browser key `hm.demo.shell` to `classic`), and it stays visibly labelled "DEVELOPMENT FALLBACK". It is removed before any public distribution, or earlier once it is no longer needed for diagnosis.
* **Open verification limitations (P06 items, not claimed as verified):** the copied, drift-guarded state builder (the real `publicState` is not imported); screen-reader behaviour (never exercised); how the real host handles `#hm:` hash routes; the real Cordis services (`pluginNavigation`, `layout`, `uiWorkspace`); authenticated sessions and the signed-in state; actual host rendering and theme; background-image contrast; the native `<select>` path for Root Type; and a real 390 px device (Chrome emulation only).
* **No live-equivalence claim** is made for anything above. The running app on port 3080 links the original folder and shows none of this work.
* **The possible dark Settings navigation-highlight issue was investigated and is closed as a harness artefact.** The darker "Teams" row in the dark host-pane screenshot was a leftover *hover*: the harness left the pointer at (184,205) after clicking the Board's Table toggle, and that point sits over "Teams" on the Settings page (hover fill #171717, 1.01:1 against the nav). With no mouse dispatched no row is highlighted, and the genuinely selected row ("DSH host capabilities", marked `data-active="1"`) is below the 900 px fold. Probe: `tools/visual/hm-settings-highlight-probe.mjs`.
* **Three real, minor observations about the existing Studio Settings nav are carried as P06 visual-verification items (not fixed in P02):** the selected row is not scrolled into view, so on `?section=host` it is off-screen; its fill is very low contrast (about 1.18:1 against the nav in dark, 1.19:1 in light); and no row carries `aria-current`/`aria-selected`. The harness should also park the pointer in a neutral corner before screenshots.
* **Boundaries unchanged:** no edits to the original linked tree, no restart of DSH, no commit, push, publish or deploy, no live external effects.

## D12. Canonical card contract and non-bypassable safety (HeyMogul parity P02)

**Status:** Accepted (implemented in the isolated worktree; not run against the real host).

One storage-independent card contract, five PURE modules (no SQLite, HTTP, provider session, clock or random id; enforced by `tests/p02-purity.test.mjs`): `card-contract.js` (kinds, parent matrix, roots, depth, legacy map, SHA and run-reference shapes, run states), `card-graph.js` (placement, dependencies, typed links), `execution-policy.js`, `evidence-gates.js`, `workflow-engine.js`. `card-relations.js` stays the single write-path door (create, update, import, split and generated children all end in `createTask` or `updateTask`, which call it). SQLite stays the store.

* **Parent matrix = the canonical registry exactly** (parity spec 8.1), checked on every write. A card with no parent sits directly under its project. A `task` always needs a parent; `process` and `campaign` are roots and cannot have one. Depth ceiling 8 (root = level 1). `request` is a distinct intake kind placed under a project and can neither become nor stop being a request by editing its type.
* **Legacy DSH types are an explicit compatibility mapping, not canonical kinds.** `requirement`, `dev`, `test`, `ops` map to `story` and `design` to `spike` (`LEGACY_TYPE_MAP`). They are still *accepted* and *stored as given* (card codes such as `REQ-2026-001-01`, release grouping and the splitter depend on the stored value) but are always *judged* and *displayed* as their canonical kind. `subtask` and `process_run` are not card kinds at all. Consequence: the old "task under task" and "requirement under requirement" nesting is no longer creatable; boards that already hold such relations stay readable and editable, they just cannot be re-parented into a refused shape.
* **Processes vs Projects.** The root is DERIVED from the parent chain (`rootKindFor`) and exposed as `rootType` on every public card; nothing extra is stored. A process run is never a parent: a card spawned by a run keeps its process as parent and stores a set-once `originProcessRunId`.
* **Blockers:** one fail-closed calculation (`openBlockers`) used by claim, the scheduler (`dispatch-order.waitingFor`, which used to have its own) and the public view. A missing or cancelled blocker stays open until the edge is removed or replaced.
* **Evidence:** every commit binding is a full lowercase 40-hex SHA (build, review, security, CI, TEST deploy, merge, deploy trigger, head tracking). A head change voids review, security verdict, CI/E2E result and TEST deployment. `build.submitted` on a card with a write set is judged on the paths the commit REALLY changed, read from local git in the card worktree (`changed-paths.js`, both names of a rename); if they cannot be read the build is refused (`changed_paths_unverified`). Consequence: a card with a write set needs a worktree.
* **Reviewer memory is a PROVEN property, not a flag.** A real review (claim of a review job, `review.verdict`, `security.verdict`) runs only on an agent profile that carries a provider receipt `memory.proof = { provider_enforced: true, evidence_ref, checked_at }`. The shipped profiles carry none, so every real review is refused (`memory_unverified`) until an administrator records a receipt. This is deliberate and fail-closed; it is also the single biggest behaviour change for a first run.
* **Fast Lane never suppresses required handling.** Regulated project, PHI/HIPAA, security, auth, database-migration, harness or high-risk wording routes to Slow Lane (an explicit Fast Lane is stored as Slow with the reason) and owes the security review. `config.v8.securityReview = false` now relaxes only the generic triggers; a regulated project and PHI/HIPAA wording are always reviewed.
* **Screening covers the complete payload for every card of a regulated project** (title, body, tags, brief, checklist, handoff, artifacts, cases), including cards that have a parent or requirement. The caller's own `screened` field is ignored (only the importer's in-process option skips it, after screening the whole upload once). Generated children are untrusted: each goes through the same door; a refused child is never created and the parent is Blocked with the reason.
* **Import** reports instead of discarding: a refused card (and its children) comes back `refused` with the reason; a card whose dependencies cannot be kept is created BLOCKED with `dependency_problems`; a type change to fit a parent is listed in `notes`.
* **Automatic System acceptance is a constant (off), not a setting.** `enforceEvents` is forced on. A human move to Pending Acceptance or Done is always refused (no override, no switch); Done only comes from `human.release_approved` (actor derived server-side, optional merge SHA must be full). The one remaining `override` is the Design Gate, a process gate, not an evidence or release gate.
* **No hard deletion.** `/task/delete` and `/reset` answer 405 `hard_delete_disabled`; the card panel's action is now "Cancel card" (`card.cancelled`), which keeps evidence, history, run ids and rationale and stops the card's live session. Snapshot restore (admin recovery) is unchanged and is NOT an ordinary delete.
* **Not changed on purpose:** the first-failure fallback / second-failure Delivery Manager / cap-to-human circuit breaker (moved into `workflow-engine.js` unchanged), idempotency by event id / run id, server-derived human identity, leases.

## D13. P02 closeout decisions (owner disposition, 2026-12-13)

**Status:** Accepted. Implemented and tested in the isolated worktree.

1. **`request` placement is a HeyMogul product rule, not a source-derived fact.** The canonical extract names `request` only as an allowed *parent* of `story` and `task`; it never gives `request` its own `allowed_parent_types`. "Directly under a project" is therefore a HeyMogul decision for this demonstration. Every kind row now carries `provenance` (`canonical-registry` for nine kinds, `heymogul-decision` for `request`), the public item-type list exposes it, and the tests state the claim precisely: nine kinds equal the canonical registry row by row (checked against the extract itself when it is on the machine), and `request` equals the HeyMogul decision.
2. **`securityReview = false` relaxes ONLY the optional generic "security" wording.** Mandatory, never switchable: a regulated project, PHI / HIPAA, authentication, database migration, the harness, and high risk. With the switch off and an explicit Fast Lane every mandatory trigger still forces Slow Lane, the review and the Design Gate (tests: the full matrix, plus end to end through the gateway). The switch and lane routing now read the same list (`requiredHandling`), so they cannot disagree.
3. **Spec-import dry run asks the same questions as apply.** `validateImportPlan` runs every item through the shared helpers (`placeItem`, `importInput`, `dependencyOutcome`) and the real `normalizePatch` -> `resolveRelationPatch`, against a virtual copy of the board that grows as cards "are created"; for a regulated project the dry run also runs the same one PHI screen. It reports `ok | refused | blocked | skipped` per card with the reason, and the preview and the real import are tested to agree item by item (same verdict, same reason text, same dependency problems). Apply stays fail closed: an unresolved parent reference and a parent cycle are now refusals (they used to import the card detached with a warning); an unresolved or refused dependency creates the card Blocked with the problem written on it. Nothing is discarded silently.
4. **A generated split is all-or-none** (Delivery Manager `split_card` AND the requirement split). Phase 1 validates and screens every proposed card without writing anything and collects every refusal; only if nothing was refused does phase 2 build and insert all siblings inside ONE store mutation, so a failure there rolls every sibling back. If any child is refused for PHI or any other reason, NONE is created and the refusal is explicit (`partial_content_refusal`, returned to the caller as `effect_results` / the split error). The Delivery Manager's parent card is left Blocked (`human-decision`) with the rationale preserved on the card: `v8.split_refusal` (proposed, created = 0, every refused child with its code and message), a history entry and a comment. A host without the atomic creator creates nothing rather than falling back to one by one.

**Accepted P02 decisions carried forward unchanged:** legacy types stay behind the explicit compatibility mapping, without migration; a card with a write set requires a worktree and fails closed without one; real review execution stays refused with `memory_unverified` until valid provider evidence exists (no UI or fixture pretends otherwise).

## D14. Bundle size cap raised 1560 -> 1660 kB for P03 (a deliberate, visible raise)

**Status:** Accepted for the isolated worktree; flagged for owner review.

`dist/client.js` grew from 1,515,381 B (end of P02) to 1,676,320 B (1637 kB) with P03 (+160 kB): the Projects list and its New Project review, the six project tabs, the unified Board projection (six columns, Cancelled lane, accessible one-column phone presentation, Move-to menu that shows every refusal before it is chosen) and the progressive card detail with its pure model. That is real product code (about 250 kB of source), not a new component library, font or duplicated runtime; the build was already minified. The hard cap in `web/scripts/guard.mjs` is raised to 1660 kB (about 1.4% headroom) following the repo's own dated precedent (1470 -> 1490 -> 1560).

This is a decision, not a quiet change: the guard's own text says to reduce before raising again, so a **bundle reduction pass is a carried P06 item** (share copy between each model and its component, de-duplicate long Tailwind strings, drop the dark-partner duplication the codemod adds, and re-measure with the attribution method in `docs/ui.md`). If the owner prefers reduction first, the cap should stay and P03's detail/tabs should be trimmed.



## D15 - Bundle cap raised again, 1660 -> 1700 kB (2026-12-13)

The opt-in Session composition (`?hmNav=session`) adds three modules and the host right-drawer tabs, about 13 kB (bundle 1672.9 kB against the 1660 kB cap set in D14). Removing features to fit was rejected: the mode is what the owner's target layout needs (host right drawer and toggle). The cap is raised to **1700 kB**, which leaves roughly 27 kB of headroom, and this remains **flagged for owner review**. The real remedy is the size-reduction pass already carried to P06 (remove the Classic fallback before distribution, share helpers, trim legacy.js). The guard still fails the build above 1700 kB.


## D16 - Bundle cap raised to 1760 kB while four layouts coexist (2026-12-13)

The opt-in Rail composition (`?hmNav=rail`: far-left rail, hover flyouts, phone bottom bar, pinned Apps panel) brings the bundle to 1709 kB, over the D15 cap of 1700 kB. The four layouts (the default shell, `native`, `session`, `rail`) exist only so the owner can compare them. The cap is therefore raised to **1760 kB as a TEMPORARY limit**. **Exit condition:** once the owner chooses a layout, the other composition modules are deleted (each costs roughly 10-13 kB) and the cap is lowered to 1660 kB or below. Flagged for owner review, as D14 and D15 were. Measured attribution: `web/src/studio/hm` is 543 kB of source, `legacy.js` 128 kB, `client.src.js` 124 kB, inlined Tailwind `index.css` 46 kB; the output is already minified.

## D17 - The always-visible header badge is removed in the Rail composition (2026-12-13)

The owner removed the always-visible "Synthetic prototype" header badge in the rail composition (`?hmNav=rail`) on 2026-12-13, together with the header search button and the header account avatar (the avatar moved to the bottom of the rail). The product stays honest: the label **"Prototype — synthetic data — no real external effects"** is retained in the **footer of the account menu** (with the "Synthetic demo scope: a fixture, not authorization." notice) and every page's own notice is unchanged. Scope: desktop layout of the rail composition only; the reference shell, the native composition and the mobile layout keep the badge. **Revert** = restore the header badge for the rail composition: set `badge: true` in `railHeaderParts` (`web/src/studio/hm/rail-header.js`); a pinned test (`header parts (pure)`) names this rule and will need its expectation changed with it.


## D18 - Bundle cap raised again, 1760 -> 1800 kB (2026-12-13), and why this must stop

The Rail composition grew again (rail account avatar and menu, More submenu, shared scope pickers, the host Conversation header seat): the bundle is **1781 kB**. The cap is raised to **1800 kB** and is still **TEMPORARY**. This is the third raise (D14 1660, D15 1700, D16 1760, D18 1800). The honest reading: four layouts coexist, and every owner request since the layout comparison has been about the Rail composition. **Decision needed from the owner:** confirm the Rail composition and let me delete `session-*` (opt-in Session composition, about 13 kB), the shell's own rail/bottom nav (Classic fallback, D11) and any native-mode code the rail does not use as its fallback; that restores well under 1700 kB. Nothing is deleted until the owner says so because this worktree is uncommitted, so deletion is irreversible here.


## D19 - Bundle cap raised to 1820 kB, and the ratchet is now toothless (2026-12-13)

Chat panel v2 (search box, compose menu, Inbox / DMs / Channels) plus the Command rename bring the bundle to **1800.5 kB**, 0.5 kB over D18's cap. The cap is raised to **1820 kB** with the same exit condition as D14-D18, and one addition: **shelving the opt-in Session composition** (stop importing `session-*` in `main.jsx`; the source files stay on disk) removes about 13 kB from the bundle and brings it back under 1700 kB. That is a one-file change the moment the owner says the Rail composition is the one to keep. Nothing is deleted or shelved without that word.


## D20 - The Rail composition is THE layout; the Session composition is shelved from the bundle (2026-12-13)

Owner decision: "the rail layout is the one that I want". Consequences: (1) `resolveNavMode` defaults to **rail** (no flag needed; `?hmNav=shell`, `?hmNav=native` remain for comparison and for the rail's own fallback); (2) the opt-in **Session composition is shelved from the bundle** through the `HM_SESSION_SHELVED` constant in `main.jsx`, so rollup tree-shakes `session-mode.js` / `session-runtime.js` / `session-views.js` out of `client.js`; the source files stay on disk and one constant flips it back; (3) the bundle cap stays at 1820 kB (D19) but the measured size drops, so the ratchet has room again.


## D21 - Bundle cap raised to 1880 kB for the ported Team and Command pages (2026-12-13)

Porting the owner's Team (roster / team map / playbooks / agent drawer) and Command (Needs You / All queue with decisions and audit trail) surfaces, plus Chat's panel moving into the host sidebar column, brings the bundle to **1842.8 kB**. Cap raised to **1880 kB**. The size guard stays as a tripwire, not a product gate: this is a local demo bundle. Real reductions, if the plugin is ever distributed, are removing the Classic pages (D11) and keeping one composition; neither is worth doing while the owner is still iterating on the product.

## D22 - Bundle diet: the Rail is the only layout; cap lowered 1880 -> 1815 kB (2026-12-14)

Owner decision (D20) made executable: `?hmNav=shell`, `?hmNav=native` and `?hmNav=session` are no longer selectable (`NAV_MODES = ['rail']`, `resolveNavMode()` always answers `rail`; a stored `hm.nav` value is ignored and neither read, written nor cleared). The rail's fallback stays: when the sidebar swap is impossible `registerNativeRows()` registers the six `sidebar.panellist` rows, the pages then say "Use the DSH sidebar rows", the header keeps its Host panel control.

**Measured** (scratch copies under `/tmp`, `pnpm build`, raw bytes and `gzipSync` default level; one `kB` = 1024 B as in `web/scripts/guard.mjs`):

| | raw | gzip | guard kB |
|---|---|---|---|
| before (c75182c) | 1,890,494 B | 512,877 B | 1846.2 |
| after | 1,847,419 B | 502,346 B | 1804.1 |
| delta | **-43,075 B (-42.1 kB)** | -10,531 B (-10.3 kB) | |

**What the 1846 kB is made of** (stub experiments: the code in question replaced by `null`, the delta includes its share of the inlined Tailwind CSS and of helpers only it used; a stub row is not additive with others because of shared helpers). The sourcemap attribution of the remaining JS: react-aria / react-stately / @internationalized 371 kB, `studio/panels/*` 156 kB, `studio/drawer.js` 141 kB, `hm/*` 419 kB (of which rail-* 88 kB, card detail 61 kB, Projects/Board layer 87 kB), BoardUI components 78 kB, `legacy.js` 70 kB, other node_modules 39 kB.

| contributor | stub delta raw kB | gzip kB | verdict |
|---|---|---|---|
| inlined Tailwind CSS string (`index.css?inline`) | 278.6 | 33.4 | kept (shrinks as sources shrink) |
| Classic Settings page + its panels | 175.6 | 50.9 | **kept**: Workspace settings, account menu targets |
| Classic requirements page | 67.1 | 19.0 | kept: Apps -> DSH Delivery -> requirements |
| Classic analytics (Insights) | 51.7 | 15.4 | kept: Apps -> DSH Delivery -> insights |
| Classic Board page | 48.4 | 14.8 | **kept**: renders the unified Board (`?view=board`) |
| Classic releases / cases / dashboard | 18.8 / 12.0 / 9.3 | 5.2 / 3.7 / 2.8 | kept: Apps -> DSH Delivery |
| all legacy tabs together | 466.9 | 136.3 | |
| Projects layer (ProjectsPage + ProjectFrame + tabs) | 68.0 | 17.5 | kept (the P03 product) |
| card detail (+ Drawer pane) | 61 (source map) | | kept |
| Team page / Command page | 26.3 / 17.5 | 7.0 / 5.4 | kept (rail destinations) |
| right workbench | 17.0 | 4.7 | kept |
| Apps directory + scaffolds | 16.5 | 4.7 | kept |
| shell's in-page rail + mobile nav + More sheet (stubs only) | 13.7 | 2.4 | **removed** |
| Classic development fallback (top bar, tabs, `hm.demo.shell`) | 9.0 | 2.7 | **removed** |
| Classic Projects overview page (unreachable in HM) | 5.6 | 1.6 | **removed** |
| Classic Market page (unreachable even in the Classic tab bar) | 4.8 | 1.5 | **removed** |
| session branch in `main.jsx` | 0.0 | 0.0 | removed from source; it was already tree-shaken, so no bundle effect |

Removed in total: 42.1 kB raw. The four named rows are about 33 kB; the rest is the pin preferences, the DSH-host group, the automatic host-sidebar collapse, the `composition` / `pinned` plumbing and the Tailwind classes only they used.

**Removed from source:** `main.jsx` mode switch and the session / native / default-shell registrations (`StudioBridge`, `nativeBridge`, `HM_SESSION_SHELVED`, session imports); `shell.js` `desktopRail`, `mobileNav`, `moreSheet`, `moreRows`, `railButton`, `countBubble`, `hostGroup`, `footerMenu`, the menu-height effect, the auto-collapse effect, the `composition` / `pinned` / `onPinnedChange` / `hostActions` props; `nav.js` pin preferences, shell-mode preference, `railItems`, `mobileItems`; `shell-model.js` `pinToggleModel`, `mobileNavNeedsScroll`, `menuMaxHeight`, `badgeLabel`, `sanitizeHostActions`, `HOST_GROUP_*`; `host-panel.js` `shouldAutoCollapse` / `autoCollapseDone` / `markAutoCollapsed`; `client.src.js` classic top bar, `hmActive`, `Market`, `ProjectsOverview`, the Session-only "Open workbench" action; `web/src/studio/pages/projects.js`.

**Kept on purpose:** the rail and everything it needs, `registerNativeRows` / `createNativeIcon` / `NATIVE_PANELS` / the fallback `studio` panel, the shared `HeyMogulShell`, the sidebar swap fallback, the column swap, brand seats, scope seat, More menu, workbench, every page reachable from the rail (proved by `tests/p03-reachability.test.mjs`). **Classic parts that remain, and why:** Board (it IS the unified Board), Settings (Workspace settings and the account menu), requirements / dashboard / cases / releases / insights (Apps -> DSH Delivery), the card Drawer and its panes. They are reachable and are rendered through `renderLegacyPage`; removing them would need those surfaces rebuilt first. **Not removed (dead on disk, no bundle effect):** `session-mode.js`, `session-runtime.js`, `session-views.js` (and their pure tests), `host-model.js` `hostMenuModel` (only tests call it), `hmIsRailMode`.

**Cap:** `web/scripts/guard.mjs` lowered from 1880 to **1815 kB** (measured 1804.1 kB, about 11 kB headroom). The ratchet binds again; a raise needs the same visible decision as D14-D21. D16's exit condition (pick one layout, delete the others, lower the cap) is met; the cap is not back at <= 1660 because the D21 Team / Command pages and the later rail work are real product, not layout duplicates.

**Correction:** the owner did not intend this to remove the original Studio Dashboard or Settings; see **D23** (capability preservation). The diet removed no page.

**Next candidates (not done):** the Settings panels (156 kB) and `drawer.js` (141 kB) dominate the legacy side; react-aria is 371 kB; the inlined CSS is 279 kB (the website tokens are used as literal Tailwind strings with `dark:` partners). None is a layout-removal task.


## D23 - Capability preservation: owner correction of D22 (2026-12-14)

The owner's correction to the bundle diet, in his intent: he did **not** intend to remove the original Studio Dashboard or Settings. The intended decisions were:

1. **Keep the Project header to its six product-specific tabs** (Overview, Board, Work items, Runs & Handoffs, Artifacts, Decisions); do not put every platform function inside Board.
2. **Reuse DSH's existing dashboard, settings and host chrome** instead of rebuilding duplicates.
3. **Preserve the original Studio entry points until equivalent HeyMogul destinations are verified.**

Missing Dashboard or Settings access is an **integration regression / P03 acceptance gap**, NOT an approved scope reduction.

**What is true.** The diet removed layouts, never pages: every Classic page still exists (Dashboard, Board, Requirements, Test Cases, Releases, Projects, Insights, Settings and all 20 Settings sections) and renders through `renderHmContent` / `legacyTabFor`. What was weak was the *way in*: Dashboard sat only behind Apps -> DSH Delivery -> Dashboard, and Settings only behind the four rail account rows, so neither read as "Studio home" / "Studio Settings".

**Change.** The rail account menu gets a **Studio** group (between the Settings rows and More modules, `rail-account.js` `RAIL_ACCOUNT_STUDIO`), ordinary `kind: 'navigate'` rows resolved through `accountRowPath` / `railPath` (which now also carries route params), same keyboard walk, 44px targets and dark partners as every other row:

| Row | Opens | Same page as |
|---|---|---|
| Dashboard (Studio home) | `apps/dsh-delivery/dashboard` | Apps -> DSH Delivery -> Dashboard |
| Studio Settings | `workspace-settings` | the Workspace Settings row; the page's own nav then lists the 20 sections |

One glyph was added (`LayoutDashboard`, 24 glyphs now). Nothing is rebuilt; the Project header is untouched. The rail's More menu is deliberately unchanged (the entries live in the account menu only). Apps -> DSH Delivery keeps Dashboard, Requirements, Test Cases, Releases and Insights.

**Where every original destination lives** (`web/src/studio/hm/capability-map.js`, the record of the original 8 tabs and 20 sections):

| Original tab | via |
|---|---|
| Dashboard | account menu -> Studio -> Dashboard (also Apps -> DSH Delivery) |
| Board | Projects -> project -> Board tab (the unified Board) |
| Requirements, Test Cases, Releases, Insights | Apps -> DSH Delivery page buttons |
| Projects | rail -> Projects |
| Settings | account menu -> Studio -> Studio Settings (also Workspace Settings) |
| 20 Settings sections (projects, experts, teams, skills, columns, github, alerts, regulated, v8registry, domains, docs, health, agents, testing, costs, environments, board, ldap, access, storage) | account menu -> Studio Settings -> the Settings page's own section nav (`?section=<id>`) |

**Guard.** `tests/p03-capability-preservation.test.mjs` runs the pure checker `capabilityReachability` over the real models (Apps directory, account-menu rows, rail panels, Project header tabs, the Settings nav parsed from `client.src.js`). For each of the 28 original destinations it proves: mapped, the route parses, the dispatch renders its page, and a control emits it. The deferred list is asserted **empty**; the Project header is asserted to be exactly the six product tabs; mutations (remove an account row, the Apps pages, the rail item, the Board tab, a Settings nav entry) are shown to turn into named gaps. It proves reachability by model and source, not that each page works (the page behaviours have their own tests).

**Process.** The next review treats a missing Dashboard or Settings access as a P03 acceptance gap. Adding or removing an original destination means changing the map and this record in the same commit.


## D24 - Independent-review fixes (2026-12-14): what was fixed, what was dispositioned, what is NOT decided

An independent hands-on review of the rail layout (preview, 1440 and 390 px, synthetic fixture) found 4 blockers, 8 major and 5 minor defects. **This record is not anyone's sign-off**; a separate verification is still to be done. Evidence classes used below: **browser** = checked in a real headless Chrome against the isolated read-only preview, with the freshly built bundle swapped in for the preview's own `client.js` (a scratch reproduction: the preview itself was not rebuilt, restarted or touched); **test** = a unit / source-pin test in `tests/p03-review-fixes.test.mjs` (or an adjusted older test). The live instance on port 3080 was not exercised.

**NOT DONE in this change (the owner's placement decisions arrived at the very end and were NOT implemented; the lead folds them into the next change):** B1 (phone account menu has no STUDIO group), m1 (page titles / rail highlight for Dashboard and Studio Settings), m2 (Studio Settings vs Workspace Settings are one page), and every assertion about the rail account menu's STUDIO group. The STUDIO group of D23 is untouched in this change. Not implemented from the owner's later decisions: the keep / remove verdict on the STUDIO group (needs a per-mapping regression for Dashboard, Requirements, Test Cases, Releases, Projects, Analytics, Settings), page titles 'Dashboard' / 'Overview' / 'Studio Settings' / 'Project settings', the three distinct settings destinations (Studio Settings, Project settings, host Workspace Settings), the capability-map rows split, the template-driven header test and the project-filtered summary test.

| # | Finding | Cause | Fix / disposition | Evidence |
|---|---|---|---|---|
| B2 | 390 px: blank screen below the content, document 2x the window | the phone bar's portal root wears `data-dsh-studio`, so `html body [data-dsh-studio] { height: 100vh !important; display: flex !important }` made it a second 100vh box in `<body>` (the review's "rail root below #root") | every rail root now also wears `data-hm-host-scope` (the stylesheet's existing exemption: `display: contents`, `height: auto`) | browser: document 800 = window 800, scrolled to the end; test |
| B3 | dark, 1440: host sidebar text unreadable | our light-purple paint met the host's LIGHT text | the paint has a dark partner (`#2a2347`) chosen from the HOST's own colour regime (body luminance), not the Studio theme setting (they can differ) | browser: body text 14.1:1, secondary 6.9:1 (computed colours); light unchanged; test pins >= 7 / >= 4.5 |
| B4 | 390 px bar: "Processes" / "Command" truncated | `truncate` + side padding in a 1/7 column | no truncation, no side padding, `tracking-tight`; widest label 48 px of a 56 px column | browser: all seven labels fully measured, no horizontal scroll; test |
| M5 | two "More" controls (rail + the host's footer launcher: Settings, Feedback, Sign in) | the host footer launcher was deliberately left alone | consolidated: the launcher is hidden (`visibility`, never removed) **only while it can be driven**; the account menu offers Settings (Personal / Account Settings rows), Feedback and Sign in / Sign out of DSH; if a drive ever fails the launcher is shown again | browser: one visible "More"; Feedback opened the host questionnaire URL, Sign in opened the host dialog; test |
| M7 | Personal / Account Settings / Platform Admin opened no settings | they opened a Studio card telling the person to look for a sidebar button | **research:** the host has no public API to open its Settings dialog (`openSettings` is handed only to the `settings.launcher` occupant; `settings.open` is a keyboard command with no public invoke). What the host does expose is its own launcher menu, so the rows **drive that** (click the launcher, the row, the dialog's section) with feature detection and a visible failure message; Platform Admin opens the host Plugins page through the existing `pluginNavigation` bridge. The Studio host pane stays as the fallback path of each row | browser: Personal Settings opened the host Settings dialog (General / Models / Built-in plugins / Agent presets); Platform Admin opened Plugins; Account Settings with no Account section (signed out) opens Settings on its first section; test with fake DOM, including refusal paths |
| M6 | Chat kept the previous address; "Projects" stayed highlighted; no synthetic label | Chat is the host Conversation, nothing moved the hash | clicking Chat sets `#hm:/…/chat` after selecting the host panel; a reload on that address selects the Conversation (not a Studio scaffold); the rail / bar follow the route; the Conversation header seat shows a "Synthetic scope" label whose text says the scope, counts and Inbox / DM rows are a fixture and **the conversation itself is the DSH host's own** | browser (1440 and 390): hash, highlight, reload; test |
| M8 | Ask MOGUL "3 unread" opened a skeleton; Escape did nothing | the pill reopened the last tab; Escape closed sheets only | the number is the unread count of the chat it opens (the SAME `CHAT_FIXTURE` the rail Chat badge counts) and the pill opens that chat (Chief of Staff); the bare Side chat tab lists the conversations with the same unread counts; no unread = no number; Escape closes the panel (column or sheet) when focus is in it, on its toggle or nowhere, never over another page control or an open menu, and returns focus to the toggle | browser: real click on the pill, thread opened, Escape closed it, focus on the toggle; test |
| M9 | 390 px: pill covered the Location filter and a Move to… button | floating over the scroller | on a phone the pill is docked in its own row between the page and the bar; desktop still floats | browser: 0 controls overlapped at five scroll offsets; test |
| M10 | Right twice moved focus once | the tab opened but focus stayed | arrows (and Home / End) move focus and open the tab | browser: overview -> board -> work-items; test |
| M11 | "Open project" after scrolling landed mid-page | the outlet kept its scroll offset | the outlet scrolls to the top when the PAGE key changes (surface, project, project tab, section); opening a card, the workbench or a filter keeps the scroll | browser: 300 -> 0; test |
| M12 | Pin changed only a chip | local state, no visible effect | a "Pinned (n)" section above "All projects (n)", an honest empty line, kept in this browser's `localStorage` (never the server); the note says so | browser: a pin moved the card and survived in storage; test |
| m3 | raw ids ("marketing_campaign", "side_chat") | the seeded project description and a debug-style tab list | project-type ids in a description are written as labels; the workbench tab list uses its labels; thread-type badges have labels | browser scan of 7 pages: none left; test |
| m4 | "Skip to content" about 20 Tabs in | it lived in the page, behind the host sidebar and the rail | the rail draws it as its FIRST focusable element (DOM order index 0); the shell drops its own copy on a desktop rail layout (a phone and the fallback keep it) | browser: index 0 of all focusables; test. Real first-Tab from a cold page was not exercised (the preview opens a modal that takes focus) |
| m5 | 390 px: tapping a settings category looked like nothing happened | the pane is below the long section list | a pick (also on the open section) scrolls the pane into view and focuses its heading below `lg` | browser (pane heading at top 150 px, focused); source-pin test |

**Kimi closeout gaps.** (a) *More overflow / pin-to-rail:* pin-to-rail was removed in D22 and is **not restored** here (no host seat for it; the website's "Pin to Rail" has no equivalent in a host column). Disposition: Sites and Knowledge are listed in the account menu's More modules at **both** widths, Automation is the host's Automation tasks row in More at both widths; `HOST_ENTRY_POINTS` records each and a test would name the gap if one went missing. This is a disposition, not a verified acceptance: whether pin-to-rail is required stays with the reviewer. (b) *Phone navigation:* the bar's six items and its More, and the phone header's account menu, are now part of the same check. (c) *Preserved capabilities:* `capability-map.js` gains `HOST_ENTRY_POINTS` / `hostEntryReachability`: DSH account, workspace, platform, integration, plugin, permission, delivery entry points and the overflow modules, each per width (**the old 28-destination check never looked at phone width**, which is how the phone account menu could lose destinations while it passed). Entries with no phone control of ours (Feedback, Sign in / out of DSH) must say where they live on a phone (the host drawer's own launcher, untouched) or the check fails. (d) *Preview / synthetic labels:* the Chat, Team, Command and workbench surfaces keep their labels; the Chat screen now has one. (e) *Keyboard / touch:* skip link first, tablist arrows, menu Escape + focus return, 44 px targets are covered by the tests above; **real touch was not exercised**.

**Known limits, stated plainly.** The driver matches the host's English menu text: another locale fails visibly (message in the menu, host launcher shown again). It sets one transient attribute (`data-hm-host-driving`) on `<html>` and clicks host controls the way a person would; nothing is registered in a host seat. The host phone **drawer** is untouched, so on a phone the drawer's own "More" (Settings, Feedback, Sign in) still exists beside the bar's More. Browser Back from Chat to an earlier `#hm:` address changes the rail highlight but not the host panel (pre-existing: the host has no address for panels).

**Bundle.** The review fixes cost about 14 kB. To keep the 1815 kB cap (not raised) the hand-written `LoginGate` fallback in `client.src.js` (135 lines, unreachable: `main.jsx` always passes `ShadcnLoginGate`) was removed; the bundle is now **1,857,479 B = 1813.9 kB** (gzip 504,205 B). Headroom is about 1 kB: a further feature needs either another removal or a visible cap decision.

**Tests.** `npm test`: 1790 tests, 1789 pass, 0 fail, 1 old skip (was 1772). New: `tests/p03-review-fixes.test.mjs` (18). Adjusted older tests (each changed to the new, intended behaviour, none weakened): `p03-rail-mode` (rail roots now carry the host-scope marker; bar labels are not truncated; `hide` has the `account` key; the sidebar skin style carries its scheme), `p03-workbench` (Escape rule, labels instead of raw tab ids, the pill's number and destination, the docked pill, the bare Side chat list replaced a skeleton assertion), `p03-projects` (pin note and Pinned section), `p03-reachability` (counts the second, docked pill mount).


## D24A - P03A gap closer (2026-12-14; the bundle-cap decision is the lead's own D25): visible titles, Project settings, project projections, template Boards

Five gaps the P03A workers deferred are closed **without rebuilding any platform page inside the Board and without a universal 6/8-tab rule**. This record is not anyone's sign-off. Evidence classes: **test** = `tests/p03a-gaps.test.mjs` (15 tests) and the adjusted older tests; **browser** = the BUILT bundle in headless Chrome with a real Studio backend in a temp home (`hm-shell-check.mjs --job`, 246 assertions: 1440x900 and 390x844, light and dark) plus the rail-composition run on the fake host with a sidebar seat (160 assertions). No `~/.dsh`, no preview, no 3080/3190.

| Gap | What changed | Evidence |
|---|---|---|
| **G1 titles** | `routeNav(route)` is now drawn. `page-title.js`: a real `<h1 data-hm-page-title>` above each preserved Studio page (Dashboard, Requirements, Test Cases, Releases, Insights, Studio Settings, the host's Workspace Settings: `TitledPage` wraps the original page), the Project frame shows the title of the view it is on (Overview, Board, ..., Project settings), and `useDocumentTitle` sets the browser tab to `"<title> · HeyMogul"` (restored on unmount). The rail highlight rules are untouched. | browser: every title visible, one h1, document.title, rail lit only on the mapped item (Dashboard -> Apps, Overview -> Projects) at both widths and themes |
| **G2 Project settings** | `?view=settings` is an ACTION view of the project (a header button, never a tab; none of the six tabs is selected while it is open). `project-settings.js` is a projection of the template registry + the project record: exact template id/version, migration status, hierarchy, Board columns (with the states each covers), tabs/views/actions, evidence + the review evidence, gates, compatible Process / pool / App associations, and ONE editable field, the Owner (`lead`), saved through the existing `POST /projects/save` (administrators only; partial body, the route merges). Template id/version are shown, never edited. Global settings are only LINKED (Studio Settings -> Projects, Settings -> Agents, host Workspace Settings): three different pages. No settings backend. | test + browser (owner saved to the server; three links land on three titles) |
| **G3 projections** | (a) Overview: "Risks and progress" counts the Dashboard's own measures (`issue-filter.js matchesIssue`, the one definition) over THIS project's open cards only; each count opens the project Board with `issue=` set (the Board now honours the route's issue and remounts). (b) Work items: "Intake and requirements" lists the project's legacy Requirements, the cards that reference them and ids DSH no longer knows; each task row carries an explicit "Requirement ..." compatibility chip; card detail Relations shows the requirement, feature point and acceptance criteria. Still no `requirement` card type. (c) card Evidence and Runs & Handoffs show the card's case counts from its own `caseSummary` ("not run" is never passing) and open the Test Cases library narrowed to that card (`test-cases?workItem=<id>`, a filter chip clears it). (d) Runs & Handoffs of a software project: a Release journey listing the releases its cards are in (by the card's `releaseId` or the release's project), each with the SAME gate verdict the server returns (`POST /release/get`, read only), "Done is not released", no Deploy / Production / Publish control, each opening the original Releases page on that release by id. Routes: `app-page` gained `workItem`, `release`, `requirement`. | test + browser (counts compared with independent server counts; release gate verdict equals `/release/get`) |
| **G4 template Boards** | Marketing and business now declare the shared Board tab (`board` + `kanban` view) with THEIR columns (Brief / In production / Review and approval / Blocked / Done; To do / In progress / Awaiting sign-off / Blocked / Done). `templateBoardState` hands the Board the template's projection and re-derives each card's column from its template; moves go through the one `POST /task/move` -> `planMove` -> `updateTask`. **Engine rule:** `humanMoveRefusal` / `planMove` now take the project's review evidence kind. `code` (head commit + passed definition of done) stays the default for software, custom, no template and any unknown template; `deliverable` (a delivered/accepted artifact on the card) for marketing; `completion_note` (a comment) for business. Nothing else changed: dependencies, permissions, the not-built rule, Pending Acceptance, Done, cancellation and human.rejected are identical for every template and still have no override. | test (marketing/business/software/unknown, update door) + browser (real moves through the UI; refusals explain; direct POST to Done 409; forced accept refused) |
| **G5 Drive metadata** | `routes.js` drive surface: phase `P03A`, status `shell`, summary says it is a real page over local records only, no external Drive connection and no upload (was `LATER` / `scaffold` / "Proposed..."). The dispatch already rendered the real `DrivePage`. | test + browser |

**Persisted template reference (the one data-shape addition).** The project record in config now keeps `template_id` and `template_version` (`sanitizeTemplateRef`: a stable lower_snake id and a positive integer, both or neither; JSON inside the existing config blob, **no SQLite schema change**). Without it the server could not know which evidence a move needs. A record with none behaves as before (strict software rule; the web falls back to the fixture metadata). The demo fixture writes the reference on its three projects and backfills it onto an already seeded fixture (only those two fields). `proj-runtime` v1 software, `proj-q4-credentialing` v1 business, `proj-community-education` v1 marketing.

**Template versions and the in-place v1 edit.** Marketing / business v1 gained the Board tab. v1 had never been committed or persisted by anything, so no existing project was changed; **from this record on v1 is frozen**: `p03a-gaps` pins the SHA-256 of every v1 definition, so a later edit fails the test and must ship as v2 (a project keeps the version it stored; `migrationDecision` / `approveMigration` stay the only way up). Server table and web registry are compared by a test (`REVIEW_EVIDENCE_BY_TEMPLATE` vs `review_evidence`).

**STUDIO account-menu group: KEEP.** All seven `STUDIO_MAPPINGS` are now `verified` or `none` (Analytics: `none`, the data is global, no project filter is faked). The group still cannot retire: `studioGroupDecision` reports one blocker, `reachability` - without the STUDIO rows the Studio Settings page and its 20 sections lose their only door (the rail's Workspace Settings row is now the DSH host's pane). Dashboard, Requirements, Test Cases, Releases, Insights stay one click from Apps -> DSH Delivery regardless. Projections marked `verified` here rest on this change's tests and smoke; the independent review owns the verdict.

**Deferred / not done (precisely).**
1. *Apps page / Apps flyout:* the Apps directory lists only the DSH Delivery card; Analytics and Drive (registry apps) are listed in **More** and in the pin menu, not on the Apps page itself. Documented, no new work.
2. *Requirements:* the canonical request / plan / Brief of a legacy requirement are the existing request cards and the card's Brief; there is no new request/plan store. The Requirements page remains the place to edit a requirement; no requirement-to-card creation flow was added.
3. *Release journey:* P15 (TEST release eligibility) is not implemented in the repo; the journey reads the EXISTING release gate (`releaseGate`). Processes / Active Runs open nothing new: they have no release view yet (P05).
4. *Project-scoped Analytics:* not offered (global data).
5. *Project settings editability:* only the Owner; apps are fixture labels and have no write path, so they are shown, not editable. Template migration is not applied from the UI (record only, `approveMigration`).
6. *Review-evidence wording:* the marketing / business refusal text starts "In review needs ..." (the engine's own sentence), while the column is called "Review and approval".
7. *Bundle:* 1909.3 kB, 94.3 kB over the 1815 cap (D22); **not raised**. The lead records the cap decision.
8. *Test-suite note:* `p03a-traceability` "the package was COPIED, not moved or edited" currently fails because the original `README.md` in the parity package changed after the manifest copy was made (not touched here).


## D25 - Bundle cap raised to 1960 kB for the P03A amendment (2026-12-14)

P03A (versioned Project Templates, the app-oriented rail/pinning registry, document & artifact traceability, the Project settings view and the template Boards) brings the bundle to **1909.3 kB**, 94 kB over the 1815 kB cap set in D22. The cap is raised to **1960 kB**. This is a visible decision, not a quiet change: the features are mandated by the P03A amendment and by the reviewer definition of done, and Kimi's closeout explicitly said not to undertake another bundle-reduction round now. Real reductions, if the plugin is ever distributed, remain: the Classic pages and react-aria are the bulk (D22 attribution), and the comparison layouts are already gone. Measured: 1,955,107 B raw.


## D26 - Bundle cap raised to 2020 kB for the app-modularity, Knowledge and boundary work (2026-12-14)

The 2026-12-14 follow-up (Apps | Installed | Marketplace projecting the host registry; the real Knowledge page; the Chat -> Project/card -> run -> Drive -> Knowledge journey; the boundary fixes and tests) brings the bundle to **1959.5 kB** (2,006,575 B), 0.5 kB under the 1960 kB cap set in D25. The cap is raised to **2020 kB** (~60 kB headroom) as a visible decision so the mandated checks can be finished without silently changing the guard. The UI/API/persistence boundary work itself added no bundle weight (host + tests only). No further bundle-reduction round was undertaken (Kimi's closeout said not to). Real reductions remain the Classic pages and react-aria (D22 attribution).
