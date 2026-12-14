/* The fake host's /studio-api/state builder for tools/visual/hm-shell-check.mjs.

   index.js publicState() / publicConfig() depend on index.js-local helpers and cannot be imported, so this is a COPY of their output
   shape built from the real pure host modules (store, v8-card, domain, dashboard, ...). It is NOT the real publicState.
   tests/hm-state-drift.test.mjs statically extracts the key sets from index.js and fails when this builder stops being a superset,
   so the copy cannot silently drift. Everything it writes lives under the temp dir passed in. */
import { join } from 'node:path'

const DAY = 86400000

/** Seed ~12 cards of mixed types / columns under 'proj-runtime' into a real StudioStore and assemble the /state payload the panel reads. */
export async function buildFakeState(dir, { brokenIntegrations = 0 } = {}) {
  const { StudioStore } = await import('../../src/host/store.js')
  const domain = await import('../../src/host/domain.js')
  const { publicV8, sanitizeV8Card } = await import('../../src/host/v8-card.js')
  const { openBlockers, rootKindFor } = await import('../../src/host/card-graph.js')
  const { requirementProgress } = await import('../../src/host/requirement-gate.js')
  const { publicDocsConfig } = await import('../../src/host/doc-sink.js')
  const { sanitizeLdap, sanitizeLocalAuth } = await import('../../src/host/auth-config.js')
  const { bugSla } = await import('../../src/host/sla.js')
  const { publicFeed } = await import('../../src/host/feed-store.js')
  const { ITEM_TYPES, LINK_KINDS } = await import('../../src/host/card-graph.js')
  const { BOARD_PROJECTION, CANCELLED_LANE, projectionOf, workCounts } = await import('../../src/host/workflow-engine.js')
  const { ROOT_KINDS } = await import('../../src/host/card-contract.js')
  const { findDomain } = await import('../../src/host/domains.js')
  const { buildAnalytics } = await import('../../src/host/analytics.js')
  const { dashboardOf, exitGateSummary } = await import('../../src/host/dashboard.js')
  const { healthReport } = await import('../../src/host/integrations.js')

  const store = new StudioStore(join(dir, 'studio.json'))
  await store.ready
  const now = Date.now()
  const spec = [
    // [id, type, status, title, parent, priority, severity]
    ['epic-slice-1', 'epic', 'dev', 'Slice 1: typed handoffs', '', 'normal', ''],
    ['feat-handoff', 'feature', 'dev', 'Typed handoff contract', 'epic-slice-1', 'normal', ''],
    ['story-typed-handoffs', 'story', 'dev', 'Return-handoff story', 'feat-handoff', 'normal', ''],
    ['task-14', 'task', 'dev', 'Implement return-handoff contract', 'story-typed-handoffs', 'urgent', ''],
    ['task-15', 'task', 'review', 'Rework: reject malformed handoffs', 'story-typed-handoffs', 'normal', ''],
    ['task-16', 'task', 'test', 'Verify handoff evidence bundle', 'story-typed-handoffs', 'normal', ''],
    ['task-17', 'task', 'clarify', 'Clarify retry budget wording', 'feat-handoff', 'relaxed', ''],
    ['task-18', 'task', 'design', 'Design the runs timeline', 'feat-handoff', 'normal', ''],
    ['task-19', 'task', 'dev_ready', 'Wire CI evidence refs', 'feat-handoff', 'normal', ''],
    ['task-20', 'task', 'accept', 'Acceptance: Slice 1 exit criteria', 'epic-slice-1', 'normal', ''],
    ['task-21', 'task', 'done', 'Seed the runtime fixtures', 'epic-slice-1', 'relaxed', ''],
    ['bug-3', 'bug', 'dev_ready', 'Handoff return loses evidence ref', 'task-14', 'urgent', 'p1'],
    ['bug-4', 'bug', 'test', 'Run timeline off by one hour', 'task-16', 'normal', 'p3'],
  ]
  const tasks = spec.map(([id, type, status, title, parent, priority, severity], index) => ({
    id,
    title,
    type,
    code: `${domain.CODE_PREFIX[type] ?? 'DEV'}-${String(index + 1).padStart(3, '0')}`,
    requirementId: 'req-runtime',
    pointId: '',
    releaseId: '',
    reqBaseline: null,
    worktree: null,
    signoff: null,
    handoff: null,
    status,
    role: domain.STATUSES.find(item => item.id === status)?.role ?? 'dev',
    priority,
    severity,
    requirement: `Synthetic card ${index + 1} for the HeyMogul shell check.`,
    expert: '',
    domain: 'Software',
    project: 'proj-runtime',
    iteration: '',
    service: '',
    parent,
    links: [],
    dueAt: index % 3 === 0 ? now + (index + 1) * DAY : 0,
    gitlabIssue: '',
    gitlabMR: { iid: 0, url: '', title: '', state: '' },
    v8: sanitizeV8Card({ parent_card_id: parent }),
    githubProject: '',
    githubPr: null,
    feishuThread: '',
    owner: index % 2 === 0 ? 'builder-one' : '',
    blockedReason: '',
    agentFailures: 0,
    retryAt: 0,
    artifacts: [],
    checklist: [{ id: 'c1', text: 'Acceptance evidence attached', done: status === 'done', by: '', at: 0, note: '' }],
    cases: [],
    testRuns: [],
    coding: domain.sanitizeCoding({}),
    bugSource: null,
    duplicateOf: '',
    originProcessRunId: '',
    tags: [],
    createdAt: now - (index + 3) * DAY,
    updatedAt: now - index * 3600000,
    comments: [],
    history: [{ at: now - (index + 3) * DAY, by: 'agent', status }],
  }))
  const requirement = domain.sanitizeRequirement({
    id: 'req-runtime',
    code: 'REQ-2026-001',
    title: 'Typed handoffs between agents',
    description: 'Synthetic requirement for the shell check.',
    project: 'proj-runtime',
    status: 'active',
    priority: 'normal',
    discovery: { server: 'has', auth: 'server side', boundary: 'frontend and tests' },
    points: [{ id: 'p1', title: 'Return handoff', acceptance: [{ id: 'a1', text: 'A return handoff carries an evidence ref' }] }],
    review: { status: 'approved', by: 'qa', at: now },
  })
  const release = domain.sanitizeRelease({ id: 'rel-slice-1', version: 'v0.1.0', name: 'Slice 1', project: 'proj-runtime', status: 'candidate', owner: 'dj', plannedAt: now + 7 * DAY })
  await store.mutate(state => {
    state.config.projects = domain.sanitizeWorkProjects([{ id: 'proj-runtime', name: 'HeyMogul Agent Runtime', key: 'RUN', description: 'Synthetic project', lead: 'dj', services: [{ id: 'svc-runtime', name: 'runtime', repoPath: '', baseBranch: 'main' }] }])
    state.tasks = tasks
    state.requirements = [requirement]
    state.releases = [release]
  })

  const publicConfig = config => ({
    board: config.board,
    roles: config.roles ?? domain.ROLE_IDS,
    experts: config.experts,
    teams: config.teams,
    columns: config.columns,
    github: { apiUrl: config.github.apiUrl, tokenSet: false, webhookSecretSet: false, protectedBranches: config.github.protectedBranches, syncEnabled: false, lastSyncAt: 0, lastSyncError: '', projects: [] },
    alerts: { enabled: false, baseUrl: '', endpoints: [] },
    regulated: config.regulated,
    v8: config.v8,
    domains: config.domains,
    feishu: { driveFolder: '', autoSyncArtifacts: false, projectFolders: {}, larkReady: false },
    projects: config.projects,
    templates: config.templates,
    market: config.market,
    agents: config.agents,
    testing: config.testing,
    access: config.access,
    sla: config.sla,
    design: config.design,
    reviewGate: config.reviewGate,
    caseGate: config.caseGate,
    requirementGate: config.requirementGate,
    docs: publicDocsConfig(config.docs),
    limits: config.limits,
    webhooks: config.webhooks,
    costs: config.costs,
    environments: config.environments ?? domain.defaultDeployEnvs(),
    releaseRules: config.releaseRules ?? { requireStaging: false, requireRequirementSignoff: false },
    ldap: { ...sanitizeLdap(config.ldap ?? {}), bindPassword: undefined, bindPasswordSet: false },
    localAuth: { enabled: false, username: '', hasPassword: false, mustChange: false, updatedAt: 0, ...(sanitizeLocalAuth(config.localAuth) ? {} : {}) },
    users: [],
  })

  /* Same shape as healthReport(): the first N channels are reported as broken. */
  let broken = Math.max(0, Number(brokenIntegrations) || 0)
  const integrations = () => {
    const report = healthReport()
    const channels = report.channels.map((channel, index) => (index < broken
      ? { ...channel, ok: false, state: 'error', lastError: 'Simulated outage (harness)', lastErrorAt: now, failures: 3, attempts: 3 }
      : channel))
    return { ...report, channels, broken: Math.min(broken, channels.length) }
  }

  const publicState = () => {
    const state = store.snapshot()
    return {
      revision: state.revision,
      updatedAt: state.updatedAt,
      seed: null,
      profile: 'web',
      statuses: domain.STATUSES,
      roles: state.config.roles ?? domain.ROLE_IDS,
      priorities: domain.PRIORITIES,
      itemTypes: ITEM_TYPES,
      boardProjection: BOARD_PROJECTION,
      cancelledLane: CANCELLED_LANE,
      rootKinds: ROOT_KINDS,
      workCounts: workCounts(state.tasks),
      linkKinds: LINK_KINDS,
      gates: { design: { enabled: false, columns: ['dev'] }, review: { enabled: true, columns: ['test'] } },
      config: publicConfig(state.config),
      tasks: state.tasks.map(task => {
        const { comments, checklist, cases, history, ...rest } = task
        return {
          ...rest,
          rootType: rootKindFor(state.tasks, task),
          board: { column: projectionOf(task) },
          domainKey: task.domainKey || (findDomain(state.config.domains, task.domain)?.id ?? ''),
          v8view: { ...publicV8(task, state.config.v8, state.config.projects, state.config.domains), blockers_open: openBlockers(state.tasks, task).map(entry => entry.id) },
          ...domain.publicComments(task),
          ...domain.publicCases(task),
          ...domain.publicChecklist(task),
          ...publicFeed(task),
          history: (history ?? []).slice(-12),
          historyTotal: (history ?? []).length,
          sla: bugSla(task, state.config),
          // same rule as index.js: only Pending Testing / Pending Acceptance cards carry an exitGate summary
          ...((exitGate => (exitGate === null ? {} : { exitGate }))(exitGateSummary(state, task, () => ({ blockers: [] })))),
          stalled: false,
          artifacts: (task.artifacts ?? []).map(domain.publicArtifact),
        }
      }),
      fallbackFolder: null,
      releases: state.releases.map(item => ({ ...item, requirements: [], deploys: [] })),
      releaseStatuses: domain.RELEASE_STATUSES,
      audit: [],
      integrations: integrations(),
      skills: [],
      storage: null,
      requirements: state.requirements.map(item => ({
        ...item,
        docs: [],
        baseline: null,
        progress: requirementProgress(state, item),
        deploys: [],
      })),
      reqStatuses: domain.REQ_STATUSES,
      agents: [],
    }
  }
  return { store, publicState, setBroken: value => { broken = Math.max(0, Number(value) || 0) }, analytics: query => buildAnalytics(store.snapshot(), query), dashboard: () => dashboardOf(store.snapshot(), { bugSla }) }
}

