# P01 — Preserve and reproduce the HeyMogul shell in DSH

You are working in the owner-selected authoritative DSH implementation root established by P00. Implement only the application shell, navigation, visual parity, and route scaffolding described here. Do not implement the canonical card engine, provider calls, integrations, deployments, or unrelated screens in this prompt.

## Required inputs

- P00 result and the exact implementation root supplied by the owner
- `/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/GEMINI-PROMPTS.md`
- `/Users/mogulos/mogul-os/.kimi-work/heymogul-screen-prototype-20261211/README.md`
- Existing DSH `AGENTS.md`

The current HeyMogul prototype is the visual authority. Do not modify that prototype. DSH is the implementation target.

Owner amendment 2026-12-14: the separate top-level **Team** destination is superseded by Chat Spaces plus **Settings → Agents** and contextual Agent Routing. P04 applies this navigation correction if P01 has already run; P06 verifies that no agent administration or routing capability was lost. See parity specification §16. Do not redo P01 solely for this amendment.

## Non-negotiable design decision

Bring DSH up to the current HeyMogul look and feel. Do not substitute DSH styling or navigation for HeyMogul, and do not remove existing DSH behavior needed by later prompts.

Preserve the current HeyMogul:

- Left rail, hierarchy, spacing, typography, colors, icons, badges, cards, dialogs, drawers, and responsive conventions
- Inbox, Chat, Projects, Process/Processes, Team, Apps, and More
- Projects and Processes as distinct main-sidebar destinations; More → Sites, Knowledge and pin-to-rail behavior without merging those destinations
- Account/workspace/location context and ordinary HeyMogul login model
- `Prototype — synthetic data — no real external effects` badge wherever simulation could be mistaken for real
- Development-only Preview state presentation

Do not add a separate DSH or agent login.

## Implement

1. Create the HeyMogul-style shell around the DSH demonstration without creating a second backend or project/card/run store.
2. Implement the canonical route patterns listed in the parity specification §5.
3. Keep **Projects** (`pm_project`) and **Processes** (`process`) as separate main-sidebar destinations over one unified work-item backend. Do not merge them into one sidebar destination and do not add Routines as a top-level destination.
4. Keep one unified DSH Board with **Kanban | Table** and a **Root Type** filter. Projects and Processes may open filtered projections of that Board, but must not receive separate board backends.
5. Add safe route scaffolding for surfaces assigned to later prompts. A scaffold must state its exact implementation phase and must not imply working execution.
6. Implement More overflow and pin-to-rail using local demo preferences only, while preserving distinct Projects and Processes destinations.
7. Preserve fixture-driven badge counts; do not hardcode badges independently of the underlying Inbox/Chat fixtures.
8. Add a single demo navigation/scope configuration for synthetic account/workspace/location values. These values are fixtures, not authorization.
9. Ensure every visible control has a declared local result or an explicit disabled reason.

## Explicit exclusions

- No DSH-style replacement Settings navigation
- No second login
- No removal of Chat, Inbox, Processes, Projects, Sites, Knowledge, Team, or Apps
- No real OAuth, provider, MCP, database, GitHub, Jenkins, deployment, scheduler, or external-message action
- No wholesale replacement of the DSH domain or persistence layer in this prompt
- No commit, merge, reset, branch switch, or Production action unless separately authorized by the owner

## Responsive and accessibility checks

At desktop and 390 px:

- Navigation remains usable and current scope remains understandable
- Overflow/pin interactions work by keyboard and touch
- Focus, accessible names, contrast, non-color labels, reduced motion, and 44 px-class targets are preserved
- No navigation item overlaps the synthetic-data badge or primary content

## Required return

Report:

- Files changed and why
- Routes added or mapped
- Existing DSH entry points preserved during migration
- Desktop and 390 px checks actually performed
- Any visual difference from the HeyMogul reference that remains
- Tests run and their exact result
- `RESULT: P01 COMPLETE` only if all navigation is present and no required menu item was lost
