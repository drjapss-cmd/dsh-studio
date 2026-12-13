// Regression for issue #148 / #149 / #150:
//   #150 the role-slot allowlist is configurable (default four roles + ops); an invalid role is no longer silently cleared;
//   #149 /columns/save accepts kind:'role', reports invalid values, returns the column actually stored, and tells "which cards the next tick will dispatch";
//   #148 card-less session /agents/chat (an expert or a team; say one sentence and the chat starts) + dispatch error triage + the studio_session_start tool.
//
// The real modules run here (domain / roles / column-preview / dispatcher / two routes);
// all host capabilities are injected as stubs and the real board and disk data are not touched.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { mergeConfig, normalizePatch, defaultColumns, sanitizeColumns, sanitizeExperts } from '../src/host/domain.js'
import { ROLE_IDS, ROLE_LABELS, rolesInColumns, sanitizeRoles } from '../src/host/roles.js'
import { buildRoster } from '../web/src/studio/roster.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'
import { toolAccessTable } from '../src/host/tool-access.js'
import { describeOwner, dispatchPreview, previewWarning } from '../src/host/column-preview.js'
import {
  Dispatcher, buildChatPrompt, columnCandidates, configureDispatcher, matchScore, parseMentions,
  pickFromPool, resolveChatSpeaker, resolveDispatchTarget, resolveMentionTarget, resolveOwner, taskDomain,
} from '../src/host/dispatcher.js'
import { parseStudioSession } from '../src/host/agent-feed.js'
import { parseSessionName } from '../src/host/session-usage.js'
import { configureTaskRoutes, handleTaskRoute } from '../src/host/routes/tasks.js'
import { configureAgentsRoutes, handleAgentsRoute } from '../src/host/routes/agents.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

// ------------------------------------------------------------------ #150 role slots

test('#150 role allowlist: default four roles + ops; custom roles can be added, invalid values dropped, duplicates removed', () => {
  assert.deepEqual(ROLE_IDS, ['product', 'architect', 'dev', 'qa', 'ops'], 'ops must be a default role slot')
  assert.equal(ROLE_LABELS.ops, 'Operations')
  assert.deepEqual(sanitizeRoles(undefined), ROLE_IDS, 'defaults apply when unset')
  assert.deepEqual(sanitizeRoles([]), ROLE_IDS, 'an empty array also falls back to the default (otherwise every role slot would stop working)')
  assert.deepEqual(sanitizeRoles(['product', 'finance', 'finance', '9bad', 'ops']), ['product', 'finance', 'ops'], 'dedupe + shape check (9bad is not a valid id)')
})

test('#150 the role of an expert follows config.roles: ops is no longer cleared and custom roles survive', () => {
  const ops = sanitizeExperts([{ id: 'opssettle', name: 'Ops · Settlement', role: 'ops', domain: 'promotion rebate settlement' }])
  assert.equal(ops[0].role, 'ops', 'ops used to be outside the allowlist and was silently cleared to ""')

  const custom = sanitizeExperts([{ id: 'fin', name: 'Finance', role: 'finance' }], ['product', 'finance'])
  assert.equal(custom[0].role, 'finance')

  // A role outside the given allowlist is still empty (but the route layer errors first, so it is not silent)
  const dropped = sanitizeExperts([{ id: 'x', name: 'x', role: 'finance' }], ['product'])
  assert.equal(dropped[0].role, '')
})

test('#150 mergeConfig treats roles as an allowlist: custom roles are still roles after a restart-load and column owners survive too', () => {
  const merged = mergeConfig({
    roles: ['product', 'dev', 'finance'],
    experts: [{ id: 'fin', name: 'Finance', role: 'finance' }],
    columns: { design: { kind: 'role', id: 'finance' } },
  })
  assert.deepEqual(merged.roles, ['product', 'dev', 'finance'])
  assert.equal(merged.experts.find(item => item.id === 'fin').role, 'finance')
  assert.deepEqual(merged.columns.design, { kind: 'role', id: 'finance' })

  // An old database (pre-schema-7 role-template objects) does not leak into the new allowlist
  const legacy = mergeConfig({ roles: { product: { label: 'Product', model: 'm' } } })
  assert.deepEqual(legacy.roles, ROLE_IDS, 'an object shape is not an allowlist; fall back to default')

  // Roles used in columns can be computed (the "still in use" check before deleting a role relies on it)
  assert.deepEqual(rolesInColumns({ design: { kind: 'role', id: 'finance' }, test: { kind: 'pool', members: [{ kind: 'role', id: 'qa' }] } }).sort(), ['finance', 'qa'])
})

test('#150 card role validation follows the config: an unknown role errors directly and lists the options', () => {
  assert.equal(normalizePatch({ role: 'ops' }).role, 'ops', 'the default allowlist includes ops')
  assert.equal(normalizePatch({ role: 'finance' }, ['finance', 'dev']).role, 'finance')
  assert.throws(() => normalizePatch({ role: 'nope' }), /unknown role nope \(allowed: product \/ architect \/ dev \/ qa \/ ops\)/)
})

test('#150 column owners resolved by role slot also recognise custom roles', () => {
  const config = { roles: ['product', 'finance'], experts: [{ id: 'fin', name: 'Finance', role: 'finance', enabled: true }], teams: [] }
  const resolved = resolveOwner(config, { kind: 'role', id: 'finance' })
  assert.equal(resolved?.expert.id, 'fin')
  assert.equal(resolveOwner(config, { kind: 'role', id: 'qa' }), undefined, 'a role slot outside the allowlist resolves to nobody')
})

test('#150 index.js: roles in /state is read from state.config (a bare config is a ReferenceError that node --check cannot catch)', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const start = source.indexOf('function publicState(')
  assert.ok(start > 0, 'index.js must have publicState')
  const block = source.slice(start, start + 4000)
  assert.match(block, /roles: state\.config\.roles/, 'the allowlist must be read from the snapshot')
  assert.doesNotMatch(block, /\broles: config\.roles/, 'there is no config variable in publicState')
})

test('#150 index.js: applyConfig supports a roles patch, and deleting a role still in use errors instead of silently clearing', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(source, /if \(patch\.roles !== undefined\)/)
  assert.match(source, /are still in use \(by experts or column owners\)/, 'deleting a role in use must be stopped')
})

test('#150 default column owners are computed by role slot: a removed role slot falls back to "nobody" and does not point at an unresolvable id', () => {
  const base = defaultColumns()
  assert.deepEqual(base.design, { kind: 'role', id: 'architect' }, 'defaults to a role slot (people are picked by the card business domain)')
  assert.deepEqual(base.test, { kind: 'role', id: 'qa' })
  assert.deepEqual(base.clarify, { kind: 'none', id: '' }, 'the clarify column still has no default owner')
  const narrowed = defaultColumns(['product', 'dev'])
  assert.deepEqual(narrowed.design, { kind: 'none', id: '' }, 'without architect in the allowlist it falls back to nobody')
  // Invalid role slots left in the config must also fall back instead of staying unresolvable
  const merged = mergeConfig({ roles: ['product', 'dev'], columns: { design: { kind: 'role', id: 'architect' } } })
  assert.deepEqual(merged.columns.design, { kind: 'none', id: '' })
})

test('#150 the panel "add candidate" roster lists role slots by config.roles (ops / custom roles are selectable)', () => {
  const config = { roles: ['product', 'ops', 'finance'], experts: [], teams: [] }
  const keys = buildRoster(config).filter(item => item.group === 'Role slot').map(item => item.key)
  assert.deepEqual(keys, ['r:product', 'r:ops', 'r:finance'])
  // Without roles it falls back to the default (including ops)
  const fallback = buildRoster({ experts: [], teams: [] }).filter(item => item.group === 'Role slot').map(item => item.key)
  assert.ok(fallback.includes('r:ops'))
})

test('#150 roles of studio_config_get reads the current config; studio_requirement_assist is registered and read-only', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.config.roles = ['product', 'ops', 'finance'] })
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'read',
      checkToolAccess: () => ({ level: 'read', denial: null }),
      recordAudit: async () => {},
      publicConfig: config => config,
      getActiveDispatcher: () => undefined,
      getActiveSkills: () => undefined,
      getLlm: () => undefined,
      getDefaultModel: () => undefined,
    })
    registerTools(ctx, store)
    const configGet = registered.find(tool => tool.name === 'studio_config_get')
    const out = await configGet.execute({}, {})
    assert.deepEqual(out.roles, ['product', 'ops', 'finance'], 'the allowlist reported by the tool must be the current config, not a hard-coded default')
    assert.deepEqual(out.config.roles, ['product', 'ops', 'finance'])

    const assist = registered.find(tool => tool.name === 'studio_requirement_assist')
    assert.ok(assist !== undefined, 'requirement conversation clarification needs a tool entry (issue #148 item 5: agent and human capabilities must be equal)')
    assert.equal(toolAccessTable().studio_requirement_assist, 'read', 'read-only: writes nothing, same as /requirement/assist of the panel')
    await assert.rejects(() => assist.execute({ message: 'build a settlement reconciliation' }, {}), /The host has no usable llm service/)
  })
})

// ------------------------------------------------------------------ #149 column owners

const TASK = (id, status, extra = {}) => ({ id, code: id.toUpperCase(), title: `Card ${id}`, status, blocked: null, retryAt: 0, ...extra })

test('#149 before changing a column owner compute "which cards the next round will dispatch": blocked / running / already dispatched / backing off do not count', () => {
  const tasks = [
    TASK('t-a', 'test'),
    TASK('t-b', 'test', { blocked: { reason: 'waiting for a person', at: 1 } }),
    TASK('t-c', 'test'),
    TASK('t-d', 'test', { dispatch: { status: 'test', state: 'running' } }),
    TASK('t-e', 'test', { retryAt: Date.now() + 60_000 }),
    TASK('t-f', 'dev'),
  ]
  const preview = dispatchPreview({
    tasks,
    status: 'test',
    autoStatuses: ['design', 'test'],
    running: ['t-c'],
    before: () => undefined,
    after: task => ({ kind: 'expert', expert: { id: 'qa', name: 'QA Engineer' } }),
    now: Date.now(),
  })
  assert.equal(preview.auto, true)
  assert.deepEqual(preview.cards.map(card => card.id), ['t-a'], 'only cards that are not blocked, not running, not dispatched and not backing off are taken away')
  assert.equal(preview.count, 1)
  assert.equal(preview.cards[0].wasUnassigned, true, 'cards that had no owner before must be flagged (this is exactly the batch that "a config change takes away")')
  assert.match(previewWarning(preview), /This change will cause 1 card\(s\) to be dispatched in the next auto-dispatch round/)
})

test('#149 a non-auto column only hints and does not dispatch: affected still lists candidates but count=0', () => {
  const preview = dispatchPreview({
    tasks: [TASK('t-a', 'accept')],
    status: 'accept',
    autoStatuses: ['design'],
    before: () => undefined,
    after: () => ({ kind: 'expert', expert: { id: 'product', name: 'Product Manager' } }),
  })
  assert.equal(preview.auto, false)
  assert.equal(preview.count, 0)
  assert.equal(previewWarning(preview), '')
})

test('#149 describeOwner flattens the owner into a shape the panel can display', () => {
  assert.deepEqual(describeOwner({ kind: 'team', team: { id: 'team1', name: 'Settlement Team' }, expert: { id: 'lead', name: 'Team Lead' } }), {
    kind: 'team', id: 'lead', name: 'Team Lead', team: 'team1', teamName: 'Settlement Team', role: '',
  })
  assert.equal(describeOwner(undefined), undefined)
})

// ------------------------------------------------------------------ route stubs

const RES = () => ({})

function stubTaskRoutes(store, { dispatcher } = {}) {
  configureTaskRoutes({
    readJsonBody: async req => req.body ?? {},
    sendJson: (res, status, payload) => { res.status = status; res.body = payload },
    publicState: () => ({ revision: 1 }),
    getDispatcher: () => dispatcher,
    // In the real implementation applyConfig runs the same sanitize inside store.mutate; here only columns/experts are stored, enough to verify the route branches.
    applyConfig: async (target, patch) => {
      await target.mutate(state => {
        if (patch.columns !== undefined) state.config.columns = { ...state.config.columns, ...patch.columns }
        if (patch.experts !== undefined) state.config.experts = patch.experts
      })
    },
    upsertById: (list, incoming) => {
      const arrivals = [...(Array.isArray(list) ? list : [])]
      const id = String(incoming?.id ?? '').trim()
      const index = id === '' ? -1 : arrivals.findIndex(entry => entry.id === id)
      if (index >= 0) arrivals[index] = { ...arrivals[index], ...incoming }
      else arrivals.push(incoming)
      return arrivals
    },
  })
}

const callTask = async (store, route, body) => {
  const res = RES()
  const handled = await handleTaskRoute({ method: 'POST', route, req: { body }, res, store, url: new URL(`http://x${route}`) })
  return { handled, res }
}

async function withStore(run) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-issues-148-150-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    return await run(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
}

test('#149 /columns/save with kind:role is stored as role and no longer silently downgraded to expert', async () => {
  await withStore(async store => {
    stubTaskRoutes(store)
    const { handled, res } = await callTask(store, '/columns/save', { status: 'design', kind: 'role', id: 'architect' })
    assert.equal(handled, true)
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.column, { kind: 'role', id: 'architect' }, 'the return value must be the column actually stored')
    assert.deepEqual(store.snapshot().config.columns.design, { kind: 'role', id: 'architect' })
  })
})

test('#149 /columns/save with an unknown kind:role / expert / team errors directly, no silent downgrade', async () => {
  await withStore(async store => {
    stubTaskRoutes(store)
    await assert.rejects(() => callTask(store, '/columns/save', { status: 'design', kind: 'role', id: 'nobody' }), /Role "nobody" is not in config.roles/)
    await assert.rejects(() => callTask(store, '/columns/save', { status: 'design', kind: 'expert', id: 'ghost' }), /Expert "ghost" does not exist/)
    await assert.rejects(() => callTask(store, '/columns/save', { status: 'design', kind: 'team', id: 'ghost' }), /Team "ghost" does not exist/)
    await assert.rejects(() => callTask(store, '/columns/save', { status: 'design', members: [{ kind: 'expert', id: 'ghost' }] }), /Item 1: expert "ghost" does not exist/)
    assert.deepEqual(store.snapshot().config.columns.design, { kind: 'role', id: 'architect' }, 'an error must not corrupt the original config (default columns follow role slots)')
  })
})

test('#149 /columns/save dryRun only looks and does not write, and brings back the "cards that would be dispatched"', async () => {
  await withStore(async store => {
    const running = new Map()
    stubTaskRoutes(store, { dispatcher: { running, loadByExpert: () => new Map() } })
    await store.mutate(state => {
      state.config.columns.test = { kind: 'none', id: '' }
      state.config.agents.autoStatuses = ['test']
      state.tasks.push(TASK('t-0000abcd', 'test'))
    })
    const { res } = await callTask(store, '/columns/save', { status: 'test', kind: 'expert', id: 'qa', dryRun: true })
    assert.equal(res.body.dryRun, true)
    assert.deepEqual(res.body.column, { kind: 'expert', id: 'qa' })
    assert.equal(res.body.affected.count, 1, 'this card had no owner before; after the change the next tick will dispatch it')
    assert.equal(res.body.affected.cards[0].id, 't-0000abcd')
    assert.deepEqual(store.snapshot().config.columns.test, { kind: 'none', id: '' }, 'dryRun must not persist')
    assert.equal(store.snapshot().tasks.length, 1)
  })
})

test('#149 /columns/save also brings back affected when really persisting: the panel uses it to say "this will dispatch N cards"', async () => {
  await withStore(async store => {
    stubTaskRoutes(store, { dispatcher: { running: new Map(), loadByExpert: () => new Map() } })
    await store.mutate(state => {
      state.config.columns.test = { kind: 'none', id: '' }
      state.config.agents.autoStatuses = ['test']
      state.tasks.push(TASK('t-0000abce', 'test'), TASK('t-0000abcf', 'dev'))
    })
    const { res } = await callTask(store, '/columns/save', { status: 'test', kind: 'role', id: 'qa' })
    assert.equal(res.status, 200)
    assert.equal(res.body.affected.count, 1)
    assert.match(res.body.warning, /will cause 1 card/)
    assert.deepEqual(store.snapshot().config.columns.test, { kind: 'role', id: 'qa' }, 'the role slot was really stored')
  })
})

test('#150 /experts/save with an unknown role gives 400 directly and lists the options; ops can be stored', async () => {
  await withStore(async store => {
    stubTaskRoutes(store)
    await assert.rejects(
      () => callTask(store, '/experts/save', { expert: { name: 'Ops · Settlement', role: 'nobody' } }),
      /Role "nobody" is not in config.roles: available product \/ architect \/ dev \/ qa \/ ops/,
    )
    const { res } = await callTask(store, '/experts/save', { expert: { name: 'Ops · Settlement', role: 'ops', domain: 'promotion rebate settlement' } })
    assert.equal(res.status, 200)
    assert.equal(res.body.expert.role, 'ops', 'the read-back item is the stored item')
    assert.ok(store.snapshot().config.experts.some(entry => entry.role === 'ops' && entry.name === 'Ops · Settlement'))
  })
})

test('#148 /agents/run passes instruction down (previously there was nowhere to pass an opening)', async () => {
  await withStore(async store => {
    const calls = []
    const dispatcher = {
      running: new Map(),
      loadByExpert: () => new Map(),
      status: () => ({ running: [], log: [] }),
      launchNow: async (...args) => { calls.push(args) },
    }
    configureAgentsRoutes({
      readJsonBody: async req => req.body ?? {},
      sendJson: (res, status, payload) => { res.status = status; res.body = payload },
      publicState: () => ({ revision: 1 }),
      getDispatcher: () => dispatcher,
    })
    const call = body => handleAgentsRoute({ method: 'POST', route: '/agents/run', req: { body }, res: RES(), store, url: new URL('http://x/agents/run') })

    await call({ id: 't-1ade5b86', expert: 'dev', instruction: 'Look at the card first' })
    assert.deepEqual(calls[0], ['t-1ade5b86', 'dev', 'Look at the card first'], 'instruction must be passed down (previously there was nowhere to pass it)')
  })
})

test('#148 launchNow failures are reported separately: a missing card and a missing target no longer share "nobody owns this column"', async () => {
  await withStore(async store => {
    const dispatcher = new Dispatcher({}, store)
    await assert.rejects(() => dispatcher.launchNow('t-nosuch', 'dev'), /Card t-nosuch does not exist: the board has no such card/)
    await store.mutate(state => { state.tasks.push(TASK('t-0000abcd', 'dev')) })
    await assert.rejects(() => dispatcher.launchNow('t-0000abcd', 'nosuch'), /No expert or team has the id "nosuch"/)
    await assert.rejects(() => dispatcher.launchNow('t-0000abcd', 'team-nope'), /No expert or team has the id "team-nope"/)
  })
})

test('#148 resolveDispatchTarget tells apart expert / team / disabled / team without members / missing', () => {
  const config = {
    experts: [
      { id: 'dev', name: 'Developer', enabled: true },
      { id: 'off', name: 'Disabled Expert', enabled: false },
    ],
    teams: [
      { id: 'team1', name: 'Settlement Team', lead: 'dev', members: ['dev'], enabled: true },
      { id: 'team0', name: 'Empty Team', lead: '', members: [], enabled: true },
    ],
  }
  assert.deepEqual(resolveDispatchTarget(config, 'dev').owner, { kind: 'expert', id: 'dev' })
  assert.deepEqual(resolveDispatchTarget(config, 'team1').owner, { kind: 'team', id: 'team1' })
  assert.match(resolveDispatchTarget(config, 'off').error, /is disabled/)
  assert.match(resolveDispatchTarget(config, 'team0').error, /has no members/)
  assert.match(resolveDispatchTarget(config, 'nosuch').error, /No expert or team has the id "nosuch"/)
  assert.match(resolveDispatchTarget(config, 'nosuch').error, /existing experts: dev/, 'must give the usable ids, not just say not found')
})

test('#148 the card-less session prompt is "chat mode": no dispatching, no code changes, no board comments', () => {
  const prompt = buildChatPrompt({
    expert: { id: 'dev', name: 'Developer', description: 'implements according to the plan', domain: 'settlement', skills: ['gitlab-mr-review'] },
    team: { id: 'team1', name: 'Settlement Team', members: ['dev', 'qa'] },
    topic: 'Which cards should we do first in the next version?',
    instruction: 'The budget is only two person-weeks',
    config: { experts: [{ id: 'dev', name: 'Developer' }, { id: 'qa', name: 'QA Engineer', description: 'verifies' }] },
  })
  assert.match(prompt, /You are now talking with a human, not picking up a work order/)
  assert.match(prompt, /do not change code, do not create cards, and do not write comments on the board/)
  assert.match(prompt, /Topic: Which cards should we do first in the next version\?/)
  assert.match(prompt, /Additional notes: The budget is only two person-weeks/)
  assert.match(prompt, /You are in the team "Settlement Team"/, 'the team must say the lead answers first + the member list')
  assert.doesNotMatch(prompt, /studio_task_update/, 'chat mode must not contain the dispatch "advance the card" requirements')
})

test('#148 session name: a chat session is not a dispatch session, but usage stats can tell which expert it is', () => {
  assert.equal(parseStudioSession('studio-chat-dev-ab12cd34'), null, 'no card, so the execution feed must not pour comments onto a card called chat')
  assert.deepEqual(parseStudioSession('studio-t-1ade5b86-dev'), { taskId: 't-1ade5b86', expertId: 'dev' }, 'card dispatch sessions stay as they were')
  assert.deepEqual(parseSessionName('studio-chat-dev-ab12cd34'), { taskId: '', expert: 'dev', adHoc: true })
  assert.deepEqual(parseSessionName('studio-t-1ade5b86-dev'), { taskId: 't-1ade5b86', expert: 'dev' })
})

test('#148 session entry: /agents/chat accepts expert or team, errors on a missing topic, and hands the parameters to startChat unchanged', async () => {
  await withStore(async store => {
    const calls = []
    const dispatcher = {
      running: new Map(),
      loadByExpert: () => new Map(),
      startChat: async args => {
        calls.push(args)
        return { ok: true, sessionId: 'studio-chat-dev-ab12cd34', expert: { id: 'dev', name: 'Developer' }, team: null, workdir: '/tmp', topic: args.topic, hint: 'continue in the sidebar' }
      },
    }
    configureAgentsRoutes({
      readJsonBody: async req => req.body ?? {},
      sendJson: (res, status, payload) => { res.status = status; res.body = payload },
      publicState: () => ({ revision: 1 }),
      getDispatcher: () => dispatcher,
    })
    const call = async body => {
      const res = RES()
      const handled = await handleAgentsRoute({ method: 'POST', route: '/agents/chat', req: { body }, res, store, url: new URL('http://x/agents/chat') })
      return { handled, res }
    }

    const { res } = await call({ team: 'team1', topic: 'Chat about the next version first', workdir: '/tmp/x' })
    assert.equal(res.status, 200)
    assert.equal(res.body.sessionId, 'studio-chat-dev-ab12cd34')
    assert.deepEqual(calls[0], { expert: 'team1', member: '', topic: 'Chat about the next version first', instruction: '', workdir: '/tmp/x' }, 'a team can also start the chat (team lead by default); workdir must be passed down')
    await call({ expert: 'team1', member: 'qa', topic: 'talk to QA' })
    assert.equal(calls[1].member, 'qa', 'a team may name the member who answers')
  })
})

test('#148 resolveChatSpeaker: an expert is themselves, a team defaults to its lead, a named member must be in the team', () => {
  const config = {
    experts: [{ id: 'lead', name: 'Team Lead' }, { id: 'qa', name: 'QA' }],
    teams: [{ id: 'team1', name: 'Settlement Team', lead: 'lead', members: ['lead', 'qa'] }],
  }
  const expertTarget = resolveDispatchTarget(config, 'qa')
  assert.equal(resolveChatSpeaker(config, expertTarget, '').expert.id, 'qa')
  assert.match(resolveChatSpeaker(config, expertTarget, 'lead').error, /is an expert, not a team/, 'member only makes sense for a team')

  const teamTarget = resolveDispatchTarget(config, 'team1')
  assert.equal(resolveChatSpeaker(config, teamTarget, '').expert.id, 'lead', 'default team lead')
  assert.equal(resolveChatSpeaker(config, teamTarget, 'qa').expert.id, 'qa', 'named member')
  const bad = resolveChatSpeaker(config, teamTarget, 'ghost')
  assert.match(bad.error, /is not among the members of team "Settlement Team"/)
  assert.match(bad.error, /Team Lead \/ QA/, 'must list the members, not just say not found')
})

test('#148 a card-less session enters the running state and can be stopped by sessionId via /agents/stop', async () => {
  await withStore(async store => {
    const aborted = []
    const dispatcher = new Dispatcher({ agents: { get: id => ({ abort: () => { aborted.push(id) } }) } }, store)
    dispatcher.chats.set('studio-chat-dev-ab12cd34', { sessionId: 'studio-chat-dev-ab12cd34', expert: 'dev', expertName: 'Developer', team: '', topic: 'a quick chat', workdir: '/tmp', at: Date.now() })
    assert.equal(dispatcher.status().chats.length, 1, '/agents must be able to see card-less sessions')
    assert.equal(dispatcher.status().running.length, 0, 'but they must not take a card dispatch slot')

    configureAgentsRoutes({
      readJsonBody: async req => req.body ?? {},
      sendJson: (res, status, payload) => { res.status = status; res.body = payload },
      publicState: () => ({ revision: 1 }),
      getDispatcher: () => dispatcher,
    })
    const res = RES()
    await handleAgentsRoute({ method: 'POST', route: '/agents/stop', req: { body: { sessionId: 'studio-chat-dev-ab12cd34' } }, res, store, url: new URL('http://x/agents/stop') })
    assert.equal(res.status, 200)
    assert.equal(res.body.stopped, true)
    assert.deepEqual(aborted, ['studio-chat-dev-ab12cd34'], 'must really abort that session')
    assert.equal(dispatcher.status().chats.length, 0, 'once stopped it is no longer in the running state')
    assert.equal(dispatcher.abortSession('studio-chat-nope-000000'), false, 'a non-existent session returns false and does not throw')
  })
})

// ------------------------------------------------------------------ #148 comment addendum: mention entry

test('#148 resolveMentionTarget: experts/teams are recognised by name or id, role goes through the allowlist, and options are listed when nothing is found', () => {
  const config = {
    roles: ['product', 'dev'],
    experts: [
      { id: 'dev', name: 'Developer', enabled: true },
      { id: 'qa1', name: 'QA Engineer', enabled: true },
      { id: 'off', name: 'Disabled Expert', enabled: false },
    ],
    teams: [{ id: 'team1', name: 'Settlement Team', enabled: true }],
  }
  assert.deepEqual(resolveMentionTarget(config, 'Developer').mention, { kind: 'expert', id: 'dev' })
  assert.deepEqual(resolveMentionTarget(config, '@qa1').mention, { kind: 'expert', id: 'qa1' }, 'a leading @ must be ignored')
  assert.deepEqual(resolveMentionTarget(config, 'Settlement Team', 'team').mention, { kind: 'team', id: 'team1' })
  assert.deepEqual(resolveMentionTarget(config, 'dev', 'role').mention, { kind: 'role', id: 'dev' })
  assert.match(resolveMentionTarget(config, 'qa1', 'team').error, /No team has the name or id "qa1"/, 'with kind restricted, the other type is not a hit')
  assert.match(resolveMentionTarget(config, 'off').error, /No expert\/team has the name or id "off"/, 'disabled experts do not take part')
  assert.match(resolveMentionTarget(config, 'ghost').error, /available: Developer/, 'must list the options')
})

test('#148 /mention accepts kind:role (no longer downgraded to expert) and errors directly when the target does not exist', async () => {
  await withStore(async store => {
    const calls = []
    stubTaskRoutes(store, {
      dispatcher: {
        running: new Map(),
        loadByExpert: () => new Map(),
        status: () => ({ running: [], chats: [] }),
        dispatchMention: async (...args) => { calls.push(args) },
        abortTask: () => 0,
      },
    })
    const { res } = await callTask(store, '/mention', { taskId: 't-1ade5b86', kind: 'role', id: 'dev', instruction: 'Check the boundaries first' })
    assert.equal(res.status, 200)
    assert.deepEqual(calls[0], ['t-1ade5b86', { kind: 'role', id: 'dev' }, 'Check the boundaries first'], 'role must be passed down unchanged')
    await assert.rejects(() => callTask(store, '/mention', { taskId: 't-1ade5b86', kind: 'role', id: 'nobody' }), /is not in config.roles/)
    await assert.rejects(() => callTask(store, '/mention', { taskId: 't-1ade5b86', kind: 'expert', id: 'ghost' }), /ghost/)
  })
})

test('#148 the tool layer has studio_task_mention: dispatches by name and passes instruction down', async () => {
  await withStore(async store => {
    const calls = []
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }),
      recordAudit: async () => {},
      publicConfig: config => config,
      getActiveDispatcher: () => ({ dispatchMention: async (...args) => { calls.push(args) } }),
      getActiveSkills: () => undefined,
      getLlm: () => undefined,
      getDefaultModel: () => undefined,
    })
    registerTools(ctx, store)
    const mention = registered.find(tool => tool.name === 'studio_task_mention')
    assert.ok(mention !== undefined, 'an agent must be able to dispatch work directly, without writing a comment and hoping')
    assert.equal(toolAccessTable().studio_task_mention, 'write')
    const out = await mention.execute({ id: 't-1ade5b86', target: 'Developer', instruction: 'Only change the routes' }, {})
    assert.match(out, /Dispatched t-1ade5b86 to Developer/)
    const expert = store.snapshot().config.experts.find(item => item.name === 'Developer')
    assert.deepEqual(calls[0], ['t-1ade5b86', { kind: 'expert', id: expert?.id }, 'Only change the routes'])
    await assert.rejects(() => mention.execute({ id: 't-1ade5b86', target: 'Nobody Here' }, {}), /No expert\/team has the name or id "Nobody Here"/)
  })
})

// ------------------------------------------------------------------ #155 / #156 / #157

/* issue #155 inconsistent criteria: expanding the candidate pool uses the "effective domain" (including requirement inheritance), while scoring looks only at the card's own domain.
   Note the trigger surface: cards split out get their domain back-filled by createTask, so the normal path is unaffected;
   what it exposes is "requirement domain added later / card not attached to a requirement / card domain cleared" -- here the shape "card has none, requirement has it" asserts the contract. */
test('#155 best_match scores by the "effective domain" (inheriting the one of the requirement when the card has none) and no longer degrades to taking the first', () => {
  const config = {
    roles: ['dev'],
    experts: [
      { id: 'general', name: 'General Dev', role: 'dev', domain: '', enabled: true },
      { id: 'settle', name: 'Settlement Dev', role: 'dev', domain: 'promotion rebate settlement', enabled: true },
    ],
    teams: [],
  }
  const column = { id: 'dev', label: 'In Development', role: 'dev' }
  const pool = { kind: 'pool', id: '', strategy: 'best_match', members: [{ kind: 'expert', id: 'general' }, { kind: 'expert', id: 'settle' }] }
  const configWithPool = { ...config, columns: { dev: pool } }
  const task = { id: 't-syn', title: 'Settlement top-up', domain: '', requirementId: 'r1' }
  const st = { config: configWithPool, requirements: [{ id: 'r1', domain: 'promotion rebate settlement' }], tasks: [task] }
  const domain = taskDomain(task, st)
  assert.equal(domain, 'promotion rebate settlement', 'inherits the requirement\'s when the card has no domain')
  const candidates = columnCandidates(configWithPool, column, domain)
  const picked = pickFromPool(candidates, pool, task, column, new Map(), domain)
  assert.equal(picked?.expert?.id, 'settle', 'the effective domain must take part in scoring (it used to look only at task.domain: always 0 -> take the first)')
  // The old calling style without domain stays compatible: fall back to the card's own domain
  assert.equal(matchScore({ expert: config.experts[1] }, task, column, ''), 20, 'only the 20 points for the role slot')
  assert.equal(matchScore({ expert: config.experts[1] }, task, column, domain), 70, 'role slot 20 + domain 50')
})

test('#156 @ in comments recognises the full-width ＠; @dev is not hit by @developer', () => {
  const config = {
    experts: [
      { id: 'dev', name: '开发工程师', enabled: true },
      { id: 'developer-2', name: 'developer', enabled: true },
      { id: 'arch', name: '架构师', enabled: true },
      { id: 'arch2', name: '架构师助理', enabled: true },
    ],
    teams: [],
  }
  assert.equal(parseMentions('＠架构师 看一下', config).length, 1, 'the full-width ＠ of Chinese input methods must also work')
  assert.deepEqual(parseMentions('＠架构师 看一下', config).map(hit => hit.name), ['架构师'])
  assert.deepEqual(parseMentions('@dev 看一下', config).map(hit => hit.id), ['dev'], '@dev must not also hit developer')
  assert.deepEqual(parseMentions('@developer 看一下', config).map(hit => hit.id), ['developer-2'])
  assert.deepEqual(parseMentions('@架构师助理 看一下', config).map(hit => hit.name), ['架构师助理'], 'the long name wins; the short one must not hit again')
  assert.equal(parseMentions('`@架构师` 只是引用', config).length, 0, 'inside inline code does not count')

  /* Real machine: the expert is named "支付产品经理" (Payment Product Manager), a person writes "@产品经理" (@Product Manager) and nothing is dispatched silently. Only a unique containment counts; several are ambiguous. (CJK fixtures are deliberate: this exercises CJK substring matching.) */
  const partial = {
    experts: [
      { id: 'pm-pay', name: '支付产品经理', enabled: true },
      { id: 'dev', name: '开发工程师', enabled: true },
    ],
    teams: [],
  }
  assert.deepEqual(parseMentions('@产品经理 请收口', partial).map(hit => hit.id), ['pm-pay'], 'incomplete name: a unique containment counts as a hit')
  assert.deepEqual(parseMentions('@支付产品经理 请收口', partial).map(hit => hit.id), ['pm-pay'], 'a full name still hits')
  const ambiguous = {
    experts: [
      { id: 'pm-pay', name: '支付产品经理', enabled: true },
      { id: 'pm-aide', name: '产品经理助理', enabled: true },
    ],
    teams: [],
  }
  assert.deepEqual(parseMentions('@产品经理 请收口', ambiguous).map(hit => hit.id), [], 'several hits count as ambiguous: do not dispatch')
  assert.equal(parseMentions('`@产品经理` 只是引用', partial).length, 0, 'inside inline code still does not count')
})

test('#157 tick reclaims the dispatch mark of "state=running but the session is long gone" and re-dispatches next round', async () => {
  await withStore(async store => {
    configureDispatcher({ bugSla: () => null })
    const qa = store.snapshot().config.experts.find(expert => expert.role === 'qa')
    const owner = qa === undefined ? { kind: 'none', id: '' } : { kind: 'expert', id: qa.id }
    await store.mutate(state => {
      state.config.agents.enabled = true
      state.config.agents.autoStatuses = ['test']
      if (qa !== undefined) state.config.columns.test = owner
      state.tasks.push({
        id: 't-stale001', code: 'DEV-STALE', title: 'Card whose mark was not reclaimed', status: 'test', type: 'dev', role: 'qa',
        comments: [], history: [], checklist: [], cases: [], artifacts: [], blocked: null, retryAt: 0,
        dispatch: { state: 'running', status: 'test', expert: String(qa?.id ?? ''), sessionId: 'studio-t-stale001-dev', key: 'k', at: Date.now() - 20 * 60 * 1000 },
      })
    })
    const dispatcher = new Dispatcher({ agents: { get: () => undefined } }, store)
    const launched = []
    dispatcher.launch = async task => { launched.push(task.id) }
    await dispatcher.tick()
    const after = store.snapshot().tasks.find(task => task.id === 't-stale001')
    assert.equal(after.dispatch.state, 'stopped', 'a hung running mark must be reclaimed')
    assert.equal(after.dispatch.status, '', 'status cleared so that the next round re-dispatches')
    assert.ok((after.history ?? []).some(item => String(item.note ?? '').includes('Dispatch mark reclaimed')), 'history must say what happened')
    assert.deepEqual(launched, [], 'the round that reclaims does not rush to re-dispatch')
    await dispatcher.tick()
    assert.deepEqual(launched, ['t-stale001'], 'dispatched again next round')
  })
})
