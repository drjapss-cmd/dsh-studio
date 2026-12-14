# P00 — Baseline and provenance reconciliation

You are working on Andrew’s single-tenant DSH → HeyMogul demonstration. This is a **read-only reconnaissance prompt**. Do not change product source, configuration, cards, databases, dependencies, branches, or running services.

## Read first

1. `/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md`
2. `/Users/mogulos/mogul-os/.kimi-work/deepseek-board-review-20261213/dsh-studio/AGENTS.md`
3. `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/README.md`

Evidence copy:

- `/Users/mogulos/mogul-os/.kimi-work/deepseek-board-review-20261213/dsh-studio/`

Original candidate tree:

- `/Users/mogulos/dev/dsh-studio`

The copied evidence tree is not the implementation target.

## Known baseline

The audit copy was branch `v8-english-github`, HEAD `cdf5644c94359448dacb1eeffa05f280877d5079`, with modified `src/host/domain.js` and untracked `src/host/card-graph.js` and `src/host/domains.js`. The running app previously showed `Domains 5`, while the copied source did not wire the corresponding Settings experience. This is unresolved source/runtime drift, not proof that either tree is current.

## Task

Establish one authoritative implementation baseline without destroying existing work:

1. Inspect the original candidate tree’s branch, HEAD, status, modified files, and untracked files.
2. Compare its load-bearing source files with the audit copy. Report same/different/unknown rather than assuming equality.
3. Identify how the running app is served and which source/built bundle it uses, using observation-only inspection.
4. Determine whether the running bundle contains the Domains and card-relation behavior described in recent completion notes.
5. Identify existing test/build commands from package metadata; do not run them in this prompt.
6. Identify the safest owner-selected worktree or branch for later prompts. Do not create, switch, reset, commit, merge, or deploy anything.
7. List every unresolved provenance question that could invalidate later implementation.

## Required return

Return one concise report with:

- Original branch, HEAD, and working-tree status
- Audit-copy comparison result
- Running source/bundle identification and evidence
- Recommended authoritative implementation root
- Existing uncommitted work that must be preserved
- Source/runtime differences
- Unknowns and exact evidence needed to close them
- `RESULT: READY FOR P01` only if an authoritative root is established; otherwise `RESULT: BLOCKED — <reason>`

Do not claim deployed-bundle equivalence from filenames or UI labels alone. Later prompts require the owner to supply the resolved implementation root and P00 result.
