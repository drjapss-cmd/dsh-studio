// v8 control-plane tools (board gateway, card read, pre-flight, memory index, spec slice, GitHub PR).
// Split out of tools.js: that file is at its size ratchet. `register` is tools.js's wrapped registrar (access check,
// agent guard, audit), so these tools get exactly the same protections as every other studio_* tool.

import { defineStudioTool } from './domain.js'
import { mergeGateFor, mergeGateLine } from './merge-gate.js'
import { EVENTS } from './v8-events.js'
import { preflight, publicV8 } from './v8-card.js'
import { loadMemory, memoryBlock, safeJoin } from './memory-loader.js'
import { parseIndexRef, sliceSection } from './spec-slice.js'
import { projectContext } from './dispatch-cwd.js'
import { readFile } from 'node:fs/promises'

export function registerV8Tools({ register, store, getHost }) {
  const h = getHost
  /* ── v8 control-plane tools ─────────────────────────────────────────────── */

  /** The running dispatch entry of the calling session (server-side identity: job, profile, run). */
  const runOf = exec => {
    const operator = h().toolOperator(store, exec)
    const live = h().getActiveDispatcher?.()
    if (operator === null || !(live?.running instanceof Map)) return { operator, run: null }
    return { operator, run: [...live.running.values()].find(entry => entry.sessionId === operator.sessionId) ?? null }
  }
  const findCard = idOrCode => {
    const wanted = String(idOrCode ?? '')
    const card = store.snapshot().tasks.find(entry => entry.id === wanted || entry.code === wanted)
    if (card === undefined) throw new Error(`No card ${wanted}`)
    return card
  }

  register(defineStudioTool({
    name: 'studio_emit_event',
    description: 'Board gateway (TOOL-09). The ONLY way to report an outcome: agents never change board state directly. Emit a structured event (payload <= 16 KB); the control plane validates it deterministically (schema, run lease, commit SHA binding, retry budget, cross-family review, dependencies) and only then updates the board. A rejected event returns the reason: fix it and emit again.\n'
      + 'Events you may emit: spec.ready {card_id, card_goal, acceptance_criteria[], boundaries?, context_index_ref?} · preflight.passed {card_id} · build.submitted {card_id, run_id, head_commit_sha, evidence_ref, dod_exit_code} · review.verdict {card_id, run_id, head_commit_sha, verdict: PASS|REVISE, fixes[{loc,msg}]} · delivery.resolved {card_id, run_id, action: rewrite_brief|split_card|needs_human, ...} · run.heartbeat_or_fail {card_id, run_id, run_state: Running|Succeeded|Failed, blocker_note?}. CI results, TEST deployment and the human release approval are NOT yours to emit.',
    parameters: {
      event: { type: 'string', required: true, description: `Event name: ${Object.keys(EVENTS).join(' | ')}` },
      payload: { type: 'object', required: true, additionalProperties: true, description: 'Event payload (JSON object, <= 16 KB). card_id is the card id or code.' },
    },
    async execute(args, exec) {
      const { operator, run } = runOf(exec)
      const payload = args.payload !== null && typeof args.payload === 'object' && !Array.isArray(args.payload) ? { ...args.payload } : null
      if (payload === null) throw new Error('payload must be a JSON object')
      const rawBytes = Buffer.byteLength(JSON.stringify(args.payload ?? {}), 'utf8')
      /* callerPolicy: the agent identity and the run come from the SERVER (the dispatch entry of this session), never from the payload. */
      if (run !== null) {
        if (String(run.profileId ?? '') !== '') { payload.agent_id = run.profileId; if (payload.reviewer_agent !== undefined || ['review.verdict', 'security.verdict'].includes(String(args.event))) payload.reviewer_agent = run.profileId }
        if (String(run.jobId ?? '') !== '') payload.job_id = run.jobId
        if (String(run.runId ?? '') !== '' && payload.run_id !== undefined && String(payload.run_id) !== String(run.runId)) {
          throw new Error(`run_id ${payload.run_id} is not this session's run (${run.runId})`)
        }
        if (String(run.runId ?? '') !== '' && payload.run_id === undefined) payload.run_id = run.runId
        if (String(run.taskId ?? '') !== '' && payload.card_id !== undefined && ![run.taskId, findCard(run.taskId).code].includes(String(payload.card_id))) {
          throw new Error(`This session works on card ${findCard(run.taskId).code || run.taskId}; it cannot report on ${payload.card_id}`)
        }
        if (payload.card_id === undefined) payload.card_id = run.taskId
      }
      const result = await h().submitEvent(store, { name: String(args.event), payload, source: 'agent', actor: String(operator?.name ?? 'agent'), rawBytes }, {
        audit: entry => h().recordAudit(store, entry),
      })
      return `Accepted ${args.event}${result.duplicate ? ' (already applied, ignored)' : ''}. Card is now in "${result.column}" · retry_count ${result.retry_count} · next job ${result.current_job_id || '(by column)'}.`
    },
  }))

  register(defineStudioTool({
    name: 'studio_card_read',
    description: 'Board gateway read (TOOL-02): fetch the full v8 card by exact card id or code: Stage, Status, Current Job ID, Execution Lane, Card Goal, Acceptance Criteria, DoD gate, Context Index Ref, retry_count, head_commit_sha, review verdict, CI and deploy state, dependencies.',
    parameters: { card_id: { type: 'string', required: true, description: 'Card id (t-xxx) or code (DEV-001).' } },
    async execute(args) {
      const state = store.snapshot()
      const card = findCard(args.card_id)
      return JSON.stringify({
        id: card.id, code: card.code, title: card.title, column: card.status, domain: card.domain, type: card.type, blocked: card.blocked ?? null,
        dependsOn: card.dependsOn ?? [], parent: card.parent ?? '', githubPr: card.githubPr ?? null,
        v8: publicV8(card, state.config.v8, state.config.projects, state.config.domains),
      }, null, 2)
    },
  }))

  register(defineStudioTool({
    name: 'studio_preflight',
    description: 'Deterministic pre-flight (TOOL-04), zero LLM: Structure, Size, Risk, Collision and Base-git checks plus the SHA-256 card lock. Read-only: the control plane re-runs it when you emit preflight.passed.',
    parameters: { card_id: { type: 'string', required: true, description: 'Card id or code.' } },
    async execute(args) {
      const state = store.snapshot()
      const card = findCard(args.card_id)
      const result = preflight(card, { siblings: state.tasks })
      return [`Pre-flight ${result.ok ? 'PASSED' : 'FAILED'} · risk ${result.risk} · lock ${result.sha256.slice(0, 16)}`, ...result.checks.map(check => `- ${check.ok ? 'ok ' : 'FAIL'} ${check.id}: ${check.detail}`)].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_memory_index',
    description: 'Lessons / project memory index (TOOL-01). Non-blocking: if memory is slow or unavailable the answer says so and you continue without it. Only a required safety rule that cannot be loaded is a reason to stop.',
    parameters: {
      card_id: { type: 'string', description: 'Card whose project lessons to load (defaults to your own card).' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags to focus the lookup.' },
    },
    async execute(args, exec) {
      const { run } = runOf(exec)
      const state = store.snapshot()
      const card = findCard(args.card_id ?? run?.taskId)
      const project = projectContext(state.config, card, state.requirements)
      const memory = await loadMemory({ phase: 'plan', task: { ...card, tags: [...(card.tags ?? []), ...(args.tags ?? [])] }, config: state.config, dir: project.repoPath })
      return `${memory.note}\n\n${memoryBlock(memory)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_spec_slice',
    description: 'Progressive Disclosure loader (TOOL-03): return ONLY the requested section (#§ anchor) of a spec / PRD / brand-guide file inside the card\'s project, not the whole document. Pass the card\'s Context Index Ref ("docs/epics/x/SPEC.md#§3.1-api") or file_path + section_anchor.',
    parameters: {
      card_id: { type: 'string', description: 'Card whose project directory to read from (defaults to your own card).' },
      context_index_ref: { type: 'string', description: 'file#§anchor reference (alternative to file_path + section_anchor).' },
      file_path: { type: 'string', description: 'Repo-relative path of the Markdown file.' },
      section_anchor: { type: 'string', description: 'Heading anchor, e.g. "§3.1-api", "3.1" or the heading slug.' },
    },
    async execute(args, exec) {
      const { run } = runOf(exec)
      const state = store.snapshot()
      const card = findCard(args.card_id ?? run?.taskId)
      const ref = args.context_index_ref !== undefined ? parseIndexRef(args.context_index_ref) : { file: String(args.file_path ?? ''), anchor: String(args.section_anchor ?? '') }
      const project = projectContext(state.config, card, state.requirements)
      if (project.repoPath === '') throw new Error('This card\'s project has no local code directory configured (Settings → Projects), so there is nothing to read.')
      const full = safeJoin(project.repoPath, ref.file)
      if (full === null) throw new Error('file_path must be a relative path inside the project')
      let text
      try { text = await readFile(full, 'utf8') } catch (error) { throw new Error(`Cannot read ${ref.file}: ${error?.code ?? error?.message ?? error}`) }
      const slice = sliceSection(text, ref.anchor)
      if (slice.ok !== true) throw new Error(`${slice.error}${slice.available ? `. Sections: ${slice.available.join(' | ')}` : ''}`)
      return `${ref.file} — ${slice.heading} (lines ${slice.startLine}-${slice.endLine}${slice.truncated ? ', truncated' : ''})\n\n${slice.text}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_github_pr',
    description: 'GitHub (TOOL-06): open the card\'s branch and a DRAFT pull request, or read its CI status. It can never merge: merging into a protected branch is a human step after TEST verification.',
    parameters: {
      card_id: { type: 'string', required: true, description: 'Card id or code.' },
      action: { type: 'string', required: true, description: 'open (create branch + draft PR) | status (PR, head commit and CI state)' },
      title: { type: 'string', description: 'PR title (defaults to the card title).' },
    },
    async execute(args) {
      const card = findCard(args.card_id)
      const action = String(args.action ?? '')
      if (action === 'open') {
        const opened = await h().openCardPullRequest(store, card.id, { title: String(args.title ?? '') })
        return `Opened ${opened.pr.draft ? 'draft ' : ''}PR #${opened.pr.number} on branch ${opened.branch.name}: ${opened.pr.url}. Report it with build.submitted (head_commit_sha + evidence_ref) when your local DoD passes.`
      }
      if (action === 'status') {
        const now = findCard(card.id)
        return JSON.stringify({ pr: now.githubPr ?? null, head_commit_sha: now.v8?.head_commit_sha ?? '', ci: now.v8?.ci ?? null, review: now.v8?.review ?? null }, null, 2)
      }
      throw new Error('action must be open | status')
    },
  }))


  register(defineStudioTool({
    name: 'studio_merge_gate',
    description: 'Check whether this card may be merged, and publish the verdict as a GitHub commit status (studio/merge-gate). success only when the code review is approved, the runnable cases pass, the project check passed and the recorded commits match the branch. Where the project requires status checks, a failed status blocks the merge button — this is the only gate that reaches GitLab itself.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      by: { type: 'string', description: 'Who triggered it (your expert name).' },
      publish: { type: 'boolean', description: 'Default true: also post the commit status to GitHub. false = only compute the verdict (works without GitHub configured).' },
      action: { type: 'string', description: "publish (default) | merge: ALWAYS REFUSED. The control plane never merges a pull request; merging is the human step after TEST verification (branch protection enforces the checks)." },
    },
    async execute(args) {
      const state = store.snapshot()
      const task = state.tasks.find(entry => entry.id === String(args.id ?? ''))
      if (task === undefined) throw new Error(`no task ${args.id}`)
      if (args.publish === false) {
        const gate = mergeGateFor(state, task)
        return [mergeGateLine(gate), ...gate.blockers.map(item => `- ${item}`)].join('\n')
      }
      if (String(args.action ?? '') === 'merge') {
        await h().mergePullRequest(store, String(args.id ?? ''), { by: String(args.by ?? 'agent').slice(0, 40) })
        return 'Not merged.'
      }
      const { gate, status } = await h().publishMergeGate(store, String(args.id ?? ''), { by: String(args.by ?? 'agent').slice(0, 40) })
      return [
        mergeGateLine(gate),
        ...gate.blockers.map(item => `- ${item}`),
        `Published ${status.name} = ${status.state} (sha ${status.sha.slice(0, 12)}, PR #${status.iid})`,
        gate.ready === true ? 'It can be merged now; once merged, remember to record it with studio_task_coding action=merge.' : 'Fix it and run again; the status on GitHub will follow.',
      ].join('\n')
    },
  }))
}
