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

