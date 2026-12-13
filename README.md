# DSH Studio — English / GitHub fork (v8 control plane)

> **Status: draft.** The schema sections of [`docs/SPEC.md`](docs/SPEC.md) are marked *pending final HeyMogul alignment*; behaviour described here is what the code does today.

DSH Studio is a plugin for DeepSeek Harness (`dsh`). It adds a **Requirements & Delivery Workspace** to the web GUI: a board where AI agents plan, build, review and test cards, and **you** make the one decision that matters, after CI and a TEST deployment have passed.

* Agents never write the board. They emit validated events; the control plane moves cards.
* Reviewers run in a fresh, memory-off, cross-model-family session, bound to the exact commit they reviewed.
* A circuit breaker (`retry_count < 3`) hands a twice-failed card to a Delivery Manager before it ever wakes a human.
* It never merges to a protected branch and never deploys to production.

Details: [`docs/V8.md`](docs/V8.md) (operator guide) · [`docs/DECISIONS.md`](docs/DECISIONS.md) (why it works this way) · [`docs/spec-import.md`](docs/spec-import.md) (Markdown/ZIP importer) · [`AGENTS.md`](AGENTS.md) (contributor rules) · [`docs/compatibility.md`](docs/compatibility.md) (host interfaces we depend on) · [`docs/manual.md`](docs/manual.md) (legacy manual, partly Chinese).

## Requirements

* Node.js >= 22 (uses `node:sqlite` and `node:test`), pnpm, `dsh` >= 0.2.2-rc.1.
* A GitHub repository and a **fine-grained token** with Contents (write), Pull requests (write), Checks (read) and Commit statuses (write), plus **Actions (write)** only if you use the `workflow_dispatch` TEST deployment. Grant **no** merge/admin permission.
* An LLM gateway for the agents (OpenRouter, Aiberm, or any OpenAI-compatible router; see below).

## Install

```bash
git clone <this repo> && cd dsh-studio
npm test                                              # node:test + node:sqlite suite
cd web && pnpm install --frozen-lockfile && pnpm build && cd ..   # regenerates dist/client.js and client.js (never hand-edit)

dsh plugin --profile web add link:/absolute/path/to/dsh-studio
dsh web --dump-config | grep dsh-studio               # must print the @marsken/dsh-studio row
dsh --profile web                                      # start the web GUI, open "Requirements & Delivery Workspace"
```

`link:` points at your checkout, so later UI changes need only `cd web && pnpm build` and a page refresh; host (`src/host/`) changes need a `dsh` restart. To remove it: `dsh plugin --profile web remove @marsken/dsh-studio`.

## Configure models (OpenRouter / Aiberm)

Studio does not store model keys. Agent profiles (Settings → **Jobs & Agents**) name a **gateway** (a `dsh` provider id) plus a **primary** and a **fallback** model id; a run uses the primary model, switches to the fallback after the first failure, and falls back to the expert's own model if the gateway cannot open a session (noted on the card).

**OpenRouter** ships in the dsh provider catalog (`https://openrouter.ai/api/v1`, key variable `OPENROUTER_API_KEY`). Add it under dsh Settings → Models → *Add model provider*, or in `$DSH_HOME/profiles/web/cordis.patch.yml`:

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      openrouter:
        apiKeyEnv: OPENROUTER_API_KEY   # a credential reference; no secret goes into this file
```

**Aiberm** (or any other OpenAI-compatible router) is not in the catalog, so declare it as a custom route. Use the base URL, protocol and model ids from your provider's dashboard; the values in angle brackets are placeholders I could not verify:

```yaml
      aiberm:
        displayName: Aiberm
        api: openai-completions          # the protocol your gateway speaks
        baseURL: https://<your-aiberm-endpoint>/v1
        apiKeyEnv: AIBERM_API_KEY
        models:
          - id: <model-id-as-served>
```

Then, in **Jobs & Agents**, set each profile's `gateway` (`openrouter` or `aiberm`) and its `primary` / `fallback` ids. **The shipped model ids (for example `openai/codex`, `anthropic/claude-sonnet-5.5`) are placeholders from the v8 workbook and may not exist on your gateway: replace them with ids your gateway really serves**, or runs will fail. Keep the reviewer's family different from the builder's; the control plane refuses same-family reviews.

## First-run settings

1. **GitHub**: add `owner/name`, the token, protected branches (default `main`, `master`), and turn on branch protection on GitHub itself. For CI-driven gates add the webhook `https://<board>/studio-api/v8/webhook/github` (pull requests, check runs, workflow runs) with a secret, set the repository's **E2E workflow** name, and choose a **TEST deployment** mode (`workflow_dispatch` or `webhook`; always `environment: test`).
2. **Human Alerts**: add a Slack-style or generic webhook and press *Send test alert*.
3. **Auto-dispatch**: off by default. Turn it on only after reading the safety notes below. Flagged Slow Lane cards (PHI / HIPAA / security / database migration, or a regulated project) get an extra **security / HIPAA review** (`JOB-SEC-HIPAA`) before testing.
4. Leave **Regulated Projects (PHI)** off unless a project really handles patient data.

## Safety: run it in an isolated workspace

Dispatched agents execute real commands. Treat the machine as untrusted-by-design:

* **Use a disposable VM or container**, not your daily laptop profile, and never put production credentials in it. This repository's rule (`AGENTS.md`): *never connect live production credentials while running inside preview `dsh` outside an isolated VM/container.*
* **The default sandbox is hardened.** Dispatched agents run in `workspace-write` with **Auto-deny** for escalation (`agents.escalation = deny`): anything outside the sandbox is refused and written to the card comments. Full access (`danger-full-access`, Auto-approve) is an **explicit opt-in** under *Settings → Auto-dispatch → Escalation approval for dispatch sessions*; turn it on only inside an isolated container or VM. Databases created before this change are reset to Auto-deny once (schema 11, recorded in the audit log). **Trade-off:** `isolation: worktree` can no longer commit to the main repository's `.git` under the default, because that needs write access outside the sandbox. It no longer silently widens the sandbox; use it only together with the opt-in above, or keep `isolation: none`.
* **Scope the GitHub token.** No merge or admin permission, one repository, short expiry. The control plane also refuses merge, branch-protection, protected-ref and non-TEST deploy requests in code (`src/host/github.js`, `guardRequest`), but branch protection on GitHub is the real backstop.
* **Secrets stay out of the board.** Tokens, webhook secrets and alert URLs live in a `0600` secrets file, never in SQLite or the browser state.
* **Card text, PR diffs and files are untrusted data.** Agent prompts say so; do not paste secrets into cards.
* The merge to `main` and the production release are **always manual**.

## Daily flow

Create cards with **Import Spec (.md / .zip)** or **+ New** → agents run (Pending Development → In Development → Pending Review → Pending Testing) → CI and the Test-Env E2E pass, TEST is deployed, and the card lands in **Pending Acceptance** with an alert (PR link, commit, TEST URL) → you verify on TEST and press **Approve release** or **Reject with feedback**. The Board has a **Kanban | Table** toggle.

## Develop

```bash
npm test            # runs every tests/*.test.mjs (a test asserts none is left unregistered)
cd web && pnpm build
```

Never hand-edit `dist/client.js`, root `client.js` or `node_modules/`. Host code is in `src/host/`, UI source in `web/src/` and `client.src.js`.

## Upstream

This is a fork of [marsken88/dsh-studio](https://github.com/marsken88/dsh-studio) (Apache-2.0). The original Chinese README is kept as [`docs/UPSTREAM-README.zh.md`](docs/UPSTREAM-README.zh.md); its GitLab and Feishu sections no longer apply.
