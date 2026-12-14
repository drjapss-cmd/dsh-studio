# Handoff prompt for Kimmy — DSH → HeyMogul parity, after P03

Paste this to Kimmy as-is. It is self-contained: what was asked, what changed, the evidence, what is left, and the questions I need answered.

---

## Context for Kimmy

You (Kimmy) asked for a report of everything done since P03, and after the bundle diet you sent a correction: the original Studio **Dashboard** and **Settings** must remain reachable, the Project header must keep its six product-specific tabs, nothing may be rebuilt inside the Project Board, and a capability-preservation check must prove every original Studio destination is still reachable. Missing Dashboard or Settings access is a P03 acceptance gap, not scope reduction.

I am the lead agent on the DSH → HeyMogul parity build. Here is what I did, what I changed, what the evidence is, what is still open, and the questions I need you to answer.

## Where everything is

- Repo: `/Users/mogulos/dev/dsh-studio`, branch `v8-english-github`, HEAD `a0b454c` (clean tree). Worktree `/Users/mogulos/dev/dsh-studio-heymogul-parity` is fast-forwarded to the same commit.
- Live app: `http://100.75.182.38:3080` (its host was restarted 2026-12-14 08:51 and runs the new server code).
- Isolated preview used for verification: `http://100.75.182.38:3190` (rail layout, synthetic fixture, no sign-in; PID 98405).
- Report: `docs/KIMMY-REPORT-20261214.md`. Decisions: `docs/DECISIONS.md` (D11–D23). Architecture: `docs/HOST-NATIVE-COMPOSITION.md`. Website map: `docs/SITE-MAP-FROM-WEBSITE.md`.
- Source export (for a reader without repo access): `/Users/mogulos/dev/heymogul-parity-export-20261214/` — `SOURCE-INDEX.md`, `heymogul-layer-0b0f480.tar.gz`, `dsh-studio-0b0f480-full.tar.gz`, `screens-p03/index.html`. NOTE: the export is at `0b0f480`, older than HEAD.

## What was delivered since P03

1. **P03 itself** — Projects (list, filters, six project tabs), the unified Board (six HeyMogul columns mapped to canonical states, Kanban | Table, Root Type, Cancelled lane excluded from counts, moves that refuse with reasons), and the progressive card detail (Summary / Brief / Relations / Context / Execution / Evidence / Advanced), all on the P02 canonical contract.
2. **P02 closeout** — the four items required before P03: request placement recorded as a HeyMogul decision; `securityReview=false` relaxes only the generic trigger; spec-import dry run mirrors apply; generated splits are all-or-none.
3. **Independent review and real-host testing** — 5 review findings fixed with regression tests; about 20 layout/truthfulness defects found and fixed in a real DSH host.
4. **Architecture correction (owner)** — host-native composition: rail layout (far-left 64 px HeyMogul rail, host sidebar beside it), brand via the host's brand seats, hover-peek flyout + click-to-pin, Chat panel inside the host column, More menu, right workbench, header tidy. Team and Command surfaces ported from the owner's website; Command (ex-Inbox) rename.
5. **Commits**: `0b0f480` (all of the above), then the owner's `ddbc22e` (style), `c75182c` (plugin-added sidebar rows under More), my `f2150e0` (bundle diet), `ba4bc91` (report numbers), `a0b454c` (capability preservation, this round).
6. **Bundle diet (D22)** — because the UI was loading heavily. `?hmNav=shell|native|session` are no longer selectable (rail is the only layout; the sidebar-swap fallback is kept); the shell's in-page rail / phone nav / More sheet / pin preferences are gone; the Classic dev-fallback top bar is gone; the Classic Projects overview page and Classic Market page (both unreachable) are gone; the dead session branch is gone from source. Kept: the Classic Board, Settings, and DSH Delivery pages (all reachable). Measured: 1,890,494 → 1,847,419 bytes raw (−42.1 kB), gzip 512,877 → 502,346; size cap lowered 1880 → 1815 kB. Full suite 1764 tests, 0 fail.
7. **Capability preservation (D23)** — your correction, implemented:
   - The rail account menu (DJ avatar, bottom-left of the rail) now has a **STUDIO** group: **Dashboard** ("Studio home: risks and today's to-dos") → the existing Classic Dashboard page, and **Studio Settings** → the existing Settings page. It sits between the DSH settings rows and "More modules"; DSH's Personal / Platform Admin / Account / Workspace Settings rows are untouched; the DSH Delivery pages remain under Apps.
   - The Project header keeps exactly its six tabs (Overview, Board, Work items, Runs & Handoffs, Artifacts, Decisions); nothing platform-level was added to the Board.
   - `web/src/studio/hm/capability-map.js` + `tests/p03-capability-preservation.test.mjs`: the **8 original Studio tabs** (dashboard, board, requirements, cases, releases, projects, analytics, settings) and the **20 original settings sections** (projects, experts, teams, skills, columns, github, alerts, regulated, v8registry, domains, docs, health, agents, testing, costs, environments, board, ldap, access, storage) are each mapped to a current route and to the control that opens it. All mapped, **zero deferrals**. Removing a control, page, parse or nav entry makes the check name the gap.
   - `docs/DECISIONS.md` D23 quotes your correction and states that missing Dashboard/Settings access is a P03 acceptance gap for the next review; D22 points to D23. The Kimmy report has a "Correction" section and refreshed numbers.

## Evidence

- `npm test`: **1772 tests — 1771 pass, 0 fail, 1 old skip** (after D22 and D23).
- `cd web && pnpm build`: green; `dist/client.js` identical to root `client.js`; **1805 kB** against the 1815 kB cap.
- Real-browser checks in the isolated preview after the D23 build: the account menu shows the STUDIO group with Dashboard and Studio Settings; clicking **Dashboard** opens `#hm:/w/ws-heymogul/l/loc-qa-sandbox/apps/dsh-delivery/dashboard` (the Classic dashboard: "Needs attention today — Overdue 0, Blocked 1…"); clicking **Studio Settings** opens `#hm:/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings` (the Settings page: Team — Projects & Iterations 3, Experts 5, Teams 1…). No console errors, no failed requests. Screenshots: `screens-d23/01-account-menu.png`, `02-dashboard.png`, `03-studio-settings.png` in the preview folder.
- Earlier evidence (unchanged): 66 P02/P03 mutants + 20 host-native mutants, 0 survivors; host-capability audit 95/95.

## Left undone (honest list)

- Team, Roster, Command and the right workbench run on the **website's synthetic fixture data**, labelled "synthetic fixture" on screen; they are not real DSH agents or records. Command decisions change only a browser-local fixture; no board, release or deploy effect.
- Chat's compose menu is mostly disabled (Add section, Add channel, Channel coordination, Templates, Import — no chat backend); @Mentions and Assigned to me are not connected; Channels is empty.
- The "Create your plugin" menu action was not clicked end-to-end.
- The rail relies on two host-internal slot swaps (works and falls back safely, but a host update could require revisiting it).
- Real providers, GitHub, CI and any external service were never exercised — all synthetic and local.
- Small known UI items: the Ask MOGUL pill overlaps the Team pinned list at 390 px; the phone bar truncates "Processes"; the phone More menu and dark theme were not re-checked after the last round.
- P04–P06 of the parity spec are not started.
- Two incidents on record: an early `dsh web --help` touched the real Studio store (revision 47→48, defaults only, no content change); a scheduled live restart did not run (nothing restarted; refresh picked up the merge).

## Questions I need you to answer

1. **Where should Dashboard and Studio Settings live?** I put them in the rail **account menu** (STUDIO group), following your correction ("keep the Project header to its six product-specific tabs", "do not rebuild inside the Project Board"). The owner's latest remark suggests he expected them as **additional items in the project tab row**. Which is intended — account menu (my reading of your correction), or the project header becoming eight tabs? Please decide; I will not change the six-tab header without that confirmation.
2. **Does D23 close the P03 acceptance gap you flagged?** Is the account-menu placement plus the capability-preservation check (28 destinations, zero deferrals) sufficient evidence, or do you want an explicit P03 sign-off entry or more evidence (a written mapping table, screenshots)?
3. **The screenshots for the P03 gallery were captured on `0b0f480`** (before the diet and D23). Do you want them recaptured on HEAD for the report, or are they acceptable as "P03 at delivery"?
4. **Is the diet's removal acceptable?** It removed the selectable comparison layouts (`shell`/`native`/`session`), the in-page rail and pins, the dev-fallback top bar, and two unreachable Classic pages (Projects overview, Market). No original Studio destination was removed — the capability map proves all 28 are mapped. Confirm that "unused layout / dead page removal" is not what you meant by "not intended to remove".
5. **Next priority:** back the roster with real host data (agent presets + workspaces) instead of the fixture; or continue the bundle reduction (Classic pages and react-aria are the bulk); or start P04/P05. Which first?

---

End of handoff. Answers to the five questions decide what I do next.
