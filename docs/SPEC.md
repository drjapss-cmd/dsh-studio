# SPEC.md — dsh-studio Control Plane Adaptation (v8 Spec)

## Extended TOC (Mental Map — Load Only Relevant § Slice Per Job)
- **§1. Localization & UI Scope:** Translate `web/` and `src/host/` Chinese labels to English; keep Kanban, Requirements, Test Cases, and Context Inspector (`SPEC.md#§1`).
- **§2. GitHub & Alert Integrations:** Replace GitLab/Feishu in `src/host/integrations.js` with GitHub PR/Actions (`head_commit_sha`) and webhook alerts (`SPEC.md#§2`).
- **§3. Card Schema & Nesting:** Add `parent_card_id` (Software Requirements & Marketing Subtasks), `current_job_id`, `execution_lane`, `card_goal`, `dod_gate`, and `context_index_ref` (`SPEC.md#§3`).
- **§4. Expandable Jobs & Dynamic Mounting:** Decouple Agent/Model profiles (primary + fallback) from Jobs (3–5 tools, `max_context_pct <= 50%`) in `dispatcher.js` (`SPEC.md#§4`).
- **§5. Circuit Breaker & Post-E2E Human Gate:** Enforce `retry_count < 3` (1st fail -> fallback/revise; 2nd fail -> `JOB-DELIVERY-MGR`), toggleable Design Gate, and single Human Gate post-Test E2E (`SPEC.md#§5`).
- **§6. Project-Level PHI Isolation:** Default `project_regulated = false` (skip PHI screen on clean code/marketing); run single boundary check only on regulated projects (`SPEC.md#§6`).

**Schema status:** §3 (card schema), §4 (Jobs / Agent profile registry) and §6 (`project_regulated`) are **PENDING final HeyMogul alignment**; §1, §2 and §5 are behavioural and implemented. Rationale for the rules is in `docs/DECISIONS.md`.

---

## §1. Localization & UI Scope
- Extract and translate all Chinese UI strings in `web/` and default column/role names in `src/host/` to English.
- Preserve the 4 core views: Kanban Board (with Design Gate toggle), Requirements (conversational PRD intake + Open Questions), Test Cases (executable shell/HTTP/type gates), and Context & Token Inspector.

## §2. GitHub & Alert Integrations
- In `src/host/integrations.js`, remove GitLab and Feishu clients.
- Wire GitHub branch/PR creation, GitHub Actions CI polling, and `head_commit_sha` binding (read-only/draft-PR token; branch protection blocks agent self-merge).
- Add generic webhook alerts for `Waiting for Human` (post-Test E2E), `Blocked`, and `JOB-DELIVERY-MGR` escalations.

## §3. Card Schema & Nesting
> **Status: PENDING final HeyMogul alignment.** The field names, enums and defaults in this section reflect the v8 workbook as implemented today (see `docs/V8.md` and `src/host/v8-contract.js` / `v8-card.js`). They are not final until the HeyMogul schema review is complete; expect renames.
- Extend SQLite (`src/host/store.js`) and `src/host/domain.js` with: `parent_card_id`, `current_job_id`, `execution_lane` (`Fast Lane` | `Slow Lane`), `card_goal`, `acceptance_criteria`, `dod_gate`, `context_index_ref`, `context_tags`, and `project_regulated` (default `false`).
- Validate every board-update event payload (`<= 16 KB`) in `src/host/routes/` before writing.

## §4. Expandable Jobs & Dynamic Mounting
> **Status: PENDING final HeyMogul alignment.** The field names, enums and defaults in this section reflect the v8 workbook as implemented today (see `docs/V8.md` and `src/host/v8-contract.js` / `v8-card.js`). They are not final until the HeyMogul schema review is complete; expect renames.
- In `src/host/dispatcher.js`, mount only the 3–5 tools, skill prompt, and `context_index_ref` slice defined for `current_job_id` (never load all skills/tools at once).
- Enforce `memory.enabled = false` on all Review/QA jobs.
- Before Plan, Build, and Review runs, attempt to load lessons/memory; if slow or unavailable, log the miss and continue unless a required safety rule failed to load.

## §5. Circuit Breaker & Post-E2E Human Gate
- Track `retry_count` per card. On 1st failure/rejection (`retry_count = 1`), switch to the Agent's fallback model or emit `/revise` with numbered fixes.
- On 2nd failure (`retry_count = 2`), flip `current_job_id` to `JOB-DELIVERY-MGR` to clarify the brief or split the card instead of waking a human.
- Keep the Design Gate off by default for low/medium-risk cards; enforce the single Human Gate after GitHub CI + Test-Environment E2E pass.

## §6. Project-Level PHI Isolation
> **Status: PENDING final HeyMogul alignment.** The field names, enums and defaults in this section reflect the v8 workbook as implemented today (see `docs/V8.md` and `src/host/v8-contract.js` / `v8-card.js`). They are not final until the HeyMogul schema review is complete; expect renames.
- Default `project_regulated = false` so software and marketing projects skip Presidio/PHI screening.
- When `project_regulated = true`, run a single boundary PHI check at intake (never per-line inside internal build/review nodes).
