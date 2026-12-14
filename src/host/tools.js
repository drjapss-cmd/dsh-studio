import { CODING_REVIEW_VERDICT, isSelfReview, reviewDecision } from './quality.js'
import { CANONICAL_ITEM_TYPE_IDS } from './card-graph.js'
import { randomBytes } from 'node:crypto'
import {
  CASE_RESULTS, CODING_REVIEW_STATUS, FALLBACK_AGENT_MODEL, RELEASE_STATUS_LABEL, REQ_STATUS_LABEL, ROLE_IDS, STATUSES, STATUS_IDS,
  TASK_TYPES, cleanId, codingSummary, defineStudioTool, mergeCoding, sanitizeArtifact, sanitizeCaseHttp,
  sanitizeAccess, sanitizeCases, sanitizeCoding, sanitizeRelease, sanitizeRequirementQuestions, text,
} from './domain.js'
import {
  buildDashboard, commentTask, ensureReqFolder, requirementMatrix, requirementProgress, requirementRollup,
  mutateReqDoc, runSuite, runTaskCases, childTaskBlockers, runTaskQuality, saveRequirement, syncArtifact, syncRequirementArtifacts, taskExitGate, updateTask,
} from './executor.js'
import { accessAdmins, withAdminFallback } from './access.js'
import { wantsArtifactSync } from './artifacts.js'
import { kindFolderLine } from './drive-folders.js'
import { parseMentions, resolveMentionTarget, runSummary } from './dispatcher.js'
import { publishNoteMentions } from './mention-note.js'
import { mineSkillFromCard } from './skill-mine.js'
import { removeTaskComment, updateTaskComment } from './comments.js'
import { resolveRequirement, requirementRefHint, saveTaskDesign } from './reviews.js'
import { appendRequirementComment, removeRequirementComment, updateRequirementComment } from './requirement-comments.js'
import { assistMessages, buildRequirementContext, compactAssistHistory, requirementAssistPrompt, streamAssistReply } from './requirement-assist.js'
import { reviewRequirementAndSplit, splitRequirement } from './split.js'
import { appendPointAcceptance } from './acceptance.js'
import { skillUsage, skillUsageLine } from './skill-usage.js'
import { mergeGateFor, mergeGateLine } from './merge-gate.js'
import { agentToolDenial } from './v8-guard.js'
import { registerV8Tools } from './tools-v8.js'
import { REQUIRED_TIERS, TIER_LABEL, applyTierDeclarations, gapMessage, planLine, sanitizeTier, testPlanSummary, tierOf } from './test-plan.js'
const INJECTED = ["activeDispatcher","activeSkills","addAssertedCases","addDraftCases","applyConfig","auditSummary","buildAnalytics","buildMetrics","burndownReport","checkToolAccess","createTask","createTasks","getDefaultModel","getLlm","markDuplicate","mergePullRequest","publicConfig","publishMergeGate","recordAudit","releaseGate","releaseNotes","skillsRoot","taskLine","toolLevel","toolOperator","upsertById","workloadReport","submitEvent","openCardPullRequest"]
let host = {
  activeDispatcher: () => {},
  activeSkills: () => {},
  addAssertedCases: () => {},
  addDraftCases: () => {},
  applyConfig: () => {},
  auditSummary: () => {},
  buildAnalytics: () => {},
  buildMetrics: () => {},
  burndownReport: () => {},
  checkToolAccess: () => {},
  createTask: () => {},
  createTasks: undefined,
  /** 缺陷「重复」标记：定义在 index.js（要读全板卡），裸调用会 ReferenceError。 */
  markDuplicate: async () => {},
  /** 配置的对外形状（密钥换成 presence 标记）。**必须注入**：定义在 index.js，裸调用会 ReferenceError。 */
  publicConfig: () => ({}),
  /** 把合并门禁发成 GitHub 提交状态：定义在 integrations.js（要发请求），注入。 */
  mergePullRequest: async () => ({}),
  submitEvent: async () => ({}),
  openCardPullRequest: async () => ({}),
  publishMergeGate: async () => ({}),
  recordAudit: () => {},
  releaseGate: () => {},
  releaseNotes: () => {},
  skillsRoot: () => {},
  taskLine: () => {},
  toolLevel: () => {},
  toolOperator: () => {},
  upsertById: () => {},
  workloadReport: () => {},
  getActiveDispatcher: () => undefined,
  getActiveSkills: () => undefined,
  /** 需求对话澄清要的宿主能力：没注入时工具会报「宿主没有 llm」，不是 ReferenceError。 */
  getLlm: () => undefined,
  getDefaultModel: () => undefined,
}
/** Agent-facing tools. 宿主能力由 configureToolHost() 注入（避免反向 import index.js 成环）。 */
export function configureToolHost(services) {
  host = { ...host, ...(services ?? {}) }
}

/** 注册 54 个 studio_* 工具。 */
export function registerTools(ctx, store) {
  const disposers = []
  /* 写操作的返回值要能对账：读回**库里那份**，而不是回显入参。
     issue #9 第 1 条：以前 pool 传了不生效、content 放顶层不生效，调用方只能再去读一遍库才知道。 */
  const readbackTask = id => {
    const task = store.snapshot().tasks.find(item => item.id === id)
    if (task === undefined) return ''
    const summary = {
      id: task.id, status: task.status, role: task.role, priority: task.priority,
      requirementId: task.requirementId, pointId: task.pointId,
      comments: (task.comments ?? []).length, checklist: (task.checklist ?? []).length,
      cases: (task.cases ?? []).length, artifacts: (task.artifacts ?? []).length,
    }
    return '\nRecord in the database: ' + JSON.stringify(summary)
  }
  /** 交付物：id / 标题 / 正文长度 —— 只回"已更新"看不出正文到底进没进去（issue #9 第 1 条）。 */
  const readbackArtifacts = id => {
    const task = store.snapshot().tasks.find(item => item.id === id)
    if (task === undefined) return ''
    const list = (task.artifacts ?? []).map(item => ({ id: item.id, title: item.title, contentLength: String(item.content ?? '').length }))
    return '\nRecord in the database: ' + JSON.stringify(list)
  }
  const readbackRequirement = id => {
    const item = store.snapshot().requirements.find(entry => entry.id === id)
    if (item === undefined) return ''
    const summary = {
      id: item.id, code: item.code, status: item.status,
      review: item.review?.status ?? '', points: (item.points ?? []).length,
      pool: item.pool?.score ?? 0, links: item.links ?? {},
    }
    return '\nRecord in the database: ' + JSON.stringify(summary)
  }
  const register = tool => {
    const body = tool.execute
    disposers.push(ctx.tools.register({
      ...tool,
      // 专家 agent 调工具也要过成员名单：读操作放行，写要成员、危险的只有管理员。
      async execute(args, exec) {
        await store.ready
        const config = store.snapshot().config
        const operator = host.toolOperator(store, exec)
        const { level, denial } = operator === null
          ? { level: host.toolLevel(tool.name, args), denial: null }
          : host.checkToolAccess(config, operator.name, tool.name, args)
        if (denial !== null) {
          await host.recordAudit(store, {
            by: `${operator.name}(AI)`, route: `tool:${tool.name}`, level,
            status: 403, ok: false, summary: denial,
          })
          throw new Error(`Permission denied: ${denial}`)
        }
        try {
          /* 写操作契约的第一步：**未知字段直接拒**。
             以前多传的键被静默忽略——调用方以为写进去了（issue #9 第 1 条：
             pool 传了不生效、content 放顶层不生效、prd 传相对路径变空串）。
             白名单就是这个工具自己声明的 parameters，一处实现，全部工具都受管。 */
          /* 工具的 parameters 有两种写法：扁平 {key: {...}}（大多数）与 JSON Schema
             {type:'object', properties:{...}}（少数老工具，如 studio_task_artifact）。两种都要认。 */
          const schema = tool.parameters
          const accepted = schema !== null && typeof schema === 'object' && schema.properties !== null && typeof schema.properties === 'object'
            ? Object.keys(schema.properties)
            : Object.keys(schema ?? {})
          const given = args !== null && typeof args === 'object' ? Object.keys(args) : []
          const unknown = given.filter(key => !accepted.includes(key))
          if (unknown.length > 0) {
            throw new Error(`Unknown field "${unknown.join(', ')}": ${tool.name} accepts only ${accepted.length === 0 ? '(no parameters)' : accepted.join(' / ')}. Extra fields used to be silently ignored, so they are rejected here -- either use an accepted field name, or file an issue to add the parameter`)
          }
          /* v8: dispatched agent sessions never write the board directly and only use their Job's mounted tools. */
          if (operator !== null) {
            const live = host.getActiveDispatcher?.()
            const run = live?.running instanceof Map ? ([...live.running.values()].find(entry => entry.sessionId === operator.sessionId) ?? null) : null
            const v8denial = agentToolDenial(config, tool.name, args, run)
            if (v8denial !== '') throw new Error(v8denial)
          }
          const value = await body(args, exec)
          // 只给写操作留痕，读太多会把审计刷成流水账。
          if (operator !== null && level !== 'read') {
            await host.recordAudit(store, {
              by: `${operator.name}(AI)`, route: `tool:${tool.name}`, level,
              status: 200, ok: true, summary: host.auditSummary(args),
            })
          }
          return value
        } catch (error) {
          /* 审计写失败不能盖掉原始错误：以前业务抛错后审计又抛 `recordAudit is not defined`，
             用户只能看到一个跟问题无关的报错（issue #5 第 8 条）。 */
          if (operator !== null && level !== 'read') {
            try {
              await host.recordAudit(store, {
                by: `${operator.name}(AI)`, route: `tool:${tool.name}`, level,
                status: 500, ok: false, summary: String(error?.message ?? error).slice(0, 200),
              })
            } catch { /* 审计失败不能盖掉业务错误 */ }
          }
          throw error
        }
      },
    }))
  }

  register(defineStudioTool({
    name: 'studio_config_get',
    description: 'Read the Studio settings (GitHub / alert endpoints, gates, v8 registry and the expert roster). Secrets are returned as presence flags, never values.',
    parameters: {},
    async execute() {
      await store.ready
      // roles 用当前配置的白名单（默认四岗 + 运营，可自定义岗位），不是写死的默认值。
      const config = store.snapshot().config
      return { ok: true, config: host.publicConfig(config), statuses: STATUSES, roles: config.roles ?? ROLE_IDS }
    },
  }))

  register(defineStudioTool({
    name: 'studio_access_save',
    description: 'Turn "member permissions" on/off, decide whether AI experts are bound by the member list, and add or change a member role by name (read / member / admin).'
      + ' When turned on, guarantees at least one admin in the list: if there is none, the caller is registered as admin; the last admin cannot be demoted (issue #241:'
      + ' turning the switch off is itself a write, so this tool belongs to the admin tier).',
    parameters: {
      enabled: { type: 'boolean', description: 'Turn "member permissions" on / off' },
      agents: { type: 'string', description: 'inherit (experts are also bound by the list) / bypass (experts are exempt but still audited)' },
      member: { type: 'object', description: '{name, role}: role = read / member / admin; same name overwrites' },
      by: { type: 'string', description: 'Who made the change (written into the summary for audit reconciliation)' },
    },
    async execute(args) {
      await store.ready
      const actor = String(args.by ?? 'agent').slice(0, 40), notes = []
      await store.mutate(state => {
        const access = state.config.access ?? { enabled: false, agents: 'inherit', members: [] }
        if (typeof args.enabled === 'boolean') {
          access.enabled = args.enabled
          notes.push(args.enabled ? 'Member permissions turned on' : 'Member permissions turned off')
        }
        if (args.agents === 'inherit' || args.agents === 'bypass') {
          access.agents = args.agents
          notes.push(args.agents === 'inherit' ? 'AI is also bound by the list' : 'AI is exempt from the list')
        }
        const member = args.member !== null && typeof args.member === 'object' ? args.member : null
        const memberName = String(member?.name ?? '').trim()
        if (memberName !== '') {
          const key = memberName.toLowerCase()
          const rest = (access.members ?? []).filter(item => String(item.name).toLowerCase() !== key)
          access.members = sanitizeAccess({ members: [...rest, { name: memberName, role: String(member.role ?? 'member') }] }).members
          notes.push(`Member ${memberName} → ${String(member.role ?? 'member')}`)
        }
        if (access.enabled === true) {
          const guarded = withAdminFallback(access.members ?? [], actor)
          if (guarded !== access.members) {
            access.members = sanitizeAccess({ members: guarded }).members
            notes.push(`The list had no admin; "${actor}" was made an admin`)
          }
        }
        state.config.access = access
      })
      const access = store.snapshot().config.access
      return `${notes.length === 0 ? 'No changes' : notes.join('; ')}. Now: ${access.enabled === true ? 'enabled' : 'disabled'} · ${(access.members ?? []).length} members (${accessAdmins(access).length} admins)`
    },
  }))

  register(defineStudioTool({
    name: 'studio_config_set',
    description: 'Update Studio settings. Only the fields you pass change; an empty token/secret leaves the stored secret untouched. Use clearToken to erase the GitHub token.',
    parameters: {
      githubApiUrl: { type: 'string', description: 'GitHub API base URL (default https://api.github.com; set it for GitHub Enterprise).' },
      githubToken: { type: 'string', description: 'GitHub fine-grained token with NO merge/admin scope (written once, never returned).' },
      alertsEnabled: { type: 'boolean', description: 'Turn human alerts (Waiting for Human, Blocked, circuit-breaker escalations) on or off.' },
      alertsBaseUrl: { type: 'string', description: 'Public base URL of this board; used to put a card link in alerts.' },
      /** 角色位白名单（issue #150）：数组整体替换，默认 product / architect / dev / qa / ops。 */
      roles: { type: 'array', items: { type: 'string' }, description: 'Role slot whitelist (replaced as a whole): default product / architect / dev / qa / ops; custom positions such as finance / support can be added. Removing a role that is still in use is rejected' },
    },
    async execute(args) {
      const patch = { github: {}, alerts: {} }
      if (args.githubApiUrl !== undefined) patch.github.apiUrl = args.githubApiUrl
      if (args.githubToken !== undefined) patch.github.token = args.githubToken
      if (args.alertsEnabled !== undefined) patch.alerts.enabled = args.alertsEnabled
      if (args.alertsBaseUrl !== undefined) patch.alerts.baseUrl = args.alertsBaseUrl
      // 角色位白名单：整体替换（validate 在 applyConfig 里，删还在用的角色会抛错）
      if (args.roles !== undefined) patch.roles = Array.isArray(args.roles) ? args.roles : []
      await host.applyConfig(store, patch)
      return { ok: true, config: host.publicConfig(store.snapshot().config) }
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_review',
    description: 'Review a requirement: submit (submit for review) / approve / reject (send back, note required). **Approval is a precondition for splitting into cards** (requirement/split refuses before approval), and used to be something agents could only do via HTTP. Both the code (REQ-2026-001) and the internal id (req-xxx) are accepted.',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id (req-xxx) or code (REQ-YYYY-NNN).' },
      decision: { type: 'string', required: true, description: 'submit | approve | reject' },
      by: { type: 'string', description: 'Reviewer (your own expert name).' },
      note: { type: 'string', description: 'Review comments; required for reject.' },
    },
    async execute(args) {
      /* 评审通过后自动拆卡（与 /requirement/review 同一口径）：门禁不满足时把原因带回来，不静默。 */
      const decision = String(args.decision ?? ''), { requirement, split, splitSkipped } = await reviewRequirementAndSplit(store, {
        id: args.id,
        decision,
        by: String(args.by ?? 'agent'),
        note: String(args.note ?? ''),
      }, host.createTask, host.createTasks)
      const label = { pending: 'In review', approved: 'Approved', changes_requested: 'Changes requested' }[requirement?.review?.status] ?? requirement?.review?.status ?? ''
      const tail = split === null
        ? (splitSkipped === '' ? '' : `; no cards created automatically: ${splitSkipped.slice(0, 160)}`)
        : `; ${split.created.length} cards created automatically: ${split.created.map(task => task.code || task.id).join(', ')}`
      return `Requirement ${requirement?.code || requirement?.id}: ${label}${String(args.note ?? '') === '' ? '' : ` (${String(args.note).slice(0, 80)})`}${tail}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_split',
    description: 'Split a requirement\'s feature points into cards (one card per feature point; the card\'s acceptance checklist = the feature point\'s acceptance).'
      + ' Preconditions: the requirement review is approved (studio_requirement_review decision=approve) and the three clarification questions are answered (discovery).'
      + ' Returns created (new cards) and warnings (backend claimed but not covered, no backend claimed but an API must change, feature point too thin -- hints only, not blocking).'
      + ' Feature points that already have cards are skipped; it errors if all of them already have cards.',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id (req-xxx) or code (REQ-YYYY-NNN).' },
      pointIds: { type: 'array', items: { type: 'string' }, description: 'Split only these feature points (omit = all without cards)' },
      status: { type: 'string', description: 'Which column the new cards land in, default clarify (Clarify)' },
    },
    async execute(args) {
      const { created, warnings, requirement } = await splitRequirement(store, args, host.createTask, host.createTasks)
      const lines = [
        `Requirement ${requirement.code || requirement.id} split into ${created.length} cards: ${created.map(task => `${task.id} (${task.pointId})`).join(', ')}`,
        'Each card has draft test cases laid out from its acceptance criteria (title only; add method+path or command for them to count towards coverage)',
      ]
      if (warnings.length > 0) lines.push('Warnings: ' + warnings.join('; '))
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_list',
    description: 'List product requirements (REQ-...). A requirement is the anchor of the whole delivery chain: every task, artifact, test case, bug and MR hangs under it. Filter by project or status.',
    parameters: {
      project: { type: 'string', description: 'Project id.' },
      status: { type: 'string', description: `draft | active | delivered | closed` },
    },
    async execute(args) {
      await store.ready
      const state = store.snapshot(), rows = state.requirements
        .filter(req => args.project === undefined || req.project === args.project)
        .filter(req => args.status === undefined || req.status === args.status)
      if (rows.length === 0) return 'No requirements registered yet. Create one with studio_requirement_save.'
      const lines = rows.map(req => {
        const tasks = state.tasks.filter(task => task.requirementId === req.id)
        const done = tasks.filter(task => task.status === 'done').length
        return `${req.code || req.id} | ${req.title} | ${REQ_STATUS_LABEL[req.status] ?? req.status} | cards ${done}/${tasks.length} | ${req.owner || 'No owner'}`
      })
      return [`${rows.length} requirements:`, ...lines].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_get',
    description: 'Read one requirement with its full rollup: tasks by column and type, checklist progress, test cases, artifacts and merge requests.',
    parameters: { id: { type: 'string', required: true, description: 'Requirement id' } },
    async execute(args) {
      await store.ready
      const snapshot = store.snapshot(), target = resolveRequirement(snapshot, args.id)
      if (target === undefined) throw new Error(requirementRefHint(snapshot, args.id))
      const rollup = requirementRollup(snapshot, target.id)
      if (rollup === undefined) throw new Error(requirementRefHint(snapshot, args.id))
      return {
        ...rollup,
        matrix: requirementMatrix(store.snapshot(), rollup.requirement),
        progress: requirementProgress(store.snapshot(), rollup.requirement),
      }
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_save',
    description: 'Create or update a requirement (PRD anchor). Omit id to create one; its code REQ-YYYY-NNN is assigned automatically. id may also be a code (REQ-2026-001).\n'
      + 'The link fields prd / proto / acceptance accept only http(s)://, mailto:, # anchors or paths starting with / -- anything else is rejected with an error (it is never silently stored as an empty string).\n'
      + 'RICE backlog scoring can be passed directly as pool: {reach, impact, confidence, effort} (the score is computed only when all four are filled), or updated separately via POST /requirement/pool.',
    parameters: {
      id: { type: 'string', description: 'Requirement id (omit to create).' },
      title: { type: 'string', description: 'Requirement title.' },
      description: { type: 'string', description: 'Requirement body / PRD summary.' },
      project: { type: 'string', description: 'Project id.' },
      iteration: { type: 'string', description: 'Iteration id.' },
      service: { type: 'string', description: 'Service id (decides which git path the worktree uses).' },
      owner: { type: 'string', description: 'Business owner.' },
      priority: { type: 'string', description: 'urgent | normal | relaxed' },
      status: { type: 'string', description: 'draft | active | delivered | closed' },
      prd: { type: 'string', description: 'PRD document link (e.g. a Feishu doc).' },
      proto: { type: 'string', description: 'Prototype link.' },
      acceptance: { type: 'string', description: 'Acceptance criteria link.' },
      discovery: {
        type: 'object',
        additionalProperties: true,
        description: 'Three clarification questions (required before splitting into cards): {server:"has|no server side", auth:"who handles auth", boundary:"delivery boundary"}; splitting is rejected when any is missing',
      },
      points: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
        description: 'Feature points: [{id:"p1", title:"…", description?, acceptance:[{id,text}] or ["one sentence"]}]; when splitting, each feature point becomes a card, and the card\'s acceptance checklist = the acceptance here',
      },
      pool: {
        type: 'object',
        additionalProperties: true,
        description: 'RICE backlog scoring: {reach, impact, confidence, effort} (the score is computed only when all four are filled)',
      },
      requester: {
        type: 'object',
        additionalProperties: true,
        description: 'Requirement requester {name, dept, contact}: previously only the anonymous intake could write this, so requirements created by agents always had null (issue #117).',
      },
      source: { type: 'string', description: 'Source: human / business / agent … (previously only intake could write this).' },
      by: { type: 'string', description: 'Who made the change: written into the requirement history (previously, when an agent changed a requirement, the history always said "User").' },
    },
    async execute(args) {
      const input = { ...args }
      // id 允许传编号（REQ-2026-001）：归一成内部 id，否则会存出一条新需求
      if (input.id !== undefined && String(input.id).trim() !== '') {
        const snapshot = store.snapshot()
        const target = resolveRequirement(snapshot, input.id)
        if (target === undefined) throw new Error(requirementRefHint(snapshot, input.id))
        input.id = target.id
      }
      if (args.prd !== undefined || args.proto !== undefined || args.acceptance !== undefined) {
        input.links = { prd: args.prd ?? '', proto: args.proto ?? '', acceptance: args.acceptance ?? '' }
      }
      const saved = await saveRequirement(store, input)
      return `Saved requirement ${saved.code} (${REQ_STATUS_LABEL[saved.status] ?? saved.status}): ${saved.title}${readbackRequirement(saved.id)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_comment',
    description: 'Requirement-level comments: add / update / remove. Requirements used to have no conversation channel (issue #115) -- discussion could only overwrite the body or scatter onto cards, and the requirement page always showed a static body. Edits and deletions keep the old version (edits).',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id or code.' },
      action: { type: 'string', description: 'add | update | remove (default add)' },
      body: { type: 'string', description: 'add / update: comment body (Markdown).' },
      commentId: { type: 'string', description: 'update / remove: comment id.' },
      by: { type: 'string', description: 'Who is speaking (your expert name or a person\'s name).' },
    },
    async execute(args) {
      const action = String(args.action ?? 'add'), by = String(args.by ?? 'User').slice(0, 60)
      const written = await store.mutate(state => {
        const requirement = resolveRequirement(state, String(args.id ?? ''))
        if (requirement === undefined) throw new Error(requirementRefHint(state, String(args.id ?? '')))
        if (action === 'update') requirement.comments = updateRequirementComment(requirement.comments, { commentId: args.commentId, body: args.body, by })
        else if (action === 'remove') {
          requirement.comments = removeRequirementComment(requirement.comments, args.commentId)
          requirement.history = [...(requirement.history ?? []), { at: Date.now(), by, field: 'Comment', from: String(args.commentId ?? ''), to: 'Deleted' }]
        } else requirement.comments = appendRequirementComment(requirement.comments, { body: args.body, by })
        requirement.updatedAt = Date.now()
        return requirement
      })
      const list = written.comments ?? []
      return [`${written.code || written.id} requirement comments, ${list.length} in total:`,
        ...list.slice(-8).map(item => `- [${item.by}] ${String(item.body).slice(0, 120)}`)].join(String.fromCharCode(10))
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_doc',
    description: 'Requirement document body: add / update / remove / baseline / rollback / clear-baseline.'
      + ' Previously only HTTP /requirement/doc could write it (including version numbers v1.0→v1.1, baseline freezing and rollback), so agents could not write the PRD body and could only stuff a path into links.prd (issue #117).',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id or code.' },
      action: { type: 'string', description: 'add | update | remove | baseline | rollback | clear-baseline (default add)' },
      docId: { type: 'string', description: 'update / remove / baseline / rollback: document id.' },
      kind: { type: 'string', description: 'add: document type (prd / design / acceptance / other).' },
      title: { type: 'string', description: 'add / update: document title.' },
      content: { type: 'string', description: 'add / update: document body (Markdown).' },
      version: { type: 'string', description: 'Optional version number, e.g. v1.0.' },
      by: { type: 'string', description: 'Who made the change.' },
    },
    async execute(args) {
      const snapshotForDoc = store.snapshot(), docTarget = resolveRequirement(snapshotForDoc, String(args.id ?? ''))
      if (docTarget === undefined) throw new Error(requirementRefHint(snapshotForDoc, String(args.id ?? '')))
      const result = await mutateReqDoc(store, {
        id: docTarget.id, action: String(args.action ?? 'add'), docId: args.docId,
        // mutateReqDoc 收的是 doc 包（add/update 共用），不是拍平的字段
        doc: { kind: args.kind, title: args.title, content: args.content, version: args.version },
        by: String(args.by ?? 'User'),
      })
      const docs = result?.docs ?? []
      return [`Document processed (${docs.length} now):`,
        ...docs.map(doc => `- ${doc.id} ${doc.kind} ${doc.title} ${doc.version} ${doc.status}`)].join(String.fromCharCode(10))
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_requester',
    description: 'Set / correct the requester of a requirement (who raised it, which department, how to contact) and its source. Previously only the anonymous intake page could write this, so requirements created by agents always had requester = null (issue #117).',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id or code.' },
      name: { type: 'string', description: 'Requester name.' },
      dept: { type: 'string', description: 'Department.' },
      contact: { type: 'string', description: 'Contact details.' },
      source: { type: 'string', description: 'Source: human / business / agent …' },
      action: { type: 'string', description: 'set (default) | clear' },
      by: { type: 'string', description: 'Who made the change (written into history).' },
    },
    async execute(args) {
      const snapshotForRequester = store.snapshot(), requesterTarget = resolveRequirement(snapshotForRequester, String(args.id ?? ''))
      if (requesterTarget === undefined) throw new Error(requirementRefHint(snapshotForRequester, String(args.id ?? '')))
      const cleared = String(args.action ?? 'set') === 'clear'
      const requester = cleared ? null : { name: String(args.name ?? '').trim().slice(0, 40), dept: String(args.dept ?? '').trim().slice(0, 40), contact: String(args.contact ?? '').trim().slice(0, 80), at: Date.now() }
      const requirement = await saveRequirement(store, { id: requesterTarget.id, requester, ...(args.source !== undefined ? { source: String(args.source) } : {}), by: String(args.by ?? 'User') })
      const shown = requirement.requester
      return cleared || shown === null || shown === undefined
        ? `Cleared the requester of ${requirement.code || requirement.id}`
        : `${requirement.code || requirement.id} requester: ${shown.name || '(not filled)'} / ${shown.dept || '(not filled)'} / ${shown.contact || '(not filled)'}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_questions',
    description: 'Ask / answer / delete clarification questions on a requirement. Requirement Q&A lives here: items to clarify raised by an agent are written into questions[], and once a person answers, the agent writes the answer back.'
      + ' (Previously only HTTP /requirement/questions existed, with no entry in the tool layer, so agents could only stuff questions into comments, issue #110.)',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id (req-xxx) or code (REQ-2026-001).' },
      action: { type: 'string', description: 'ask | answer | remove (default ask)' },
      text: { type: 'string', description: 'For ask: the question to clarify.' },
      questionId: { type: 'string', description: 'For answer / remove: question id.' },
      answer: { type: 'string', description: 'For answer: the answer.' },
      owner: { type: 'string', description: 'For ask: who should answer (person / role).' },
    },
    async execute(args) {
      const action = String(args.action ?? 'ask')
      const written = await store.mutate(state => {
        const requirement = resolveRequirement(state, String(args.id ?? ''))
        if (requirement === undefined) throw new Error(`no requirement ${args.id}`)
        const list = Array.isArray(requirement.questions) ? requirement.questions : []
        if (action === 'answer') {
          const target = list.find(item => item.id === String(args.questionId ?? ''))
          if (target === undefined) throw new Error(`no question ${args.questionId}`)
          target.answer = String(args.answer ?? '').trim().slice(0, 1000)
          target.status = 'answered'
          target.answeredAt = Date.now()
        } else if (action === 'remove') {
          requirement.questions = list.filter(item => item.id !== String(args.questionId ?? ''))
        } else {
          const text = String(args.text ?? '').trim().slice(0, 300)
          if (text === '') throw new Error('Write down what you are asking: text cannot be empty')
          if (list.length >= 50) throw new Error('A requirement can have at most 50 clarification questions: answer or delete old ones first')
          requirement.questions = sanitizeRequirementQuestions([...list, {
            id: `q-${randomBytes(3).toString('hex')}`,
            text, status: 'open', owner: String(args.owner ?? '').trim().slice(0, 40),
            answer: '', at: Date.now(), answeredAt: 0,
          }])
        }
        requirement.updatedAt = Date.now()
        return requirement
      })
      const list = written.questions ?? []
      const open = list.filter(item => item.status === "open").length
      const head = `${written.code || written.id} clarification questions: ${list.length} (${open} unanswered):`
      const rows = list.map(item => `${item.status === "answered" ? "[answered]" : "[open]"} ${item.id} ${item.text}${item.answer ? " -> " + item.answer : ""}`)
      return [head, ...rows].join(String.fromCharCode(10))
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_assist',
    description: 'Requirement conversation clarification (chatting with the model, not opening a session with an expert): clarify a vague idea into a requirement that is ready to start and verify, or consolidate project knowledge into a PRD draft. Read-only: nothing is written to the database.'
      + ' In the first round, state the idea clearly; in later rounds, put the facts / answers the user adds into history (or directly into message), and the model first restates what is "confirmed" and then asks only what is still unanswered.'
      + ' Difference from studio_session_start: this one is a "product-manager assistant for formatting / follow-up questions" that returns one piece of text at a time; that one really opens a session with an expert / team.',
    parameters: {
      message: { type: 'string', required: true, description: 'What the user said this round (in the first round, state clearly what you want to build; in later rounds add facts or answer the items awaiting confirmation)' },
      history: {
        type: 'array',
        description: 'Earlier conversation (optional): [{role:"user"|"assistant", content:"..."}], only the latest 20 are kept',
        items: { type: 'object', properties: { role: { type: 'string' }, content: { type: 'string' } } },
      },
      mode: { type: 'string', description: 'chat (clarification conversation, default) | draft (consolidate into a PRD draft)' },
      project: { type: 'string', description: 'Project id: used to feed in project knowledge (existing requirements / PRDs / cards), optional' },
      title: { type: 'string', description: 'Tentative requirement title (used in draft mode, optional)' },
    },
    async execute(args) {
      const llm = host.getLlm()
      if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
        throw new Error('The host has no usable llm service: this tool must be used on a host with a model channel (the same dependency as "Requirement conversation clarification" in the panel)')
      }
      const messages = assistMessages(args.history, args.message)
      if (messages.length === 0) throw new Error('Say a sentence about what you roughly want to build first (message)')
      const mode = String(args.mode ?? 'chat') === 'draft' ? 'draft' : 'chat'
      const state = store.snapshot()
      const context = buildRequirementContext(state, String(args.project ?? ''))
      const selection = host.getDefaultModel() ?? {}
      const provider = String(selection.provider ?? 'deepseek-official')
      const model = String(selection.model ?? FALLBACK_AGENT_MODEL)
      /* 与面板同一条压缩策略：超过 12 轮的更早对话提炼成摘要，不再静默丢掉。 */
      const compacted = await compactAssistHistory({ llm, messages, provider, model })
      const prompt = requirementAssistPrompt({ mode, messages, context, title: String(args.title ?? ''), digest: compacted.digest })
      const out = await streamAssistReply({ llm, prompt, mode, provider, model })
      if (out.ok !== true) throw new Error(out.failure)
      const head = compacted.compacted === true ? `(${compacted.dropped} earlier conversation rounds were automatically compacted into a summary)\n\n` : ''
      return head + (out.truncated === true
        ? `${out.reply}\n\n(The answer was truncated: the output reached its limit; you can send "continue" or send the material in parts)`
        : out.reply)
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_signoff',
    description: 'Sign off (or clear) a requirement after delivery review; the note is the acceptance conclusion.',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id.' },
      note: { type: 'string', description: 'Acceptance conclusion: what was delivered, what is left over (required when signing).' },
      by: { type: 'string', description: 'Signer.' },
      action: { type: 'string', description: 'sign (default) | clear' },
    },
    async execute(args) {
      const snapshotNow = store.snapshot()
      const found = resolveRequirement(snapshotNow, args.id)
      if (found === undefined) throw new Error(requirementRefHint(snapshotNow, args.id))
      const id = found.id
      const action = args.action === 'clear' ? 'clear' : 'sign'
      const note = String(args.note ?? '').trim().slice(0, 600)
      if (action === 'sign' && note === '') throw new Error('A requirement acceptance sign-off needs a one-sentence conclusion: what was delivered, what is left over')
      const snapshot = await store.mutate(state => {
        const target = state.requirements.find(item => item.id === id)
        if (target === undefined) throw new Error('Requirement does not exist')
        if (action === 'sign') {
          /* 这个工具只有派单出去的 AI 会话能调，所以签字来源是 agent ——
             以前按名字猜（actorKind('测试工程师') === 'human'），于是 AI 验收在
             记录里变成了人工签字，门禁也就当真了（2026-11-19 在 t-a55ccbfc 上撞到）。 */
          target.signoff = { by: String(args.by ?? 'agent').slice(0, 60), at: Date.now(), note, actorKind: 'agent' }
          const open = state.tasks.filter(task => task.requirementId === id && task.status !== 'done').length
          const total = state.tasks.filter(task => task.requirementId === id).length
          if (open === 0 && total > 0) target.status = 'delivered'
        } else {
          target.signoff = null
          if (target.status === 'delivered') target.status = 'active'
        }
        target.updatedAt = Date.now()
      })
      const requirement = snapshot.requirements.find(item => item.id === id)
      const progress = requirementProgress(snapshot, requirement)
      const head = action === 'sign' ? `Signed off ${requirement.code}` : `Cancelled the sign-off of ${requirement.code}`
      const tail = progress.gate.ready
        ? 'Requirement exit gate: passed'
        : `Requirement exit gate still missing: ${progress.gate.blockers.join('; ')}`
      return `${head} | ${tail} (progress ${progress.progress}%: ${progress.cards.done}/${progress.cards.total} cards done)`
    },
  }))

  register(defineStudioTool({
    name: 'studio_requirement_folder',
    description: 'Create (or reuse) the Feishu Drive folder of a requirement and make sure all artifact subfolders 01–07 exist (missing ones are created, so the numbering never has gaps); optionally sync every deliverable under it into those subfolders as Markdown documents.',
    parameters: {
      id: { type: 'string', required: true, description: 'Requirement id or code (REQ-2026-001).' },
      sync: { type: 'boolean', description: 'Whether to also write all deliverables into this folder (when omitted, follows the auto-archive switch in settings, default on).' },
    },
    async execute(args) {
      const state = store.snapshot()
      const key = String(args.id ?? '')
      const requirement = state.requirements.find(item => item.id === key || item.code === key)
      if (requirement === undefined) throw new Error(`no requirement ${key}`)
      const folder = await ensureReqFolder(store, requirement.id)
      if (String(folder.token ?? '').length === 0) {
        return `Failed to create the folder: ${folder.error ?? 'unknown reason'}`
      }
      const lines = [`Drive folder of requirement ${requirement.code}: ${folder.name}`, folder.url, kindFolderLine(folder)]
      if (wantsArtifactSync(state.config, args.sync)) {
        const report = await syncRequirementArtifacts(store, requirement.id)
        lines.push(`Deliverable archiving: ${report.total} in total, ${report.written} succeeded, ${report.failed} failed.`)
        for (const message of report.errors) lines.push(`- ${message}`)
      }
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_list',
    description: 'List work-board tasks, newest first. Filter by status or role. Read this before claiming work; the board is the shared truth between product, architect, developer and QA agents.',
    parameters: {
      status: { type: 'string', description: `Filter by status: ${STATUS_IDS.join(' / ')}` },
      role: { type: 'string', description: `Filter by role id (default whitelist: ${ROLE_IDS.join(' / ')}; for custom positions see config.roles)` },
      type: { type: 'string', description: `Filter by type: ${TASK_TYPES.join(' / ')}` },
      project: { type: 'string', description: 'Filter by project id.' },
      requirementId: { type: 'string', description: 'Filter by requirement id (show only the cards under one requirement).' },
      limit: { type: 'number', description: 'Max tasks to return (default 50).' },
    },
    async execute(args) {
      await store.ready
      const tasks = store.snapshot().tasks
        .filter(t => args.status === undefined || t.status === args.status)
        .filter(t => args.role === undefined || t.role === args.role)
        .filter(t => args.type === undefined || t.type === args.type)
        .filter(t => args.project === undefined || t.project === args.project)
        .filter(t => args.requirementId === undefined || t.requirementId === '' || t.requirementId === args.requirementId)
        .slice(0, Number.isFinite(args.limit) ? Math.max(1, Math.min(200, args.limit)) : 50)
      if (tasks.length === 0) return 'No matching cards on the work board.'
      // 注入函数的调用必须走 host.，直接写 taskLine 会 ReferenceError（2026-11-16 真实会话撞到）
      return [`${store.snapshot().tasks.length} cards on the work board, ${tasks.length} matching:`, ...tasks.map(item => host.taskLine(item))].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_get',
    description: 'Read one work-board task in full: requirement, v8 brief (goal, acceptance criteria, job, lane, retry count), artifacts, GitHub links, comments and status history.',
    parameters: { id: { type: 'string', required: true, description: 'Task id, e.g. t-1a2b3c4d' } },
    async execute(args) {
      await store.ready
      const task = store.snapshot().tasks.find(t => t.id === args.id)
      if (task === undefined) throw new Error(`no task ${args.id}`)
      return task
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_create',
    description: 'Create a work-board task. Use one task per unit of work a role agent can finish and be reviewed on.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short imperative title.' },
      requirement: { type: 'string', description: 'What the task involves: background, acceptance criteria, links.' },
      type: { type: 'string', description: `${CANONICAL_ITEM_TYPE_IDS.join(' | ')} (the canonical card kinds; the legacy DSH kinds requirement / dev / test / ops / design are still accepted and mapped onto them, and the default is requirement). Placement is checked on every create and update: a card with no parent sits directly under its project (epic, feature, story, idea, bug, spike, request); a task always needs a parent (feature, story, process, campaign or request); a process or campaign is a root and has no parent. Use bug for a defect: it starts in Pending Development and the owning agent is told to reproduce, find the root cause and fix it.` },
      severity: { type: 'string', description: 'For bug tasks: p0 | p1 | p2 | p3 (default p2, p0 auto-sets urgency to urgent).' },
      role: { type: 'string', description: 'Owning role id (default product / architect / dev / qa / ops; add custom positions to config.roles first)' },
      status: { type: 'string', description: `Initial status (default clarify): ${STATUS_IDS.join(' / ')}` },
      priority: { type: 'string', description: 'urgent | normal | relaxed (default normal)' },
      githubIssue: { type: 'string', description: 'Related GitHub issue URL or number.' },
      domain: { type: 'string', description: 'Business domain: the name of an ACTIVE domain from Settings → Domains (for example Software, Payments, Clinical / PHI), used to route the card to experts of the same domain. An unknown domain is refused.' },
      owner: { type: 'string', description: 'Human or agent accountable for the next step.' },
      project: { type: 'string', description: 'Project id (look it up with studio_project_list). With several projects in parallel, every card must be attached to a project.' },
      iteration: { type: 'string', description: 'Iteration id (belonging to the project above).' },
      service: { type: 'string', description: 'Service id: when a project has several services, specifies which service this change targets (decides which git path the worktree is cut from).' },
      parent: { type: 'string', description: 'Parent card id or code. Allowed placements: epic -> project or campaign; feature -> project, epic or campaign; story -> project, epic, feature, process, campaign or request; bug / spike -> project, epic, feature or campaign; task -> feature, story, process, campaign or request (a task ALWAYS needs a parent); idea -> project, process or campaign; process / campaign are roots and take no parent. A bug found on a story or task cannot be its child: leave parent empty and set links=[{kind:"discovered_from",target:<that card>}]. Self-parenting, cycles and nesting deeper than 8 levels are refused.' },
      dependsOn: { type: 'array', items: { type: 'string' }, description: 'BLOCKING dependencies: ids or codes of cards that must be Done before this card can be claimed. Self-edges, cycles and edges to this card\'s own ancestors are refused.' },
      links: { type: 'array', items: { type: 'object' }, description: 'NON-blocking links: [{ kind, target }] with kind one of relates_to / discovered_from / follow_on_of / duplicates / supersedes and target a card id or code.' },
      requirementId: { type: 'string', description: 'Which requirement to attach to (the REQ id). Once attached, a code is assigned automatically: requirement cards get "requirement code-NN" (REQ-2026-003-01), other types get DEV-001 / TEST-001 / BUG-001 etc.' },
      pointId: { type: 'string', description: 'Which feature point of the requirement to attach to (the traceability matrix aligns on it).' },
      dueAt: { type: 'number', description: 'Expected completion time (epoch milliseconds).' },
    },
    async execute(args) {
      const input = { ...args }
      if (input.requirementId !== undefined && String(input.requirementId).trim() !== '') {
        const snapshot = store.snapshot()
        const target = resolveRequirement(snapshot, input.requirementId)
        if (target === undefined) throw new Error(requirementRefHint(snapshot, input.requirementId))
        input.requirementId = target.id
      }
      const task = await host.createTask(store, input)
      return `Created ${task.id}: ${task.title} (${task.status}, ${task.role})${readbackTask(task.id)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_update',
    description: 'Move a task forward: change status, owning role, priority, artifacts or GitHub links, or write the handoff contract. Agents CANNOT change status or the blocked flag with this tool (use studio_emit_event); humans move cards in the panel. Every change is recorded in the task history.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      status: { type: 'string', description: `New column: ${STATUS_IDS.join(' / ')}` },
      role: { type: 'string', description: 'New owning role.' },
      priority: { type: 'string', description: 'urgent | normal | relaxed' },
      dependsOn: { type: 'array', items: { type: 'string' }, description: 'BLOCKING dependencies (replaces the list): cards that must be Done before this card can be claimed or dispatched. Self-edges, cycles and edges to this card\'s own ancestors are refused.' },
      parent: { type: 'string', description: 'Parent card id or code (empty string clears it). Type rules, self-parenting and cycles are validated.' },
      links: { type: 'array', items: { type: 'object' }, description: 'NON-blocking links (replaces the list): [{ kind, target }], kind = relates_to / discovered_from / follow_on_of / duplicates / supersedes.' },
      domain: { type: 'string', description: 'Domain name from Settings → Domains (active). An unknown domain is refused.' },
      blocked: { type: 'boolean', description: 'true = cannot continue, mark the card Blocked (it stays in its column, waiting for a person); false = unblock.' },
      blockedReason: { type: 'string', description: 'Why the work cannot continue (used together with blocked=true).' },
      githubIssue: { type: 'string', description: 'GitHub issue URL or number.' },
      githubPr: { type: 'string', description: 'GitHub pull request URL or number (the head commit is tracked by the control plane, not by you).' },
      artifacts: { type: 'array', items: { type: 'string' }, description: 'Deliverables: paths, documents or links (can also be registered separately with studio_task_artifact).' },
      project: { type: 'string', description: 'Project id.' },
      iteration: { type: 'string', description: 'Iteration id.' },
      service: { type: 'string', description: 'Service id (decides which git path the worktree uses).' },
      parent: { type: 'string', description: 'Parent task id.' },
      requirementId: { type: 'string', description: 'Re-attach to another requirement (the code is reassigned automatically).' },
      pointId: { type: 'string', description: 'Which feature point of the requirement to attach to (the traceability matrix aligns on it).' },
      override: { type: 'string', description: 'When pushing to "Done" while the exit gate has not passed, state the reason (recorded in the status history).' },
      dueAt: { type: 'number', description: 'Expected completion time (epoch milliseconds).' },
      releaseId: { type: 'string', description: 'Which release to attach to (release id; empty string = detach from the release).' },
      title: { type: 'string', description: 'Replace the title.' },
      /* 交接契约（产品定义 V1 必做第 5 条）：交给下一棒之前写清这五段；
         传 null 清空；不传就不动。派单提示词会先读它，再读最近评论。 */
      handoff: {
        type: 'object',
        description: 'Handoff contract: {decision, assumptions, openQuestions, risks, impactScope}. Fill in these five parts before handing over to the next person; pass null to clear.',
        properties: {
          decision: { type: 'string', description: 'Key decisions made in this leg (what was chosen and why)' },
          assumptions: { type: 'string', description: 'Assumptions relied on (what happens if they do not hold)' },
          openQuestions: { type: 'string', description: 'Questions still open / who needs to decide' },
          risks: { type: 'string', description: 'Risks and mitigations' },
          impactScope: { type: 'string', description: 'Impact scope: modules / APIs / data / users' },
        },
      },
    },
    async execute(args) {
      const { id, ...rest } = args
      if (rest.requirementId !== undefined && String(rest.requirementId).trim() !== '') {
        const snapshot = store.snapshot()
        const target = resolveRequirement(snapshot, rest.requirementId)
        if (target === undefined) throw new Error(requirementRefHint(snapshot, rest.requirementId))
        rest.requirementId = target.id
      }
      const task = await updateTask(store, id, { ...rest, by: rest.by })
      return `Updated ${task.id}: ${task.status} | ${task.title}${readbackTask(task.id)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_design',
    description: 'Record the design review on a card: drafts (name + link + note, max 8), which draft is chosen (chosenId), and the review status (pending | approved | changes_requested). The design gate requires status=approved **and** a chosen draft before entering development; the chosen draft is written into the developer\'s dispatch prompt. Partial updates are fine (merged, not overwritten).\n'
      + '**No self-approval**: the reviewer who sets approved cannot be the author of these drafts (submissions by the same person are rejected); another expert is needed, or approve as "User" in the panel.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      status: { type: 'string', description: 'pending | approved | changes_requested' },
      drafts: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Multiple drafts: each {id?, name, link, image?, note?} (replaced as a whole, at most 8 drafts)' },
      chosenId: { type: 'string', description: 'Id of the chosen draft; must be specified when there are several drafts' },
      link: { type: 'string', description: 'Design link for a single draft (legacy field, kept for compatibility)' },
      note: { type: 'string', description: 'Review comments' },
      by: { type: 'string', description: 'Who recorded it (your expert name).' },
    },
    async execute(args) {
      const patch = {}
      for (const key of ['status', 'drafts', 'chosenId', 'link', 'note']) {
        if (args[key] !== undefined) patch[key] = args[key]
      }
      const design = await saveTaskDesign(store, String(args.id ?? ''), patch, String(args.by ?? 'agent'))
      const chosen = (design?.drafts ?? []).find(item => item.id === design.chosenId)
      const label = { pending: 'In review', approved: 'Approved', changes_requested: 'Changes needed' }[design?.status] ?? design?.status ?? 'Not registered'
      return `Design: ${label}${chosen === undefined ? ` | ${(design?.drafts ?? []).length} drafts, none chosen` : ` | chosen "${chosen.name}"`}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_signoff',
    description: 'Optional: record an acceptance note on a card (or clear one). Cards no longer require a human sign-off: a card in Pending Acceptance with a clean exit gate is completed automatically by the dispatcher tick (src/host/auto-accept.js), and that record says "auto-acceptance". Requirement delivery still needs a human sign-off.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      note: { type: 'string', description: 'Acceptance conclusion: what was verified, the result, what is left over (required when signing).' },
      action: { type: 'string', description: 'sign (default) | clear' },
      by: { type: 'string', description: 'Who verified (a person).' },
    },
    async execute(args) {
      const id = String(args.id ?? '')
      const action = String(args.action ?? 'sign')
      const by = String(args.by ?? 'User').slice(0, 40)
      const note = String(args.note ?? '').slice(0, 600)
      await store.mutate(state => {
        const entry = state.tasks.find(item => item.id === id)
        if (entry === undefined) throw new Error(`no task ${id}`)
        // 子卡没完成的，主卡不许写验收结论（同 HTTP 路由的判据）。
        if (action !== 'clear') {
          const childBlockers = childTaskBlockers(state, entry)
          if (childBlockers.length > 0) throw new Error('Close out the child cards before signing the parent card: ' + childBlockers.join('; '))
        }
        if (action === 'clear') {
          entry.signoff = null
          entry.history.push({ at: Date.now(), by, status: entry.status, note: 'signoff-cleared' })
        } else {
          if (note.trim() === '') throw new Error('An acceptance sign-off needs a one-sentence conclusion: what was verified, what is left over')
          // 同上：卡片验收签字的调用方是 AI 会话，如实记 agent。
          entry.signoff = { by, at: Date.now(), note, actorKind: 'agent' }
          entry.history.push({ at: Date.now(), by, status: entry.status, note: `signoff：${note.slice(0, 80)}` })
        }
        entry.updatedAt = Date.now()
      })
      const task = store.snapshot().tasks.find(item => item.id === id)
      const gate = taskExitGate(store.snapshot(), task)
      return `${action === 'clear' ? 'Cancelled the sign-off of' : 'Signed off'} ${task.code || task.id} | exit gate: ${gate.ready ? 'passed' : `still missing ${gate.blockers.join('; ')}`}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_generate_cases',
    description: 'Generate **draft** test cases for this card from the requirement\'s "feature points + acceptance criteria" (de-duplicated by title, existing cases are not overwritten). Drafts have only a title and do not count towards coverage; to make them really runnable, use studio_task_add_cases to add method+path / command.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      by: { type: 'string', description: 'Who generated them, default User.' },
    },
    async execute(args) {
      const result = await host.addDraftCases(store, String(args.id ?? ''), String(args.by ?? 'User').slice(0, 40))
      if (result.added === 0 && result.reason !== '') return `No cases generated: ${result.reason}`
      return `Generated ${result.added} draft test cases (title only, not counted towards coverage; to make them runnable add method+path or command); this card now has ${result.total} in total.`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_add_cases',
    description: 'Write test cases **with executable assertions** into this card and trial-run the first one on the spot: if it does not pass, generation does not count as successful. API cases look like {title, method, path, body?, expectStatus, expectContains?}; shell cases like {title, command, expectExit?} (allowShell must be on in settings); database cases like {title, db:{file, sql, expectColumn?, expectValue?}} (allowDb must be on); browser cases like {title, browser:{url|path, expectText?, expectSelector?}} (allowBrowser must be on).\n'
      + '**Test tier**: each case may set tier=unit (unit test: runs the unit-test command) / integration (integration test: API, database, contract) / e2e (end-to-end: really opens a browser and walks a user path) / other (other probes). If omitted it is inferred from the assertion: browser→e2e, http/db→integration, shell depends on the command (unit runner→unit, playwright/cypress etc.→e2e). Code cards need executable cases on all three lines, or must state which tier does not apply with studio_task_test_plan.\n'
      + '**Same-name shells are upgraded in place**: when the card already has a same-name "title only" case (including suffix differences such as "(executable)"), assertions are **added to the original case**, keeping its id / feature point / acceptance criterion, and no duplicate is appended; same-name cases that are already executable are skipped.\n'
      + '**Feature point ownership**: each case may carry pointId (which requirement feature point it counts towards) and acceptanceId (which acceptance criterion it verifies; the matrix judges coverage per criterion by it); **if pointId is omitted it inherits the card\'s pointId** -- no need to repeat it on every case when a feature point has several cases.\n'
      + '**URL rule**: path may be relative (resolved against the test environment\'s baseUrl); full URLs accept only http(s).\n'
      + 'If any one case is invalid, the whole batch is rejected and nothing is written (the error names which case and why).',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      cases: {
        type: 'array',
        required: true,
        description: 'Array of cases: each must have a title, and one of: method + path + expectStatus (API), command (shell), db:{file,sql} (database) or browser:{url} (browser); may carry tier=unit|integration|e2e|other.',
        items: { type: 'object' },
      },
      env: { type: 'string', description: 'Test environment id, defaults to the default environment in settings.' },
      by: { type: 'string', description: 'Who wrote them, default "QA Expert".' },
    },
    async execute(args) {
      const result = await host.addAssertedCases(store, String(args.id ?? ''), args.cases, {
        env: args.env === undefined ? undefined : String(args.env),
        by: String(args.by ?? 'QA Expert').slice(0, 40),
      })
      const strength = result.strength ?? { total: 0, executable: 0, rate: null }
      const rate = strength.rate === null ? '—' : `${Math.round(strength.rate * 100)}%`
      const upgraded = Number(result.upgraded) || 0
      const lines = [
        `Wrote ${result.added} cases${upgraded > 0 ? `, and upgraded ${upgraded} same-name shells in place to executable (original id / ownership kept, no duplicates added)` : ''}${result.skipped > 0 ? ` (${result.skipped} skipped: same name as existing cases that are already executable)` : ''}; this card now has ${result.total}, of which ${strength.executable} are executable (${rate}).`,
      ]
      const verified = result.verified
      if (verified === null) {
        lines.push('No new cases to trial-run: all were same-name, existing cases are unchanged.')
      } else if (verified.ok) {
        lines.push(`Trial run passed: ${verified.title} → ${verified.status} (${verified.ms}ms).`)
      } else {
        lines.push(`**Trial run failed**: ${verified.title} → ${verified.error || 'no result returned'}.`)
        lines.push('This case is broken or the environment is wrong: fix the assertion/URL and call again; do not leave it for someone else to find.')
      }
      if (result.plan !== undefined) {
        lines.push(`Three-tier test progress: ${planLine(result.plan)}.`)
        const gaps = result.plan.gaps ?? []
        if (gaps.length > 0) lines.push(`Still missing: ${gaps.map(gap => `${gap.label} (${gap.why})`).join(', ')} -- add runnable cases, or use studio_task_test_plan to state "not applicable" with a reason.`)
        else lines.push('All three lines have executable cases.')
      }
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_test_plan',
    description: 'Record the test plan of this card: which of the three lines (unit / integration / end-to-end) **really does not apply** (a reason is required).'
      + ' Without tiers it is read-only: returns the progress and gaps of the three lines.\n'
      + ' Why it exists: the exit gate of a code card requires "every line either has an executable case or is stated as not applicable" --'
      + ' a "not applicable" without a reason looks exactly like "forgot to test", so not-applicable must carry a convincing reason.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      tiers: {
        type: 'array',
        description: 'Declare which tiers do not apply: [{tier:"unit"|"integration"|"e2e", applicable:false, reason:"why it cannot be verified"}]. applicable=true restores the tier to applicable (its reason is cleared).',
        items: { type: 'object' },
      },
      by: { type: 'string', description: 'Who wrote it (your expert name).' },
    },
    async execute(args) {
      const id = String(args.id ?? '')
      const by = String(args.by ?? 'QA Expert').slice(0, 40)
      const patch = Array.isArray(args.tiers) ? args.tiers : []
      if (patch.length > 0) {
        const before = store.snapshot().tasks.find(item => item.id === id)
        if (before === undefined) throw new Error(`no task ${id}`)
        const applied = applyTierDeclarations(before.testPlan, patch, { by, at: Date.now() })
        if (applied.errors.length > 0) throw new Error(`Test plan not written: ${applied.errors.join('; ')}`)
        if (applied.changed > 0) {
          await store.mutate(state => {
            const task = state.tasks.find(item => item.id === id)
            if (task === undefined) throw new Error(`no task ${id}`)
            task.testPlan = applied.plan
            task.updatedAt = Date.now()
          })
        }
      }
      const task = store.snapshot().tasks.find(item => item.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      const plan = testPlanSummary(task.cases ?? [], task.testPlan)
      const lines = [`Three-tier test progress: ${planLine(plan)}.`]
      if (patch.length > 0) {
        const text = plan.tiers
          .filter(row => REQUIRED_TIERS.includes(row.tier))
          .map(row => (row.applicable === false ? `${TIER_LABEL[row.tier]} not applicable (${row.reason})` : `${TIER_LABEL[row.tier]} applicable`))
          .join('、')
        lines.push(`Test plan recorded: ${text}.`)
      }
      lines.push(plan.gaps.length === 0 ? 'All three lines have executable cases (or are stated as not applicable).' : gapMessage(plan.gaps) + '.')
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_bug_duplicate',
    description: 'Mark one bug as a duplicate of another (pass an empty targetId to cancel the duplicate marker).',
    parameters: {
      id: { type: 'string', required: true, description: 'The duplicate bug.' },
      targetId: { type: 'string', description: 'Id of the primary bug to keep.' },
      by: { type: 'string', description: 'Who made the judgement.' },
    },
    async execute(args) {
      const task = await host.markDuplicate(store, String(args.id ?? ''), String(args.targetId ?? ''), String(args.by ?? 'User').slice(0, 40))
      return task.duplicateOf === '' ? `${task.code || task.id} duplicate marker cancelled.` : `${task.code || task.id} marked as a duplicate; the primary bug is ${task.duplicateOf}.`
    },
  }))

  register(defineStudioTool({
    name: 'studio_dashboard',
    description: 'Dashboard health check: overdue, blocked, bug SLA exceeded, exit gate blocked, pipeline failures, requirements/releases stuck, integration errors, all in one view.',
    parameters: {},
    async execute() {
      const board = buildDashboard(store.snapshot())
      const risks = board.risks
      const lines = [
        `${board.scope.open} open / ${board.scope.tasks} total; Pending Review ${board.flow.review}, Pending Testing ${board.flow.test}, Pending Acceptance ${board.flow.accept}; done today ${board.flow.doneToday}, last 7 days ${board.flow.doneWeek}.`,
        `Risks: overdue ${risks.overdue} · blocked ${risks.blocked} · bug SLA exceeded ${risks.slaOverdue} · exit gate blocked ${risks.gateFailed} · pipeline failed ${risks.pipelineFailed} · requirement stuck ${risks.requirementBlocked} · release stuck ${risks.releaseBlocked} · integration errors ${risks.integrationsBroken}`,
        `AI is running ${board.ai.running} sessions, ${board.ai.todayRuns} dispatches today.`,
      ]
      for (const [key, label] of [['overdue', 'Overdue'], ['blocked', 'Blocked'], ['slaOverdue', 'Bug SLA exceeded'], ['gateFailed', 'Exit gate blocked'], ['pipelineFailed', 'Pipeline failed']]) {
        const items = board.list[key] ?? []
        if (items.length === 0) continue
        lines.push(`${label}：${items.map(item => `${item.code || item.id} ${item.title}`).join('；')}`)
      }
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_workload',
    description: 'How much work each expert has: running, open, done in the last 7 days, overdue bugs.',
    parameters: {},
    async execute() {
      const dispatcher = host.getActiveDispatcher()
      const running = dispatcher === undefined ? [] : [...dispatcher.running.values()]
      const report = host.workloadReport(store.snapshot(), running)
      const lines = report.experts.filter(item => item.enabled).map(item => `${item.name}: running ${item.running} · open ${item.open} · done in 7d ${item.done7d}${item.overdue > 0 ? ` · overdue bugs ${item.overdue}` : ''}`)
      return lines.length === 0 ? 'No experts configured yet.' : [`${report.busy} experts running at the same time.`, ...lines].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_burndown',
    description: 'Remaining cards per day over the last N days (reconstructed from creation and completion times), with project filter.',
    parameters: {
      days: { type: 'string', description: '7 / 14 / 30, default 14.' },
      project: { type: 'string', description: 'Project id; leave empty for all.' },
    },
    async execute(args) {
      const report = host.burndownReport(store.snapshot(), { days: args.days ?? '', project: args.project ?? '' })
      const lines = report.series.map(point => `${point.day}: ${point.remaining} remaining (${point.created} created cumulative · ${point.done} done cumulative)`)
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_costs',
    description: 'AI execution cost: dispatch count, average duration, grouped by expert / model / prompt version (the host does not return tokens, so it is timed per run).',
    parameters: {},
    async execute() {
      const summary = runSummary()
      if (summary.total === 0) return 'No dispatch records yet.'
      const lines = [
        `${summary.total} dispatches (${summary.finished} finished), average ${Math.round(summary.avgMs / 1000)} s.`,
        `By expert: ${summary.byExpert.map(item => `${item.key} ${item.runs}`).join(' · ')}`,
        `By model: ${summary.byModel.map(item => `${item.key} ${item.runs}`).join(' · ')}`,
        `By prompt version: ${summary.byPromptVersion.map(item => `${item.key} ${item.runs}`).join(' · ')}`,
      ]
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_release_list',
    description: 'List releases with their gate status (can it ship? what is still open). Use this before publishing anything.',
    parameters: {},
    async execute() {
      const state = store.snapshot()
      if (state.releases.length === 0) return 'No releases yet. Create a release first, then attach cards to it.'
      const lines = state.releases.map(item => {
        const gate = host.releaseGate(state, item)
        const label = RELEASE_STATUS_LABEL[item.status] ?? item.status
        const head = `${item.version || item.id} ${item.name} | ${label} | cards ${gate.stats.done}/${gate.stats.tasks}`
        const tail = gate.blockers.length > 0 ? ` | Blockers: ${gate.blockers.join('; ')}` : ' | gate passed'
        return `- ${head}${tail}`
      })
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_release_get',
    description: 'One release in detail: its cards, gate blockers and the generated release notes.',
    parameters: {
      id: { type: 'string', required: true, description: 'Release id or version.' },
    },
    async execute(args) {
      const state = store.snapshot()
      const wanted = String(args.id ?? '')
      const release = state.releases.find(item => item.id === wanted || item.version === wanted)
      if (release === undefined) throw new Error(`no release ${wanted}`)
      const gate = host.releaseGate(state, release)
      const tasks = state.tasks.filter(task => task.releaseId === release.id)
      const lines = [
        `${release.version || release.id} ${release.name}｜${RELEASE_STATUS_LABEL[release.status] ?? release.status}`,
        `${tasks.length} cards: ${tasks.map(task => `${task.code || task.id}(${task.status})`).join(', ') || 'none'}`,
        gate.blockers.length === 0 ? 'Gate: passed' : `Gate: failed -- ${gate.blockers.join('; ')}`,
        gate.warnings.length === 0 ? '' : `Warnings: ${gate.warnings.join('; ')}`,
        release.notes === '' ? 'Release notes: not generated yet' : `Release notes:\n${release.notes.slice(0, 2000)}`,
      ].filter(line => line !== '')
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_release_save',
    description: 'Create or update a release (version). Version strings are locked once released or rolled back.',
    parameters: {
      id: { type: 'string', description: 'Existing release id (omit to create).' },
      version: { type: 'string', description: 'For example v1.3.0' },
      name: { type: 'string', description: 'Release name, for example "First points-redemption release"' },
      project: { type: 'string', description: 'Which project it belongs to (project id).' },
      owner: { type: 'string', description: 'Release owner.' },
      plannedAt: { type: 'number', description: 'Planned release time (epoch milliseconds).' },
      status: { type: 'string', description: `draft | candidate | approved（${RELEASE_STATUS_LABEL.draft} / ${RELEASE_STATUS_LABEL.candidate} / ${RELEASE_STATUS_LABEL.approved}）` },
    },
    async execute(args) {
      const incoming = sanitizeRelease({ ...args, id: args.id ?? args.version ?? args.name })
      if (incoming === null) throw new Error('A release needs at least version or name')
      let saved = null
      await store.mutate(state => {
        const existing = state.releases.find(item => item.id === incoming.id)
        if (existing === undefined) {
          saved = { ...incoming, createdAt: Date.now(), updatedAt: Date.now() }
          state.releases.push(saved)
          return
        }
        existing.name = incoming.name === '' ? existing.name : incoming.name
        existing.project = incoming.project
        existing.owner = incoming.owner
        existing.plannedAt = incoming.plannedAt
        if (existing.status !== 'released' && existing.status !== 'rolled_back') existing.status = incoming.status
        existing.updatedAt = Date.now()
        saved = { ...existing }
      })
      return `Saved release ${saved.version || saved.id} (${RELEASE_STATUS_LABEL[saved.status] ?? saved.status})`
    },
  }))

  register(defineStudioTool({
    name: 'studio_release_publish',
    description: 'Publish a release. Refuses when the gate is not clean: open cards, blocked cards, open bugs or failing cases all block it.',
    parameters: {
      id: { type: 'string', required: true, description: 'Release id or version.' },
      by: { type: 'string', description: 'Who publishes it.' },
    },
    async execute(args) {
      const wanted = String(args.id ?? '')
      const by = String(args.by ?? 'agent').slice(0, 120)
      let saved = null
      await store.mutate(state => {
        const release = state.releases.find(item => item.id === wanted || item.version === wanted)
        if (release === undefined) throw new Error(`no release ${wanted}`)
        if (release.status === 'released') throw new Error('This release has already been published')
        const gate = host.releaseGate(state, release)
        if (!gate.ready) throw new Error(`Gate not passed: ${gate.blockers.join('; ')}`)
        release.status = 'released'
        release.releasedAt = Date.now()
        release.approveBy = release.approveBy === '' ? by : release.approveBy
        release.approveAt = release.approveAt === 0 ? Date.now() : release.approveAt
        release.notes = release.notes === '' ? host.releaseNotes(state, release) : release.notes
        release.deployLog = [...(release.deployLog ?? []), {
          at: Date.now(), by, action: 'publish', note: `tag ${release.tagName || '—'}`,
        }].slice(-200)
        release.updatedAt = Date.now()
        saved = { ...release }
      })
      return `Published ${saved.version || saved.id}:\n${saved.notes.slice(0, 1500)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_release_gray',
    description: 'Manage staged rollout batches on a release: add a batch (percent), mark one as running/passed, or roll a batch back (which rolls the whole release back). Use it instead of claiming "staged rollout in progress" without a record.',
    parameters: {
      id: { type: 'string', required: true, description: 'Release id or version.' },
      action: { type: 'string', enum: ['add', 'start', 'advance', 'rollback'], description: 'add a batch / mark it running / mark it passed / roll back.' },
      batchId: { type: 'string', description: 'Target batch id (needed except when adding).' },
      name: { type: 'string', description: 'Batch name when adding, e.g. Beta users 10%.' },
      percent: { type: 'number', description: 'Traffic percent when adding (1-100).' },
      note: { type: 'string', description: 'Conclusion or rollback reason.' },
      by: { type: 'string', description: 'Who did it.' },
    },
    async execute(args) {
      const wanted = String(args.id ?? '')
      const action = String(args.action ?? 'add')
      const by = String(args.by ?? 'agent').slice(0, 120)
      const note = String(args.note ?? '').slice(0, 600)
      let saved = null
      let gate = null
      await store.mutate(state => {
        const release = state.releases.find(item => item.id === wanted || item.version === wanted)
        if (release === undefined) throw new Error(`no release ${wanted}`)
        const batches = release.grayBatches ?? []
        if (action === 'add') {
          if (batches.length >= 20) throw new Error('At most 20 staged rollout batches')
          const percent = Math.max(0, Math.min(100, Number(args.percent) || 0))
          if (percent <= 0) throw new Error('The staged rollout percentage must be greater than 0, e.g. 10')
          batches.push({
            id: `g-${Date.now().toString(36)}`,
            name: String(args.name ?? '').slice(0, 120) || `Batch ${batches.length + 1} ${percent}%`,
            percent,
            status: 'pending',
            by,
            at: Date.now(),
            note,
          })
        } else {
          const target = batches.find(item => item.id === String(args.batchId ?? ''))
          if (target === undefined) throw new Error('Staged rollout batch not found')
          if (action === 'advance') {
            target.status = 'passed'
            target.at = Date.now()
          } else if (action === 'start') {
            target.status = 'running'
            target.at = Date.now()
          } else if (action === 'rollback') {
            if (note === '') throw new Error('A staged rollout rollback needs a reason')
            target.status = 'rolled_back'
            target.at = Date.now()
            target.note = note
            release.status = 'rolled_back'
            release.rollbackReason = `Staged rollout "${target.name}" rolled back: ${note}`
          } else {
            throw new Error(`unknown gray action: ${action}`)
          }
          target.by = by
        }
        release.grayBatches = batches
        release.deployLog = [...(release.deployLog ?? []), {
          at: Date.now(), by, action: `gray-${action}`, note: note || `${batches.length} batches`,
        }].slice(-200)
        release.updatedAt = Date.now()
        saved = { ...release }
        gate = host.releaseGate(state, release)
      })
      return [
        `${saved.version || saved.id}: staged rollout ${saved.grayBatches.length} batches (${saved.grayBatches.filter(item => item.status === 'passed').length} passed)`,
        ...saved.grayBatches.map(item => `- ${item.name} ${item.percent}% · ${item.status}`),
        gate.warnings.length > 0 ? `Warnings: ${gate.warnings.join('; ')}` : 'Gate has no warnings',
      ].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_block',
    description: 'Flag a task as blocked: it stays in its current column, stops being auto-dispatched, and waits for a human to decide how to continue. Always give a concrete reason.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      reason: { type: 'string', required: true, description: 'What exactly is blocking this (missing info, permission, dependency, failing test...).' },
      until: { type: 'string', description: 'Optional: which automatically checkable condition you are waiting for -- human-signoff (manual acceptance sign-off) / sub-cards-done (all child cards done). Once set, the system unblocks automatically when the condition is met and nobody has to click again; if omitted it is a purely manual judgement.' },
    },
    async execute(args) {
      const reason = text(args.reason, 500) ?? ''
      if (reason === '') throw new Error('reason is required')
      const task = await updateTask(store, args.id, { blocked: true, blockedReason: reason, blockedUntil: args.until, by: 'agent' })
      host.getActiveDispatcher()?.abortTask?.(task.id, undefined, 'agent')
      return `Marked ${task.id} as blocked (stopped at "${STATUSES.find(s => s.id === task.status)?.label ?? task.status}"): ${reason}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_unblock',
    description: 'Clear the blocked flag after a human decided how to continue.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      note: { type: 'string', description: 'How to continue, for the record.' },
    },
    async execute(args) {
      const task = await updateTask(store, args.id, { blocked: false, by: 'agent' })
      return `Unblocked ${task.id}: ${task.title}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_mention',
    description: 'Dispatch a card to an expert / team / role slot on the spot (equivalent to @-mentioning them in a comment, without having to write a comment and hope).'
      + ' target accepts a name or an id; kind may restrict to expert / team / role. instruction is the opening line for this dispatch.'
      + ' Note: this is still **dispatching work** (the work-station prompt), not "opening a session with an expert" -- for that use studio_session_start.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      target: { type: 'string', required: true, description: 'Expert name / expert id / team name / team id (a leading @ is ignored)' },
      kind: { type: 'string', description: 'Restrict the target type: expert | team | role (omitted = the name/id matches experts and teams)' },
      instruction: { type: 'string', description: 'Opening line for this dispatch (spliced into the prompt)' },
    },
    async execute(args) {
      const dispatcher = host.getActiveDispatcher()
      if (dispatcher === undefined) throw new Error('The dispatch engine is not ready yet (it takes a few seconds after startup), try again shortly')
      const config = store.snapshot().config
      const resolved = resolveMentionTarget(config, args.target, String(args.kind ?? ''))
      if (resolved.error !== undefined) throw new Error(resolved.error)
      const mention = resolved.mention
      const instruction = String(args.instruction ?? '')
      await dispatcher.dispatchMention(String(args.id ?? ''), mention, instruction)
      const tail = instruction.trim() === '' ? '' : `, opening line: ${instruction.trim().slice(0, 80)}`
      return `Dispatched ${String(args.id ?? '')} to ${resolved.label} (${mention.kind}:${mention.id})${tail}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_comment',
    description: 'Add / edit / remove a comment on a task. Comments are the durable conversation between role agents and humans.\n'
      + 'action=add (default) appends one; action=update edits one (needs commentId + the new body; edited ones keep history); action=remove deletes one (needs commentId, also keeps history).',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      body: { type: 'string', description: 'Comment text (markdown). Required for action=add / update.' },
      author: { type: 'string', description: 'Author label, e.g. Developer or Alice (default agent).' },
      action: { type: 'string', description: 'add | update | remove (default add)' },
      commentId: { type: 'string', description: 'For action=update / remove: id of the comment to edit or delete' },
    },
    async execute(args) {
      const action = String(args.action ?? 'add')
      if (action === 'update') {
        const out = await updateTaskComment(store, args.id, args.commentId, args.body, String(args.author ?? 'agent'))
        return `Edited comment ${String(args.commentId)} (history kept)${readbackTask(String(args.id))}`
      }
      if (action === 'remove') {
        await removeTaskComment(store, args.id, args.commentId, String(args.author ?? 'agent'))
        return `Deleted comment ${String(args.commentId)} (history kept)${readbackTask(String(args.id))}`
      }
      const { task, mentions } = await commentTask(store, args.id, args.body, args.author, 'agent')
      const dispatched = []
      if (host.getActiveDispatcher() !== undefined) {
        for (const mention of mentions) {
          try {
            await host.getActiveDispatcher().dispatchMention(task.id, mention, String(args.body ?? ''))
            dispatched.push(`${mention.kind}:${mention.id}`)
          } catch (error) {
            dispatched.push(`${mention.kind}:${mention.id} failed: ${error?.message ?? error}`)
          }
        }
      }
      const tail = dispatched.length > 0 ? ` Notified ${dispatched.join(', ')}.` : ''
      return `Commented on ${task.id}, now ${task.comments.length} comments.${tail}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_project_save',
    description: 'Create or update a business project and its services. A project groups cards; a service is one deployable thing with its own local git path and base branch, and a card picks a service so its worktree is cut from that service. Partial update: only the fields you pass are changed. Pass services to replace the whole service list (each needs a name; repoPath is the local checkout used for worktrees).',
    parameters: {
      id: { type: 'string', description: 'Project id; omit when creating (derived from the name).' },
      name: { type: 'string', description: 'Project name, e.g. Order Center.' },
      key: { type: 'string', description: 'Short code shown on cards, e.g. ORD.' },
      description: { type: 'string', description: 'What this project does, for whom.' },
      lead: { type: 'string', description: 'Business owner.' },
      status: { type: 'string', description: 'active | archived.' },
      repoPath: { type: 'string', description: 'Default local git path when cards do not pick a service.' },
      baseBranch: { type: 'string', description: 'Default base branch, e.g. main.' },
      services: {
        type: 'array',
        description: 'Replace the service list. Example: [{"name":"order-service","repoPath":"/srv/repos/order","baseBranch":"main"}].',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Service name, e.g. order-service.' },
            repoPath: { type: 'string', description: 'Local git checkout for this service (worktree base).' },
            baseBranch: { type: 'string', description: 'Base branch, default main.' },
            repoId: { type: 'string', description: 'Optional GitHub repository id from the repository settings.' },
            dependsOn: {
              type: 'array',
              description: 'Service ids in this project that must be finished first, e.g. ["order-service"]. Cards on this service cannot pass the exit gate while those services still have open cards.',
              items: { type: 'string' },
            },
          },
          required: ['name'],
        },
      },
    },
    async execute(args) {
      await store.ready
      const input = args ?? {}
      const existing = store.snapshot().config.projects ?? []
      const wantedId = cleanId(input.id ?? input.name, 'proj')
      const before = existing.find(item => item.id === wantedId)
      const merged = {
        ...(before ?? {}),
        id: wantedId,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.key !== undefined ? { key: input.key } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.lead !== undefined ? { lead: input.lead } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.repoPath !== undefined ? { repoPath: input.repoPath } : {}),
        ...(input.baseBranch !== undefined ? { baseBranch: input.baseBranch } : {}),
        ...(Array.isArray(input.services) ? { services: input.services } : {}),
      }
      if (before === undefined && (merged.name === undefined || String(merged.name).trim() === '')) {
        throw new Error('A new project needs a name')
      }
      await host.applyConfig(store, { projects: host.upsertById(existing, merged) })
      const saved = (store.snapshot().config.projects ?? []).find(item => item.id === wantedId)
      const lines = [`Saved project ${saved?.id} ${saved?.name} (${saved?.key || 'no key'})`]
      const services = saved?.services ?? []
      if (services.length === 0) lines.push(`Services: none (worktree uses the default directory ${saved?.repoPath || 'not configured'})`)
      else {
        lines.push(`Services (${services.length}):`)
        for (const service of services) {
          lines.push(`- ${service.id} ${service.name}: ${service.repoPath || 'no path configured'} · baseline ${service.baseBranch}${service.repoId ? ` · GitHub ${service.repoId}` : ''}${(service.dependsOn ?? []).length > 0 ? ` · depends on ${(service.dependsOn ?? []).join(', ')}` : ''}`)
        }
      }
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_project_list',
    description: 'List the company projects (with their iterations) and the per-project workload: how many cards in each column, how many blocked, overdue, open defects, checklist progress and average cycle time. Read this when you need to know which project a card belongs to or how loaded a project is.',
    parameters: {},
    async execute() {
      await store.ready
      const state = store.snapshot()
      const metrics = host.buildMetrics(state)
      const lines = ['Projects:']
      for (const item of metrics.projects) {
        const m = item.metrics
        const iters = (item.iterations ?? []).map(iter => `${iter.name}${iter.status === 'active' ? '(active)' : ''}`).join(', ') || 'none'
        const svcs = (item.services ?? []).map(svc => `${svc.name}${svc.repoPath ? `→${svc.repoPath}` : '(no path configured)'}`).join(', ') || (item.repoPath ? `default directory ${item.repoPath}` : 'none')
        lines.push(`- ${item.id} ${item.name}${item.key ? ` [${item.key}]` : ''}: ${m.total} cards (Clarify ${m.byStatus.clarify}/Design ${m.byStatus.design}/Pending Development ${m.byStatus.dev_ready}/In Development ${m.byStatus.dev}/Pending Testing ${m.byStatus.test}/Pending Acceptance ${m.byStatus.accept}/Done ${m.byStatus.done}) · blocked ${m.blocked} · overdue ${m.overdue} · open bugs ${m.bugs} · checklist ${m.checklist.done}/${m.checklist.total} · average cycle ${m.avgCycleMs > 0 ? `${Math.round(m.avgCycleMs / 3600000)} h` : '—'} · iterations: ${iters} · services: ${svcs}`)
      }
      if (metrics.projects.length === 0) lines.push('(No projects configured yet; all cards are under "Unassigned project")')
      lines.push(`Unassigned project: ${metrics.unassigned.total} cards`)
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_analytics',
    description: 'Read the delivery analytics: first-pass rate, rework rate (how often cards go backwards), cycle-time distribution and median/p90, how long cards sit in each column, throughput of the last 14 days, and how much AI output was accepted (deliverables accepted vs registered, coding reviews approved, unit-test pass rate). Use it when someone asks how the team is doing, not for a single card.',
    parameters: {
      days: { type: 'number', description: 'Window in days: 7, 30 or 90. Default 30.' },
      project: { type: 'string', description: 'Business project id; omit for the whole board.' },
    },
    async execute(args) {
      await store.ready
      const analytics = host.buildAnalytics(store.snapshot(), { days: args?.days, project: args?.project })
      const lines = [
        `Scope: last ${analytics.days} days${analytics.project === '' ? '' : ` · project ${analytics.project}`}, ${analytics.scope.tasks} cards (${analytics.scope.done} done)`,
        `First-pass rate: ${Math.round(analytics.rework.firstPassRate * 100)}% (share of done cards that never moved backwards)`,
        `Rework rate: ${Math.round(analytics.rework.rate * 100)}% (${analytics.rework.reworked}/${analytics.rework.moved} cards moved backwards; review rejected ${analytics.rework.reviewRework} times, test rejected ${analytics.rework.testRework} times)`,
        `Cycle: average ${analytics.cycle.avgDays.toFixed(1)} days · median ${analytics.cycle.medianDays.toFixed(1)} days · P90 ${analytics.cycle.p90Days.toFixed(1)} days`,
        `Cycle distribution: ${analytics.cycle.buckets.map(bucket => `${bucket.label} ${bucket.count} cards`).join(' / ')}`,
        `AI deliverables: ${analytics.ai.artifactsAi}/${analytics.ai.artifactsTotal} registered by experts (${Math.round(analytics.ai.aiShare * 100)}%), of which ${Math.round(analytics.ai.acceptedRate * 100)}% accepted by people; ${analytics.ai.emptyBody} without a body`,
        `AI Coding: ${analytics.ai.codingTasks} cards have run records, ${analytics.ai.codingApproved} review-approved, ${analytics.ai.codingChanges} with changes requested, ${analytics.ai.merged} merged; unit tests ${analytics.ai.unitPassed}/${analytics.ai.unitTests}`,
        `Time in column (average): ${analytics.columns.filter(column => column.cards > 0).map(column => `${column.label} ${column.avgDays.toFixed(1)} days`).join(' / ')}`,
      ]
      if (analytics.rework.worst.length > 0) {
        lines.push(`Cards with the most rework: ${analytics.rework.worst.map(item => `${item.code || item.id} (moved back ${item.backward} times)`).join('; ')}`)
      }
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_artifact',
    description: 'Register or update a deliverable on a task: the design doc, the MR, the test report, the release note. Every stage must leave something the next person can open and check.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      action: { type: 'string', description: 'add | update | remove (default add)' },
      artifactId: { type: 'string', description: 'Required for update / remove.' },
      kind: { type: 'string', description: `requirement | design | mr | cases | report | release | doc | screenshot | other` },
      title: { type: 'string', description: 'What this deliverable is.' },
      ref: { type: 'string', description: 'Path or URL (e.g. ~/dsh-workspace/docs/x.md or the MR link).' },
      content: { type: 'string', description: 'Deliverable body (Markdown). This is what gets written into the Drive document; if omitted there is only a title and metadata.' },
      by: { type: 'string', description: 'Registrant: fill in your own expert name (e.g. "Architect"). The board uses it to tell AI output from manual registration.' },
      sync: { type: 'boolean', description: 'Whether to sync to Feishu Drive right after registering (the .md document under the requirement folder). When omitted, follows the setting "auto-archive when experts register deliverables" (config.feishu.autoSyncArtifacts, default on); pass false to skip once.' },
      stage: { type: 'string', description: `Which column produced it: ${STATUS_IDS.join(' / ')}` },
      status: { type: 'string', description: 'draft | delivered | accepted' },
    },
    async execute(args) {
      const action = String(args.action ?? 'add')
      /* 只把**传进来的**字段放进补丁：以前这里无条件写全 7 个键，没传的就是 undefined，
         展开时会把已有值覆盖成 undefined，sanitize 再补默认值 —— 于是「只改标题」一次
         就把 ref / content / stage / by 全清空（issue #107）。 */
      const patch = {}
      for (const key of ['kind', 'title', 'ref', 'content', 'stage', 'status', 'by']) {
        if (args[key] !== undefined && args[key] !== null) patch[key] = args[key]
      }
      if (action === 'add' && patch.by === undefined) patch.by = 'agent'
      /* store.mutate 返回的是整份 state（见 store.js 的注释），不是回调的返回值。
         以前这里把它当任务对象用，于是写完之后读 task.artifacts 抛 TypeError —— 报错但真写了，
         用户重试一次就多一条重复产物（issue #8）。改成在回调里把任务对象带出来。 */
      let updated = null
      let touchedId = ''
      await store.mutate(state => {
        const target = state.tasks.find(t => t.id === args.id)
        if (target === undefined) throw new Error(`no task ${args.id}`)
        if (action === 'add') {
          /* 上限要和路由（/task/artifact）用同一把尺子：以前这里写死 slice(0, 40)，
             到顶时砍掉的是「刚加的这一件」——工具还回「已更新」，交付物却没了。
             现在到顶直接报错，让人去删过期的，而不是静默丢数据。 */
          const maxArtifacts = Math.max(1, Number(state.config?.limits?.artifactsPerTask) || 40)
          if ((target.artifacts ?? []).length >= maxArtifacts) throw new Error(`A card can have at most ${maxArtifacts} deliverables: delete outdated ones before adding more`)
          const created = sanitizeArtifact({ ...patch, at: Date.now() }, target.artifacts.length)
          if (created === undefined) throw new Error('A deliverable needs at least a title')
          created.at = Date.now()
          target.artifacts = [...target.artifacts, created]
          touchedId = created.id
        } else if (action === 'remove') {
          target.artifacts = target.artifacts.filter(item => item.id !== args.artifactId)
        } else {
          const wantedId = String(args.artifactId ?? '')
          if (!(target.artifacts ?? []).some(item => item.id === wantedId)) throw new Error(`Deliverable "${wantedId}" not found`)
          target.artifacts = target.artifacts.map(item => (item.id === wantedId ? sanitizeArtifact({ ...item, ...patch }, target.artifacts.indexOf(item)) : item))
          touchedId = wantedId
        }
        target.updatedAt = Date.now()
        updated = target
      })
      const task = updated
      if (task === null) throw new Error(`no task ${args.id}`)
      /* 只同步这一次动过的那一件。以前 add 不带 artifactId 时会把 40 件全部重传一遍，
         到顶那次还会因为新件被砍掉而"同步了 40 件旧货"。 */
      const wanted = action === 'remove' || touchedId === '' ? [] : (task.artifacts ?? []).filter(item => item.id === touchedId)
      if (wantsArtifactSync(store.snapshot().config, args.sync) && wanted.length > 0) {
        const notes = []
        for (const item of wanted) {
          try {
            const doc = await syncArtifact(store, task.id, item.id)
            const where = doc?.provider === 'weknora' ? 'knowledge base' : 'Drive'
            const link = String(doc?.url ?? '').trim()
            notes.push(link === '' ? `Archived to ${where}: ${String(doc?.name ?? '') || item.title}` : `Archived to ${where}: ${link}`)
          } catch (error) {
            notes.push(`Archiving failed: ${String(error?.message ?? error).slice(0, 160)}`)
          }
        }
        return [`Updated the deliverables of ${task.id}, now ${task.artifacts.length}.`, ...notes, readbackArtifacts(task.id)].filter(Boolean).join('\n')
      }
      return `Updated the deliverables of ${task.id}, now ${task.artifacts.length}.${readbackArtifacts(task.id)}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_check',
    description: 'Tick off (or reopen) an item on the task acceptance checklist, and add new items. Do this as you actually produce each deliverable — the checklist is what "done" means.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      action: { type: 'string', description: 'toggle | add (default toggle)' },
      itemId: { type: 'string', description: 'Checklist item id (from studio_task_get).' },
      text: { type: 'string', description: 'For action=add: the item text.' },
      done: { type: 'boolean', description: 'Explicit state; omit to toggle.' },
      note: { type: 'string', description: 'Evidence: command output, file path, test result.' },
      by: { type: 'string', description: 'Who ticked it (your expert name).' },
    },
    async execute(args) {
      const action = String(args.action ?? 'toggle')
      const snapshot = await store.mutate(state => {
        const target = state.tasks.find(t => t.id === args.id)
        if (target === undefined) throw new Error(`no task ${args.id}`)
        if (action === 'add') {
          const text = String(args.text ?? '').trim().slice(0, 200)
          if (text.length === 0) throw new Error('text is required')
          target.checklist.push({ id: `c${target.checklist.length + 1}-${randomBytes(2).toString('hex')}`, text, done: false, by: '', at: 0, note: '' })
          /* 卡和功能点各写各的会脱节：卡上补的清单项顺手回写到需求的功能点（重复不写）。 */
          appendPointAcceptance(state, target, text)
        } else {
          target.checklist = target.checklist.map(item => {
            if (item.id !== args.itemId) return item
            const done = typeof args.done === 'boolean' ? args.done : !item.done
            return { ...item, done, by: done ? String(args.by ?? 'agent') : '', at: done ? Date.now() : 0, note: String(args.note ?? item.note ?? '').slice(0, 400) }
          })
        }
        target.updatedAt = Date.now()
        return target
      })
      const task = snapshot.tasks.find(entry => entry.id === args.id)
      const done = task.checklist.filter(item => item.done).length
      return `${task.id} acceptance checklist ${done}/${task.checklist.length}:\n${task.checklist.map(item => `${item.done ? '☑' : '☐'} ${item.id} ${item.text}${item.note ? ` (${item.note})` : ''}`).join('\n')}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_coding',
    description: 'Record the AI-coding execution record on a task: which coding agent/model, which branch, the commits, the changed files, unit-test results, and the review decision. Call this when you finish implementing (dev column) and when you finish reviewing (review column) — the board shows it as the coding trail, and "done" without it is not auditable.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      action: { type: 'string', description: 'update (default) | review | merge | clear' },
      agent: { type: 'string', description: 'Coding agent you used, e.g. "claude-code", "deepseek-v4.1-flash editing files directly".' },
      model: { type: 'string', description: 'Model name if different from the agent.' },
      branch: { type: 'string', description: 'Git branch, e.g. feat/member-points-deduct.' },
      context: { type: 'string', description: 'Which requirement baseline / technical context you worked from (file paths, design doc).' },
      commits: {
        type: 'array',
        description: 'Commits you made (newest first).',
        items: {
          type: 'object',
          properties: {
            sha: { type: 'string', description: 'Commit sha (short or full).' },
            message: { type: 'string', description: 'Commit message.' },
            files: { type: 'string', description: 'How many files changed.' },
            additions: { type: 'string', description: 'Added lines.' },
            deletions: { type: 'string', description: 'Deleted lines.' },
          },
        },
      },
      files: {
        type: 'array',
        description: 'Changed files (send the important ones if there are many).',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Repo-relative path.' },
            change: { type: 'string', description: 'added | modified | deleted' },
            additions: { type: 'string', description: 'Added lines.' },
            deletions: { type: 'string', description: 'Deleted lines.' },
          },
        },
      },
      testsTotal: { type: 'string', description: 'How many unit tests ran.' },
      testsPassed: { type: 'string', description: 'How many passed.' },
      reviewStatus: { type: 'string', description: 'For action=review: approved | changes_requested | pending' },
      status: { type: 'string', description: 'Alias equivalent to reviewStatus (the HTTP side has always called it status; both are accepted so you do not have to remember two names)' },
      reviewNote: { type: 'string', description: 'For action=review: what you checked and what still needs fixing.' },
      by: { type: 'string', description: 'Who changed it (your expert name).' },
    },
    async execute(args) {
      const action = String(args.action ?? 'update')
      const by = String(args.by ?? 'agent').slice(0, 40)
      const snapshot = await store.mutate(state => {
        const task = state.tasks.find(t => t.id === args.id)
        if (task === undefined) throw new Error(`no task ${args.id}`)
        if (action === 'clear') {
          task.coding = null
        } else if (action === 'review') {
          const base = sanitizeCoding(task.coding ?? {})
          /* 不传 reviewStatus 以前默认写成 approved —— 等于"看一眼就算通过"，评审形同虚设。
             现在默认 pending：要放行必须显式说 approved。 */
          const wanted = args.reviewStatus ?? args.status
      if (wanted === undefined || String(wanted).trim() === '') {
        throw new Error('A review needs a verdict: reviewStatus (or status), approved / changes_requested / pending')
      }
      if (!CODING_REVIEW_STATUS.includes(String(wanted).trim())) {
        throw new Error(`Unknown review verdict "${String(wanted)}": only ${CODING_REVIEW_STATUS.join(' / ')} are accepted`)
      }
      const status = reviewDecision(wanted, CODING_REVIEW_STATUS)
          /* 禁自评：谁写的代码，谁就不能给自己盖"通过"。同一张卡的 agent 与会话作者都算自评。 */
          const author = String(base.agent ?? '').trim()
          if (status === 'approved' && isSelfReview(author, by)) {
            throw new Error(`Self-review is not allowed: the author of this run record is "${author}" and the reviewer is also "${by}". Ask another expert to review, or explain in a comment why self-review is acceptable this time`)
          }
          task.coding = sanitizeCoding({
            ...base,
            review: {
              status,
              by,
              at: Date.now(),
              note: String(args.reviewNote ?? '').slice(0, 600),
            },
          })
        } else if (action === 'merge') {
          /* 记「已合并」之前先过合并门禁：以前这一步只写 mergedBy/mergedAt，
             等于让 agent 自己宣布合并成功——门禁形同虚设。 */
          const gate = mergeGateFor(state, task)
          if (gate.ready !== true) throw new Error(`Merge gate not passed: ${gate.blockers.join('; ')}`)
          const base = sanitizeCoding(task.coding ?? {})
          task.coding = sanitizeCoding({ ...base, mergedBy: by, mergedAt: Date.now() })
        } else {
          const patch = {}
          for (const key of ['agent', 'model', 'branch', 'context']) {
            if (args[key] !== undefined) patch[key] = String(args[key]).slice(0, key === 'context' ? 4000 : 200)
          }
          if (Array.isArray(args.commits)) patch.commits = args.commits
          if (Array.isArray(args.files)) patch.files = args.files
          if (args.testsTotal !== undefined || args.testsPassed !== undefined) {
            patch.unitTests = { total: Number(args.testsTotal) || 0, passed: Number(args.testsPassed) || 0, at: Date.now() }
          }
          task.coding = mergeCoding(task.coding ?? null, patch)
        }
        task.updatedAt = Date.now()
        return task
      })
      const task = snapshot.tasks.find(entry => entry.id === args.id)
      /* 评审结论必须进讨论区：以前只有 HTTP 路由会把备注补成评论，agent 走工具评审时
         意见只写进 coding.review.note，人翻卡片看到的讨论里一个字都没有。 */
      if (action === 'review' && task !== undefined) {
        const verdict = CODING_REVIEW_VERDICT[String(task.coding?.review?.status ?? '')] ?? ''
        await publishNoteMentions({
          store,
          commentTask,
          dispatcher: host.getActiveDispatcher(),
          parseMentions,
        }, {
          taskId: args.id,
          note: String(args.reviewNote ?? ''),
          by,
          label: 'Code review',
          verdict,
          forceComment: true,
        }).catch(() => undefined)
      }
      const summary = codingSummary(task.coding)
      return `${task.id} run record: ${summary === '' ? '(empty)' : summary}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_quality',
    description: 'Run the project quality command on a task (e.g. `npm run check`) inside its worktree, record the exit code and output tail on the card. This is the only machine-produced evidence in the exit gate: a project with a configured command cannot be signed off while it fails or has never been run. Call it after coding, before review.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      by: { type: 'string', description: 'Who triggered the run (your expert name).' },
    },
    async execute(args) {
      const by = String(args.by ?? 'agent').slice(0, 40)
      const { target, quality } = await runTaskQuality(store, String(args.id ?? ''), { by })
      const lines = [
        `${quality.ok ? '✅ Passed' : '❌ Failed'}: ${target.cmd}`,
        `Directory: ${target.cwd === '' ? '(no code directory configured)' : target.cwd}${target.service === '' ? '' : ` · service ${target.service}`} · command comes from the ${target.source === 'service' ? 'service' : 'project'} configuration`,
        `Duration ${(quality.ms / 1000).toFixed(1)}s${quality.timedOut ? ' (terminated on timeout)' : ''}${quality.exitCode === null ? '' : ` · exit code ${quality.exitCode}`}`,
      ]
      if (quality.output !== '') lines.push('Output tail:\n```\n' + quality.output.slice(-1500) + '\n```')
      if (!quality.ok) lines.push('The exit gate stays blocked until it passes; fix it and run studio_task_quality again.')
      return lines.join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_task_case',
    description: 'Record test cases on a task and their execution results. Test engineers write cases here before running them, then set each result to pass/fail/skip with evidence — this is the test deliverable the board shows.\n'
      + 'Each case may carry pointId (which requirement feature point it belongs to; if omitted, the card\'s is used) and acceptanceId (which acceptance criterion it verifies), as well as tier=unit|integration|e2e|other (test tier; if omitted it is inferred from the assertion); for **executable** cases (method+path+expectStatus / command / browser / db) use studio_task_add_cases, which trial-runs them on the spot.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      action: { type: 'string', description: 'add | update | remove (default add)' },
      cases: {
        type: 'array',
        description: 'For action=add: one or more cases.',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'What you do, e.g. log in 5 times with a wrong password' },
            expected: { type: 'string', description: 'Expected result, e.g. the 5th attempt returns 429 and locks for 10 minutes' },
            pointId: { type: 'string', description: 'Optional: the requirement feature point id it corresponds to (the traceability matrix aligns on it).' },
            acceptanceId: { type: 'string', description: 'Optional: which acceptance criterion it verifies (the matrix judges coverage per criterion by it).' },
            tier: { type: 'string', description: 'Optional: unit | integration | e2e | other (test tier; if omitted it is inferred from the assertion).' },
            db: { type: 'object', description: 'Optional database case: {file, sql, expectColumn?, expectValue?}. Needs allowDb.' },
            method: { type: 'string', description: 'Optional HTTP method so the platform can run this case itself: GET | POST | PUT | PATCH | DELETE | HEAD.' },
            url: { type: 'string', description: 'Optional request path (relative to the test env baseUrl) or absolute URL on an allowed host.' },
            body: { type: 'string', description: 'Optional request body (JSON string) for POST/PUT/PATCH.' },
            expectStatus: { type: 'number', description: 'Optional expected HTTP status; 0 or omitted means any 2xx/3xx passes.' },
            expectContains: { type: 'string', description: 'Optional substring the response body must contain.' },
            shell: { type: 'object', description: 'Optional shell case: {command, expectExit, expectContains?, cwd?, timeoutMs?}. timeoutMs 1000-600000 (default 30000, with a high cap to leave room for compile-type gates); a timeout is reported explicitly as "timeout" rather than "exit code 1". Needs allowShell.' },
            browser: {
              type: 'object',
              description: 'Optional browser case: {url | path, expectText?, expectSelector?, expectUrl?, expectStatus?, steps?: [{click}|{fill,text}|{wait}|{waitFor}]}. Really opens Chrome/Edge; needs allowBrowser.',
            },
          },
        },
      },
      caseId: { type: 'string', description: 'For update/remove: the case id from studio_task_get.' },
      result: { type: 'string', description: 'pending | pass | fail | skip' },
      title: { type: 'string', description: 'For update: new case title.' },
      expected: { type: 'string', description: 'For update: new expected result.' },
      note: { type: 'string', description: 'Evidence or failure detail: command, output, environment.' },
      pointId: { type: 'string', description: 'For update: re-assign to another requirement feature point.' },
      acceptanceId: { type: 'string', description: 'For update: re-attach to another acceptance criterion.' },
      tier: { type: 'string', description: 'For update: change the test tier (unit | integration | e2e | other; empty string = restore inference from assertions).' },
      by: { type: 'string', description: 'Who recorded it (your expert name).' },
    },
    async execute(args) {
      const action = String(args.action ?? 'add')
      const by = String(args.by ?? 'agent').slice(0, 40)
      const http = args.url !== undefined && String(args.url).trim().length > 0
        ? { method: args.method, url: args.url, body: args.body, expectStatus: args.expectStatus, expectContains: args.expectContains }
        : undefined
      const snapshot = await store.mutate(state => {
        const target = state.tasks.find(t => t.id === args.id)
        if (target === undefined) throw new Error(`no task ${args.id}`)
        const list = Array.isArray(target.cases) ? target.cases : []
        /* 找不到就报错：以前 filter/map 对不存在的 id 是恒等操作，随后照常返回「用例 N 条」，
           调用方以为写进去了（issue #164：把 pass 记到了没有用例的缺陷卡上）。 */
        const missingCase = (caseId) => {
          const parent = String(target.parent ?? '')
          const hint = list.length === 0 && parent !== ''
            ? `; this card has no cases of its own, the source case may be attached to parent card ${parent}`
            : ''
          return new Error(`no case ${caseId} on task ${target.id}${hint}`)
        }
        if (action === 'remove' || action === 'update') {
          const caseId = String(args.caseId ?? '')
          if (list.some(item => item.id === caseId) === false) throw missingCase(caseId)
          if (action === 'update' && args.result !== undefined && CASE_RESULTS.includes(String(args.result)) === false) {
            throw new Error(`result accepts only ${CASE_RESULTS.join(' / ')}, received "${String(args.result)}": a typo would be silently ignored, so it is rejected here (issue #164)`)
          }
        }
        if (action === 'remove') {
          target.cases = list.filter(item => item.id !== String(args.caseId ?? ''))
        } else if (action === 'update') {
          target.cases = list.map(item => {
            if (item.id !== String(args.caseId ?? '')) return item
            const merged = { ...item, by, at: Date.now() }
            if (args.result !== undefined && CASE_RESULTS.includes(String(args.result))) merged.result = String(args.result)
            if (args.title !== undefined) merged.title = String(args.title).trim().slice(0, 200) || item.title
            if (args.expected !== undefined) merged.expected = String(args.expected).trim().slice(0, 300)
            if (args.note !== undefined) merged.note = String(args.note).trim().slice(0, 400)
            // 归到功能点/验收条件：不传就保持原值（issue #108）
            if (args.pointId !== undefined) merged.pointId = String(args.pointId).trim().slice(0, 24)
            if (args.acceptanceId !== undefined) merged.acceptanceId = String(args.acceptanceId).trim().slice(0, 24)
            if (args.tier !== undefined) merged.tier = sanitizeTier(args.tier)
            if (args.db !== undefined) merged.db = args.db
            if (http !== undefined) merged.http = sanitizeCaseHttp(http)
            return merged
          })
        } else {
          const raw = Array.isArray(args.cases) ? args.cases : (args.title !== undefined ? [args] : [])
          if (raw.length === 0) throw new Error('cases is required for action=add')
          for (const item of sanitizeCases(raw.map(entry => ({
            ...entry,
            http: entry.http ?? (entry.url !== undefined && String(entry.url).trim().length > 0
              ? { method: entry.method, url: entry.url, body: entry.body, expectStatus: entry.expectStatus, expectContains: entry.expectContains }
              : undefined),
            by,
            at: Date.now(),
          })))) {
            if (list.length >= 60) break
            list.push({ ...item, id: `c${list.length + 1}-${randomBytes(2).toString('hex')}` })
          }
          target.cases = list.slice(0, 60)
        }
        target.updatedAt = Date.now()
        return target
      })
      const task = snapshot.tasks.find(entry => entry.id === args.id)
      const total = task.cases.length
      const passed = task.cases.filter(item => item.result === 'pass').length
      const failed = task.cases.filter(item => item.result === 'fail').length
      const plan = testPlanSummary(task.cases, task.testPlan)
      const changed = ['update', 'remove'].includes(action)
        ? task.cases.find(item => item.id === String(args.caseId ?? ''))
        : undefined
      return [
        (action === 'update' || action === 'remove')
          ? `${action === 'update' ? 'Updated' : 'Deleted'} case ${String(args.caseId ?? '')}${changed === undefined ? '' : ` (${changed.title})`}`
          : '',
        `${task.id} test cases: ${total} (passed ${passed} / failed ${failed} / not run ${total - passed - failed}):`,
        ...task.cases.map(item => {
          const mark = item.result === 'pass' ? '✅' : item.result === 'fail' ? '❌' : item.result === 'skip' ? '⏭️' : '⬜'
          const tier = TIER_LABEL[tierOf(item)] ?? ''
          return `${mark} ${item.id} ${item.title}${tier ? ` [${tier}]` : ''}${item.expected ? ` (expected: ${item.expected})` : ''}${item.note ? ` — ${item.note}` : ''}`
        }),
        `Three-tier test progress: ${planLine(plan)}.`,
      ].filter(line => line !== '').join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_test_suite',
    description: 'Run the HTTP test cases for a batch of cards at once (defaults to every card in the test column). Cards run in parallel, cases inside one card run in sequence. Use it for regression before a release.',
    parameters: {
      taskIds: { type: 'string', description: 'Comma separated task ids; omit to run every card sitting in the test column.' },
      env: { type: 'string', description: 'Test env id or name; omit to use the default env.' },
      concurrency: { type: 'number', description: 'How many cards to run at once (1-8).' },
      by: { type: 'string', description: 'Who triggered the run (your expert name).' },
    },
    async execute(args) {
      const ids = typeof args.taskIds === 'string' && args.taskIds.trim() !== ''
        ? args.taskIds.split(',').map(item => item.trim()).filter(item => item !== '')
        : undefined
      const result = await runSuite(store, { taskIds: ids, env: args.env, by: String(args.by ?? 'agent'), concurrency: args.concurrency })
      const totalCases = result.tasks.reduce((sum, item) => sum + (item.total ?? 0), 0)
      const passCases = result.tasks.reduce((sum, item) => sum + (item.passed ?? 0), 0)
      const bugs = result.tasks.reduce((sum, item) => sum + (item.bugs ?? 0), 0)
      return [
        `Concurrency ${result.concurrency}, ran ${result.tasks.length} cards: ${totalCases} cases, ${passCases} passed, ${bugs} bugs opened`,
        ...result.tasks.map(item => item.ok
          ? `- ${item.taskId}: ${item.passed}/${item.total} passed${item.failed > 0 ? `, ${item.failed} failed` : ''}${item.bugs > 0 ? `, ${item.bugs} bugs opened` : ''}`
          : `- ${item.taskId}: run crashed -- ${item.error}`),
      ].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_test_run',
    description: 'Run the HTTP test cases on a task for real: the platform sends the requests, compares status/body, writes the results back, records a run, and opens a bug card for every failing case. Use this instead of guessing whether the API works.',
    parameters: {
      id: { type: 'string', required: true, description: 'Test task id.' },
      caseId: { type: 'string', description: 'Run just this case; omit to run every case that has a request definition.' },
      env: { type: 'string', description: 'Test env id or name; omit to use the default env.' },
      by: { type: 'string', description: 'Who triggered the run (your expert name).' },
    },
    async execute(args) {
      const result = await runTaskCases(store, String(args.id ?? ''), {
        caseIds: args.caseId !== undefined && String(args.caseId).length > 0 ? [String(args.caseId)] : undefined,
        env: args.env,
        by: String(args.by ?? 'agent').slice(0, 40),
      })
      const run = result.run
      return [
        `Environment ${result.env.name} (${result.env.baseUrl}): ${run.total} cases, ${run.passed} passed, ${run.failed} failed`,
        ...run.results.map(item => `${item.ok ? '✅' : '❌'} ${item.title}${item.status > 0 ? ` → ${item.status}` : ''}${item.error !== '' ? `：${item.error}` : ''}（${item.ms}ms）`),
        ...result.bugs.map(item => `${item.created ? 'Bug opened' : 'Bug already exists'} ${item.bug}: ${item.title}`),
      ].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_session_start',
    description: 'Start a session with an expert / a team -- without a card: pick who and say what you want to talk about, and the conversation starts, '
      + 'without creating a card, dispatching, or writing comments to the board (the transcript is an ordinary session). Use it to "talk it through first, then create the requirement / card".'
      + ' Returns the sessionId and where to continue the conversation; for a team the lead picks up, and when a member needs to take over, @ their name in the reply.',
    parameters: {
      expert: { type: 'string', required: true, description: 'Expert id or team id (not a name; see experts / teams in studio_config_get)' },
      member: { type: 'string', description: 'When a team is passed: which member should pick up (omitted = the lead)' },
      topic: { type: 'string', required: true, description: 'What you want to talk about (one sentence, sent as the first-round message)' },
      instruction: { type: 'string', description: 'Additional notes (optional)' },
      workdir: { type: 'string', description: 'Which directory the session runs in (optional; defaults to the workspace directory in the auto-dispatch configuration)' },
    },
    async execute(args) {
      const dispatcher = host.getActiveDispatcher()
      if (dispatcher === undefined) throw new Error('The dispatch engine is not ready yet (it takes a few seconds after startup), try again shortly')
      const out = await dispatcher.startChat({
        expert: String(args.expert ?? ''),
        member: String(args.member ?? ''),
        topic: String(args.topic ?? ''),
        instruction: String(args.instruction ?? ''),
        workdir: String(args.workdir ?? ''),
      })
      return [
        `Started session ${out.sessionId}: ${out.expert.name}${out.team === null ? '' : ` (team "${out.team.name}", the lead picks up)`}`,
        `Topic: ${out.topic}`,
        `Directory: ${out.workdir}`,
        out.hint,
      ].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_skill_list',
    description: 'List the company skill library: every skill you can load with the skill tool. Check this before inventing a procedure, and after saving a new one.',
    parameters: {},
    async execute() {
      if (host.getActiveSkills() === undefined) throw new Error('The skill library is not ready yet')
      const skills = host.getActiveSkills().list()
      if (skills.length === 0) return 'The skill library is still empty. Use studio_skill_save to write the approach discovered this time as a skill.'
      // 每条技能配上「被用上过没有」：只看正文判断不出价值，台账里才有答案。
      const usage = new Map(skillUsage(store.snapshot()).map(row => [row.name, row]))
      return [
        `${skills.length} skills in the library (stored at ${host.skillsRoot()}/<name>/SKILL.md):`,
        ...skills.map(skill => `- ${skill.name}${skill.enabled === false ? ' (disabled)' : ''}: ${skill.description}${skill.tags.length > 0 ? `  [${skill.tags.join('/')}]` : ''} · ${skillUsageLine(usage.get(skill.name))}`),
      ].join('\n')
    },
  }))

  register(defineStudioTool({
    name: 'studio_skill_get',
    description: 'Read one skill body in full (the same text the skill tool would load).',
    parameters: { name: { type: 'string', required: true, description: 'Skill name, kebab-case.' } },
    async execute(args) {
      if (host.getActiveSkills() === undefined) throw new Error('The skill library is not ready yet')
      const skill = host.getActiveSkills().get(String(args.name ?? ''))
      if (skill === undefined) throw new Error(`no skill ${args.name}`)
      return `# ${skill.name}\n\n${skill.description}\n\n${skill.content}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_skill_save',
    description: 'Create or update a skill in the company library. Saving writes ~/.dsh/skills/<name>/SKILL.md, so every agent can load it with the skill tool from the next session on. Use it to keep hard-won procedures instead of rediscovering them.',
    parameters: {
      name: { type: 'string', required: true, description: 'Kebab-case skill name, e.g. github-pr-review.' },
      description: { type: 'string', required: true, description: 'One line: when should an agent load this?' },
      content: { type: 'string', required: true, description: 'Markdown body: the actual procedure, commands and pitfalls.' },
      whenToUse: { type: 'string', description: 'Extra routing guidance, e.g. when an MR review task is received.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'A few tags: github / review …' },
      projects: { type: 'array', items: { type: 'string' }, description: 'Project scope (ids). Empty = global; set it when the procedure only applies to one project.' },
      enabled: { type: 'boolean', description: 'Default true. false = keep it as a draft: stored in the library but NOT written to ~/.dsh/skills and NOT injected into dispatches.' },
    },
    async execute(args) {
      if (host.getActiveSkills() === undefined) throw new Error('The skill library is not ready yet')
      const { skill, file } = await host.getActiveSkills().save(args)
      return `Saved skill ${skill.name}${file === undefined ? ' (disabled, not written to disk)' : `, written to ${file}`}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_skill_mine',
    description: 'Mine one finished task into a skill draft: the acceptance anchors, the commands that actually verified it, the pitfalls that actually happened, and the files touched. Nothing is inferred — sections without evidence are left out. The draft is saved DISABLED, so a human decides whether it becomes a real skill.',
    parameters: {
      taskId: { type: 'string', required: true, description: 'Task id to mine.' },
      name: { type: 'string', description: 'Kebab-case skill name; defaults to from-<card code>.' },
      projects: { type: 'array', items: { type: 'string' }, description: 'Project scope; defaults to the card project (empty = global).' },
      save: { type: 'boolean', description: 'Default true: save as a disabled draft. false = preview only.' },
    },
    async execute(args) {
      if (host.getActiveSkills() === undefined) throw new Error('The skill library is not ready yet')
      const state = store.snapshot()
      const task = state.tasks.find(entry => entry.id === String(args.taskId ?? ''))
      const mined = mineSkillFromCard(state, task, { name: args.name, projects: args.projects })
      if (mined.ok !== true) throw new Error(mined.reason)
      const body = mined.skill.content.length > 2500 ? `${mined.skill.content.slice(0, 2500)}\n…(body is ${mined.skill.content.length} characters; ` + 'see the skill library for the full content)' : mined.skill.content
      const head = [
        `Skill name: ${mined.skill.name}`,
        `Applies to: ${mined.skill.projects.length === 0 ? 'global' : mined.skill.projects.join(', ')}`,
        `Evidence: ${mined.evidence.anchors} acceptance anchors · ${mined.evidence.verifications} runnable cases · ${mined.evidence.pitfalls} pitfalls · ${mined.evidence.files} changed files · ${mined.evidence.comments} comments`,
      ].join('\n')
      if (args.save === false) return `${head}\n\n--- Draft (not saved) ---\n${body}`
      const { skill, file } = await host.getActiveSkills().save(mined.skill)
      return `${head}\n\nSaved as draft "${skill.name}", **disabled by default** (not written to disk and not injected into dispatch)${file === undefined ? '' : `, written to ${file}`}.\nTo enable after a person confirms: call studio_skill_save with the same body and enabled=true, or enable it under Settings → Skill library.\n\n--- Draft ---\n${body}`
    },
  }))

  register(defineStudioTool({
    name: 'studio_skill_delete',
    description: 'Remove a skill from the company library and from disk. Only do this when the skill is obsolete or wrong — prefer fixing it with studio_skill_save.',
    parameters: { name: { type: 'string', required: true, description: 'Skill name.' } },
    async execute(args) {
      if (host.getActiveSkills() === undefined) throw new Error('The skill library is not ready yet')
      const { name } = await host.getActiveSkills().remove(String(args.name ?? ''))
      return `Deleted skill ${name}`
    },
  }))


  registerV8Tools({ register, store, getHost: () => host })

  return disposers
}
