# Spec import (.md / .zip)

Turn a structured Markdown spec into board cards. Open it from **Requirements → Import Spec**, the **Board toolbar → Import Spec**, **+ New → Import spec**, or the command palette (**Import spec (.md / .zip)**).

Flow: choose one file → the dialog runs a **dry run** (`POST /spec/import` with `dryRun: true`) and shows a preview table → **Import N cards** runs the same request with `dryRun: false`. Nothing is written until you click it.

* Accepted files: `.md`, `.markdown`, `.txt`, or a `.zip` (every `.md` inside is read). Up to about 1.4 MB.
* At most 60 cards per import; extra cards are dropped with a warning.
* **No model is selected at import.** Each card's Job, Lane, Agent and primary / fallback model are resolved from the Job / Agent registry.

## Front matter (optional)

A `---` block at the very top supplies defaults for every card in the file. A card's own field always wins.

```markdown
---
domain: Software
priority: P2
epic: EP-7
---
```

## Cards

A card is a heading that starts with one of these words followed by `:` or `-`, or a card id:

```
## Card: Add coupon stacking
## Task: …   ## Feature: …   ## Bug: …   ## Subtask: …
## Requirement: …   ## Story: …   ## Research: …   ## Marketing: …
## FEAT-102 - Add coupon stacking        (key = FEAT-102: capital letters, dash, number)
```

Imported cards get the HeyMogul item types: Feature → `feature`, Story → `story`, Epic → `epic`, Task / Subtask / Requirement / Subtask / Marketing → `task`, Bug → `bug`, Research / Spike → `spike`. A child keeps its type when its parent may hold it (see `docs/V8.md` §3a), otherwise it takes the type that fits under that parent.

The word picks the work type unless `work_type` is given (Feature/Story → Feature, Bug, Task, Subtask, Research, Marketing, Requirement → Requirement / Subtask). A file with **no** card headings is imported as **one card**, titled by its first heading (or the file name), with its prose as the goal.

A card's **key** (used by `parent` and `depends_on`) is the id in an id-style heading such as `## FEAT-102 - Title`; otherwise it is generated (`c1`, `c2`, … per file). Avoid id prefixes that are also type words (`CARD-`, `TASK-`, `STORY-`, `BUG-`, …): the importer reads those as a typed heading and the number ends up in the title.

### Fields

`- key: value` lines directly under the heading (before the first `###` section). Keys are case-insensitive; spaces and dashes act as underscores.

| Field | Meaning |
| --- | --- |
| `work_type` | Feature, Bug, Task, Subtask, Research, Marketing, Requirement / Subtask |
| `domain` | A domain from **Settings → Domains** (case-insensitive; stored under its canonical name). An unknown or archived domain is not invented: the card is imported without a domain and the preview says so. No `domain` line = `Software` when that domain exists |
| `priority` | `P0`–`P3` (P0 urgent, P1 normal, P2/P3 relaxed; bugs also get a severity) |
| `parent` | Another card's id or title in the same file, or an existing card code/id |
| `epic`, `initiative`, `wave`, `release` | Grouping ids |
| `lane` | `Fast Lane` or `Slow Lane` (default: the Job's lane) |
| `job` | A Job id from the registry (unknown → chosen from the registry, with a warning) |
| `context_index_ref` | `file.md#§anchor`; default is `<file>#§<slug of the title>` |
| `context_tags` | Comma-separated tags |
| `depends_on` | Comma-separated card keys or codes: **blocking** dependencies (linked after all cards exist). A self-edge, a cycle or an edge to an ancestor is dropped with a warning and the card is still created |
| `estimate` | Estimated minutes |
| `status` | `historical` or `archived` marks the card historical (see below) |

### Goal, deliverables, acceptance criteria, boundaries

* Goal: a `**Goal:** …` line (or `- goal: …`), or a `### Goal` section. In a single-card file the leading prose is used.
* `### Deliverables`, `### Acceptance Criteria` — bullet (or numbered) lists; `[ ]` checkboxes are stripped.
* `### Boundaries` — a list of `Always: …`, `Ask: …`, `Never: …` lines.

### Sub-cards

A card heading nested deeper than another card heading is a **sub-card** whose parent is the enclosing card (`##` card → `###` sub-card). Section headings (Goal, Deliverables, …) are not cards.

## Zip files

Every `.md` file in the archive is parsed independently. Card keys are scoped per file, and `context_index_ref` defaults use each file's own name.

## Where a card starts

| Situation | Column |
| --- | --- |
| Design Gate **OFF** (default), brief complete | Pending Development |
| Design Gate **ON**, brief complete | Pending Clarification |
| Brief incomplete (no goal, no acceptance criteria, or no Always / Never boundary) | Pending Clarification, always |
| High-risk card (schema / auth / production / billing) with the Gate off | Pending Clarification, always |
| Historical / archived | Done |

The preview's *Why* column states the reason for each card.

## Historical cards and ignored fields

Run and proof fields — `run_id`, `claimed_at`, `evidence_ref`, `reviewed_by`, `revision_count` — are **ignored** (with a warning) unless the card is historical: `status: historical|archived` on the card, or the dialog's **Mark all as historical / archived** checkbox. Historical cards import as Done with those fields kept and a passed DoD gate.

## Re-importing

Each card gets an import key derived from file name, parent title and title. Importing the same spec again **skips** cards that already exist (shown as *duplicate*). Tick **Import duplicates anyway** to create them again.

## Complete example

```markdown
---
domain: Software
priority: P1
epic: EP-12
---

# Checkout improvements

## FEAT-201 - Coupon stacking
- work_type: Feature
- priority: P0
- initiative: Q1-Growth
- wave: W2
- release: 2026.03
- lane: Slow Lane
- job: BUILD
- context_index_ref: checkout.md#§coupon-stacking
- context_tags: checkout, promotions
- depends_on: FEAT-199
- estimate: 240

**Goal:** Shoppers can apply up to three compatible coupons to one order and see the combined discount before paying.

### Deliverables
- Pricing service change with unit tests
- Updated checkout summary UI
- Release note entry

### Acceptance Criteria
- Two compatible coupons reduce the total by the sum of their discounts
- An incompatible coupon is rejected with a clear message
- The order total never goes below zero

### Boundaries
- Always: keep prices in integer cents
- Ask: before changing the coupon table schema
- Never: log full coupon codes

### Card: Coupon stacking copy
- work_type: Subtask
- priority: P2

**Goal:** Error and summary messages for stacked coupons are approved by Support.

### Acceptance Criteria
- Every new message appears in the string catalogue
- Support signs off the wording

### Boundaries
- Always: use the existing tone guide
- Never: promise refunds

## Bug: Wrong total after removing a coupon
- priority: P1
- status: historical
- run_id: run-8842
- evidence_ref: https://example.com/pr/1234
- reviewed_by: Dana
- revision_count: 1

**Goal:** Removing a coupon recalculates the total.

### Acceptance Criteria
- Total equals the pre-coupon price after removal

### Boundaries
- Always: add a regression test
```

Result with the Design Gate off: *Coupon stacking* → Pending Development; its sub-card *Coupon stacking copy* → Pending Development, child of it (the `###` card heading nests under the `##` one); the historical bug → Done, with `run_id`, `evidence_ref`, `reviewed_by` and `revision_count` kept. Without `status: historical` those four fields would be ignored and warned about.
