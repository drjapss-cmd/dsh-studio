# P02 report: canonical card contract and non-bypassable safety

**RESULT: P02 COMPLETE**

Worktree `/Users/mogulos/dev/dsh-studio-heymogul-parity`, branch `heymogul/parity-20261213`, base `30640a92954c5fd52e5e2b555f4e7b5803e2a7c1`.
Nothing is committed (HEAD is still the base, 0 commits ahead). The original linked tree `/Users/mogulos/dev/dsh-studio` was never edited; its profile link,
profile files and the two `dsh web` processes (PIDs 20387, 58989 on port 3080) were compared against the snapshot taken before the worktree existed and are
unchanged. The only difference is the new worktree and branch reference that `git worktree add` itself creates.

**Scope of every claim below:** everything was run locally in the isolated worktree (Node tests, a throw-away copy of the repo for mutation checks, a local
git repo in a temp dir, and a headless Chrome against a fake host page). Nothing ran against the real DSH host, a real provider, GitHub, a webhook, a
migration or any deployment.

---

## 1. Modules and boundaries

Five **pure** modules (no SQLite, HTTP, provider session, clock or random id), plus one deliberately impure helper:

| File | Lines | Responsibility |
|---|---:|---|
| `src/host/card-contract.js` | 130 | The 10 canonical kinds and the parent matrix, root kinds, depth ceiling 8, the explicit legacy-type map, the five typed link kinds, the 40-hex SHA and run-reference shapes, the run-state vocabulary |
| `src/host/card-graph.js` | 363 | Placement (unknown / self / cycle / disallowed parent, depth, cross-root and cross-project, request immutability), blocking dependencies, typed links, the one fail-closed `openBlockers`, root derivation |
| `src/host/execution-policy.js` | 170 | Risk, required handling, lane routing, the security-review rule, the full-payload intake-screen text, automatic System acceptance as a constant (off) |
| `src/host/evidence-gates.js` | 134 | Strict SHA bindings, head-movement invalidation, write-set check, builder/reviewer separation, reviewer provider-memory proof |
| `src/host/workflow-engine.js` | 71 | The eight columns and the HeyMogul Board projection over them, the circuit breaker, the human-move rules |
| `src/host/changed-paths.js` (impure) | 39 | Reads what a commit really changed from local git in the card worktree (`--no-renames`, so both names of a rename appear). Never the network, never writes |

Purity is enforced by `tests/p02-purity.test.mjs`: a static scan (the import closure is exactly these files plus `v8-contract.js`, no built-in, no I/O or
time token, with negative controls on the scanner itself) and a dynamic run with `Date.now`, `Math.random`, `fetch`, timers and `performance.now` all
replaced by trapping stubs.

`v8-card.js` (570 → ~450 lines) now re-exports the moved functions, so every existing import keeps working. Its export set was compared before and after:
36 names, none lost. `card-relations.js` stays the single write-path door. `docs/DECISIONS.md` D12 records the decisions; `AGENTS.md` lists the new modules.
Ratchets hold: `index.js` 2455 lines (< 2700), every host file < 2000 (largest: `executor.js` 1982, `tools.js` 1978).

## 2. Every write path and the validators it reaches

| Write path | Route to the validators |
|---|---|
| Create over HTTP (`/task/create`) | `createTask` → `resolveRelationPatch` → `checkPlacement` / `checkDependencies` / `checkLinks` |
| Create from an agent tool | `tools.js` → `host.createTask` (same function) |
| Update (`/task/update`, `studio_task_update`) | `updateTask` → `resolveRelationPatch`, whenever the parent, type, project or a declared root changes |
| Requirement split | `split.js` → `createTask` |
| Spec import | `applyImport` → `createTask` per card; refused cards (and their children) are reported, not dropped |
| Generated children (Delivery Manager split) | `create_children` effect → `createTask` per child |
| Automatic bug from a failed case | `autoBugFromCase` → `createTask` |

A structural test confirms `state.tasks.unshift(` exists only in `index.js` and that every other creator goes through `createTask`.
The scheduler (`dispatch-order.waitingFor`) now calls the same `openBlockers` as the claim path; it used to carry its own copy.

## 3. Safety behaviour that changed

1. **Hierarchy = the canonical registry exactly** (spec 8.1). A card with no parent sits directly under its project; `task` always needs a parent;
   `process` and `campaign` are roots with no parent; `request` is a distinct intake kind under a project and can neither become nor stop being a request by
   editing its type; `process_run` and `subtask` are not card kinds. Legacy DSH types (`requirement`, `dev`, `test`, `ops` → `story`, `design` → `spike`) are
   accepted through an explicit map, stored as given, and judged and displayed as their canonical kind.
2. **Root type is derived, not stored.** `rootType` (pm_project / process / campaign) is computed from the parent chain and exposed on every public card, so
   the P01 Processes projection now reads real data. A process run is never a parent; a card spawned by a run keeps its process as parent and stores a
   set-once `originProcessRunId`.
3. **Blockers are fail-closed:** a missing or cancelled blocker stays open until the edge is removed or replaced.
4. **Fast cannot bypass required handling.** Regulated project, PHI/HIPAA, security, auth, database-migration, harness or high-risk wording forces Slow Lane
   even over an explicit Fast Lane (stored as Slow with the reason) and owes the security review. `config.v8.securityReview = false` now relaxes only the
   generic triggers; a regulated project and PHI/HIPAA wording are always reviewed. *(This last point goes slightly beyond the written prompt: see section 7.)*
5. **Strict commit bindings.** Every head, review, security, CI, TEST-deploy, merge and deploy-trigger SHA must be a full lowercase 40-hex string. A
   malformed head from GitHub sync is never recorded and the card says why.
6. **Head movement voids review, security verdict, CI/E2E result and the TEST deployment receipt**, and sends a reviewed card back to review.
7. **Write set is judged on the paths git reports** for the commit, plus anything the builder admits to. If the real paths cannot be read, the build is
   refused (`changed_paths_unverified`).
8. **Reviewer provider memory must be proven.** A real review (claim of a review job, `review.verdict`, `security.verdict`) runs only on an agent profile
   carrying a provider receipt `memory.proof = { provider_enforced: true, evidence_ref, checked_at }`. Prompt text or a config flag is not proof.
9. **Screening covers the complete payload** (title, body, tags, brief, checklist, handoff, artifacts, cases) for every card of a regulated project, including
   cards with a parent or requirement. A `screened` field in the request is ignored; only the importer's in-process option skips it, after screening the whole
   upload once. Generated children are untrusted: a refused child is never created and the parent is Blocked with the reason.
10. **Automatic System acceptance is a constant (off), not a setting**; `enforceEvents` is forced on.
11. **No override past the Human Gate.** A human move to Pending Acceptance or Done is always refused; Done only comes from `human.release_approved`
    (actor derived server-side, optional merge SHA must be full). The one remaining `override` is the Design Gate, a process gate.
12. **No hard deletion.** `/task/delete` and `/reset` answer 405 `hard_delete_disabled`. The card panel's action is now "Cancel card" (`card.cancelled`):
    evidence, history, run ids and rationale are kept, a cancelled card never moves again, and its live session is stopped.
13. **Preserved unchanged:** first-failure fallback/revise, second-failure Delivery Manager, cap → blocked/human; idempotency by event id / run id;
    server-derived human identity; run leases.

## 4. Web changes (small, to keep the forms honest)

`card-fields.js` / `dialogs/new-task.js`: the form now judges a legacy parent card by its canonical kind (as the server does), says "choose a parent card" for a
kind that always needs one, and no longer blocks requirement-free kinds. `drawer.js` / `labels.js`: "Delete card" became "Cancel card" with cancel
semantics. The bundle was rebuilt (`client.js` = `dist/client.js`, 1,515,381 bytes, sha256 prefix `43f9036851398b92`) and the browser harness re-run.

## 5. Tests, and where each of the 14 required groups lives

| # | Required test | Where |
|---:|---|---|
| 1 | every allowed and forbidden parent combination | `p02-canonical-card-contract` "1." (all 110 kind × parent combinations against the table, roots, request, frozen kinds, run-as-parent) |
| 2 | self-parent, parent cycle, excess depth | "2." (distinct codes; ceiling 8; root = level 1) |
| 3 | dependency cycle, unknown / cancelled blocker, replacement | "3." (direct and transitive cycle; cancelled stays open; edge replacement; claim path = scheduler) |
| 4 | five typed links + self / duplicate / invalid | "4." |
| 5 | create / update / split / import invoke the same validators | `p02-write-paths` (5): same refusal text on every door, plus the structural guard |
| 6 | Fast cannot bypass security/PHI review | "6." (eight triggers, the admin-switch rule, end to end through the gateway) and `v8-hardening` |
| 7 | full-payload screening; generated-child refusal | `p02-write-paths` (7): PHI hidden in each field, with a parent, `screened:true` ignored, fail closed, non-regulated never screened; refused children block the parent |
| 8 | short / uppercase / malformed / stale SHAs | "8." (19 malformed shapes, every event that carries a SHA, stale head, GitHub-sync head) plus `github-integration` |
| 9 | changed paths outside the write set | "9." plus `p02-write-paths` (9), including a **real local git repo** (renames list both names) |
| 10 | head movement invalidates prior evidence | "10." (review, security, CI/E2E, TEST deployment, card returns to review) |
| 11 | same-family review rejected; unverified memory fails closed | "11." plus `p02-write-paths` (11b), including a dispatcher test: with no receipt **no review session starts** |
| 12 | automatic System acceptance rejected | "12." (constant, sanitizer, runner writes nothing) plus `gates.test` |
| 13 | hard delete unavailable; cancel preserves evidence | `p02-write-paths` (13), `p02-cancel-route`, `v8-events` |
| 14 | duplicate / concurrent events | `p02-write-paths` (14): two concurrent claims → one winner and one lease; replays change nothing; ten concurrent heartbeats |

### Exact commands and results (final run)

```
npm test
  tests 1373, suites 6, pass 1372, fail 0, cancelled 0, skipped 1, todo 0     (the 1 skip pre-dates P02)

node --test tests/p02-canonical-card-contract.test.mjs tests/p02-purity.test.mjs \
            tests/p02-write-paths.test.mjs tests/p02-cancel-route.test.mjs
  tests 53, pass 53, fail 0, skipped 0, todo 0
  (29 + 3 + 19 + 2)

node tools/visual/hm-shell-check.mjs --out /tmp/hm-p02
  27 checks (C01-C28, no C20), 921 assertions, all pass, exit 0
  bundle 1,515,381 B, Chrome 159, state builder = a drift-guarded COPY, not the real publicState
```

### Mutation check

44 deliberate mutants were applied one at a time to a throw-away copy of the repo (abbreviated/uppercase SHAs accepted; Fast Lane suppressing review; a human
moving a card to Done/Accept; cancelled blocker not open; dependency/parent cycle undetected; depth ceiling off; same-family review allowed; write-set trusting
the builder; reviewer proof skipped; screening only title + body; `screened` trusted from input; hard delete and `/reset` restored; import dropping refusals;
cancel not stopping the session; rename hiding the old path; and others). **All 44 were caught; none survived.**

### Failures hit along the way (and fixed)

* My first extraction cut `sanitizeV8Card` and neighbours out of `v8-card.js`, so about 40 test files failed to import. I restored the file and redid the move
  by function name; the export set is identical (36 / 36).
* `autoBugFromCase` parented the new bug to the failing card. The canonical matrix forbids a bug under a story or task, so a failed case on a story would have
  opened no bug at all. It now links `discovered_from` and parents only where a bug may legally sit. Found by reading all `createTask` callers, then locked
  by a regression test that fails if either part is reverted.
* The cancel route replied 500 *after* committing, because `getDispatcher` was never injected into the v8 routes. Found by the integration tests; fixed and covered
  at route level with a dispatcher spy.
* The agent create tool still told agents to "attach a bug to the card it was found on". The description now states the real placements.
* A throw-away probe script left two temp directories; removed (guarded by name). No stray Chrome or test processes of mine remain, and port 3080 is still held
  only by the original PIDs.

## 6. Source-derived vs runtime-unknown

**Source-derived and tested locally:** everything in sections 1-5.

**Runtime-unknown / not verified:**
* The real DSH host, real Cordis services, a real provider, GitHub, webhooks and TEST deployment were never touched. Reviewer provider memory cannot be proven
  disabled in this environment, which is exactly why real reviews now refuse until a receipt is recorded.
* The browser harness (fake host page, copied state builder, React dev build, Chrome 159 at 390 px emulation) is not live-equivalence evidence.
* How a real database that already holds old relations behaves on first load. Existing relations are not rewritten; they stay readable and editable, but
  cannot be re-parented into a refused shape. No migration was run.
* Screen-reader behaviour, authenticated sessions and the real `#hm:` route handling remain open (carried from P01.1).

## 7. Judgement calls you should confirm

1. **`securityReview = false` is narrower than before.** It no longer switches off review for PHI/HIPAA wording or a regulated project. The prompt says
   explicit Fast cannot suppress required handling; I applied the same reasoning to the admin switch.
2. **Reviews are blocked on a first run.** The shipped agent profiles carry no provider receipt, so every real review is refused (`memory_unverified`) until
   an administrator records one. There is no UI for recording a receipt yet.
3. **Legacy types are mapped, not removed.** `requirement`/`dev`/`test`/`ops` → story, `design` → spike. Old "task under task" and "requirement under
   requirement" nesting can no longer be created. If you would rather migrate stored values instead of mapping, that is a separate decision.
4. **`request` placement is an assumption.** It is absent from the canonical registry extract, so I placed it under a project (it is accepted as a parent of
   `story` and `task`, as the spec table says).
5. **A card with a write set needs a worktree**, or its build is refused as unverifiable.
6. **`/reset` and snapshot restore.** `/reset` (wipe the board) now answers 405. Snapshot restore, an admin recovery tool, is unchanged and is not an ordinary delete.

## 8. Known limitations (not done, not hidden)

* The spec-import **dry run** does not yet pre-check placement; only the apply step reports refusals.
* A split in which one feature point carries PHI creates the clean cards and refuses the dirty one (not changed).
* `campaign` roots are validated, but the HeyMogul Root Type filter offers only Projects and Processes, so campaign cards currently show under Projects.
* Cancelled cards are kept but are not yet shown specially on the Board (P03 territory).
* Short-SHA matching in the code-diff lookup and the coding-record check is unchanged, because those are lookups, not evidence bindings.
* The Classic layout remains the labelled development-only fallback you asked me to keep until the real-host check.

## 9. Stop point

Nothing from P03 has been started. The package's `prompts/P03-PROJECTS-BOARD-AND-CARD-DETAIL.md` has not been read.
