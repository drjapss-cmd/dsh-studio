# Report for Kimmy — HeyMogul parity work since P03

**Date:** 2026-12-14
**Code in one line:** DSH plugin (`@marsken/dsh-studio`), branch `v8-english-github`, `/Users/mogulos/dev/dsh-studio`. Since the parity merge (`0b0f480`) there are three follow-ups: a styling commit by Andrew (`ddbc22e`), a change that moved plugin-added sidebar rows under the More menu (`c75182c`), and a measured **bundle diet** (`f2150e0`, decision D22: rail is now the only layout, dead Classic pages removed; bundle 1,890,494 → 1,847,419 bytes raw, −42 kB). The running instance on `100.75.182.38:3080` serves this code.

## Short version

P03 (Projects, the unified Board, card detail) is delivered and checkable. After it, the owner corrected the architecture: the HeyMogul layer must sit on the host's own shell rather than imitate it. That was built and then iterated with the owner: the rail layout became the one layout, the host sidebar was kept as the secondary column, the HeyMogul brand now takes the host's brand seats, the Chat panel opens inside the host column, and the Team and Command (ex-Inbox) surfaces were ported from the owner's website. Everything is committed and merged into the branch the live instance loads.

What is **not** real yet is the data behind the new pages: the roster, teams, playbooks and Command items are the website's sample data, labelled "synthetic fixture" on screen. A decision in Command changes that browser-local fixture only; no board record, release or deployment is touched.

## What was done, in order

### 1. P03 — Projects, Board, card detail (delivered)

- **Projects**: list with filters and per-project tabs (Overview, Board, Work items, Runs & Handoffs, Artifacts, Decisions), created from the P02 canonical card contract.
- **Unified Board**: one projection with the six HeyMogul columns (Backlog, Ready, In progress, In review, Blocked, Done) mapped explicitly to canonical states, Kanban | Table, Root Type filter, a separate Cancelled lane excluded from active counts. "Board Done is not approved, merged, deployed or released" is stated on screen. Invalid moves explain the blocker and change nothing (server returns 409; the UI shows the reason).
- **Card detail**: progressive sections (Summary, Brief, Relations, Context, Execution, Evidence, Advanced), dependency and typed-link controls, Review Owner, read-only control-plane fields.
- **Shared fixtures and states**: the synthetic fixture (3 projects, 23 cards, `task-14` In review, `task-15` blocked, `task-16` waiting, `task-11` cancelled), plus loading / empty / blocked / stale-plan / denied / error states.

### 2. P02 closeout (the four items required before P03)

1. Request placement under `pm_project` recorded as a HeyMogul decision, not derived from source.
2. `securityReview=false` now relaxes only the optional generic "security" trigger; every specific trigger stays mandatory.
3. Spec-import dry run runs the same placement and relationship validation as apply; apply stays fail-closed.
4. Generated splits are all-or-none: any refused child creates none, with an explicit partial-content refusal and the parent Blocked with the rationale kept.

### 3. Independent review and real-host testing

- A different model family reviewed P03 and raised 5 issues (move ordering, a status change skipping the evidence rule, a race on `/task/move` without an optimistic lock, missing dry-run card codes, non-resumable seed). All fixed, each with a regression test.
- The build was then checked in a **real DSH host** (isolated profile, synthetic data): about 20 layout/truthfulness defects the fake host hid were found and fixed (shell height, tab band, drawer overflow, phone controls, crowding, duplicated content, etc.).

### 4. Architecture correction — host-native composition

The owner asked that the DSH host shell be the foundation and that we stop recreating its chrome. What was built:

- **Rail layout** (`?hmNav=rail`, now the default): a 64 px HeyMogul rail at the far left, the host's own sidebar beside it as the secondary, collapsible column. It wraps the shipped sidebar component and keeps all its behaviour (New Session, workspaces, sessions, collapse). No second navigation system.
- **Hover = peek flyout, click = panel**: the peek state machine (with the website's 180 ms grace, sticky peeks, popper guard) and the pin store were ported from the owner's website as tested pure modules.
- **Chat panel in the column**: clicking Chat replaces the host's Workspaces/session list with the Chat panel — Sessions | Roster, a real search filter, a "+" compose menu (New chat, Agent, Add section, Add channel, Channel coordination, Templates, Import), an Inbox block (Approvals, Starred, @Mentions, Assigned to me), DMs and Channels.
- **Brand**: the HeyMogul mark and name occupy the host's own `sidebar.brand.mark` / `sidebar.brand.name` seats (priority −1, disposed with the plugin so the DeepSeek brand returns). When the column is collapsed the brand moves into the header; when open the header carries no logo. One pure function decides this.
- **Header tidy**: route pill, search button, avatar and the "Synthetic prototype" badge removed in rail composition (the synthetic sentence stays in the account menu and page notices); workspace and location dropdowns stay on every screen, including the host's Chat screen, and never show raw ids.
- **More menu**: Plugins and Automation tasks moved under the rail's More button with a Plugins submenu (Browse other plugins / Create your plugin); the host's own Plugins, Automation tasks and More rows are hidden when the menu can offer them.
- **Right workbench**: the owner's right panel ported — Inspector, Side chat, Start here tabs, toggle with a tab-count badge, Ask MOGUL pill, a sheet below 1100 px. Everything not connected says so.
- **Scope / safety of the swap**: the rail and the column panel both feature-detect the host seats; if a future host update changes them, one warning is logged, the host is left untouched, and the hover flyout keeps working.

### 5. Team and Command ported from the owner's website

- **Team**: Departments & Roster / Team Map / Playbooks tabs, pinned team list, member and agent rows, Chat 1-on-1 (opens the right workbench on a side chat) and Details (agent drawer: Details / Library / Computer).
- **Command** (renamed from Inbox; route `/inbox` unchanged): Needs You / All queue with counts, cards with area and source chips, times and summaries, Dismiss and Approve, inline audit trail; only a human actor can decide, and the decision is stored in the browser as fixture state with the reason shown.
- **Wording sweep**: the destination is called Command everywhere a person reads it (Help, buttons, prompts); phase names are left alone.

### 6. Merge and delivery

- All work was committed as `0b0f480` and fast-forwarded into `v8-english-github`, the branch the live instance loads. No data migration: the changes are additive fields on the same store.
- The owner added one styling commit (`ddbc22e`, light-purple host sidebar footer toolbar).

## Correction (2026-12-14)

The bundle diet (D22) was read as having removed the original Studio Dashboard and Settings. It did not, and the owner did not intend that (D23). The corrected facts:

- **The original Studio Dashboard and Settings remain reachable.** Rail account menu -> **Studio -> Dashboard** and **Studio Settings** (two new rows); also Apps -> DSH Delivery -> Dashboard / Requirements / Test Cases / Releases / Insights, and the Workspace Settings rows. The Project header still has exactly its six product tabs; no platform function was moved into Board.
- **A capability-preservation check now guards every original Studio destination**: the 8 top-level tabs and the 20 Settings sections are recorded in `web/src/studio/hm/capability-map.js` and proven mapped, parseable, rendered by the page dispatch and emitted by a real control in `tests/p03-capability-preservation.test.mjs`. The deferred list is empty.
- **The next review treats missing Dashboard or Settings access as a P03 acceptance gap**, not as an approved scope reduction.

## Numbers

| Measure | Value |
|---|---|
| Tests | 1772 total: 1771 pass, 0 fail, 1 old skip (after the D22 diet and D23 capability-preservation work) |
| Mutation checks | 66 P02/P03 mutants, 20 host-native mutants: 0 survivors (two equivalent ones documented) |
| Host capability audit | 95/95 checks pass |
| Bundle | 1805 kB after the D22 diet (was 1842 kB); build cap lowered to 1815 kB |

## Left undone (stated plainly)

1. **The data behind Team and Command is sample data.** Not DSH agents, people or records. The next real step is backing the roster with the host's agent presets and workspaces, and the Command queue with real cards.
2. **Chat's compose menu is mostly disabled**: Add section, Add channel, Channel coordination, Templates and Import have no chat backend; Agent needs an agent preset. @Mentions and Assigned to me are not connected. Channels says "No channels yet".
3. **The right workbench is a faithful port with sample content** (Inspector's screen/browser/data/files are labelled samples; Side chat's replies are marked sample). No real browser, no model.
4. **The "Create your plugin" menu action has not been clicked end-to-end** (it would start a real host session).
5. **Host-internal seams**: the rail sits beside the host sidebar by swapping two shipped slot entries (`sidebar` and `sidebar.workspaces`). It works on the installed host version and falls back safely, but a host update could require revisiting it. A native seat upstream would remove the risk.
6. **Bundle size**: the cap was raised four times (D14–D21) while four layouts coexisted; the opt-in Session layout is now shelved from the bundle to claw some back. If the plugin is ever distributed, the Classic pages and the comparison layouts should go.
7. **Not exercised**: real providers, GitHub, CI or any external service — by design, this was all synthetic and local.
8. **Smaller UI items known**: the Ask MOGUL pill overlaps the bottom of the Team pinned list at 390 px; the phone bottom bar truncates "Processes"; the phone More menu and dark theme were not re-checked after the last round.
9. **P04–P06 of the parity spec** (real Chat/Inbox data, real Team backing, hardening) were not in scope for the prompts received so far.

## Two things that went wrong, on the record

- **One command touched the real store early on.** I ran `dsh web --help` once from an ordinary shell to read CLI options; it booted the real profile and rewrote the real Studio store (revision 47→48, one seed timestamp, `null` defaults added to 3 cards; no content change). Disclosed at the time; the live instance and profile were otherwise never touched except as below.
- **A scheduled restart did not run.** A detached restart of the live host, scheduled for after a reply, was killed when the turn ended. Nothing restarted; the merged code is picked up on browser refresh. A script for a deliberate restart is at `/Users/mogulos/dev/live-restart-20261213.sh` and is run by hand.

## Where to look

- `docs/HOST-NATIVE-COMPOSITION.md` — the architecture (rail, brand seats, column panel, workbench, fallbacks).
- `docs/SITE-MAP-FROM-WEBSITE.md` — how the owner's website is built and what was ported.
- `docs/DECISIONS.md` — D11–D23 (the decisions above, including the bundle cap raises, the bundle diet D22 and its capability-preservation correction D23).
- `docs/P02-REPORT.md` — the P02 contract report.
- Code: `web/src/studio/hm/` (the HeyMogul layer), `client.src.js`, `web/src/main.jsx`, `src/host/` (contracts and board logic), `tests/`.
- Source export for a reader that cannot browse the repo: `/Users/mogulos/dev/heymogul-parity-export-20261214/` (`SOURCE-INDEX.md`, `heymogul-layer-0b0f480.tar.gz`, `dsh-studio-0b0f480-full.tar.gz`).
