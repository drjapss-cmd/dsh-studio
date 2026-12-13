// Model drift of a dispatch session: the config says Flash but the session still runs the Pro it was created with — detection and path derivation.
import assert from 'node:assert/strict'
import test from 'node:test'

import { driftNote, isModelDrift, sessionDirOf, sessionWorkspaceSlug } from '../src/host/model-drift.js'

const flash = { provider: 'deepseek-official', model: 'deepseek-v4.1-flash' }
const pro = { provider: 'deepseek-official', model: 'deepseek-v4-pro' }

test('isModelDrift: a different model is drift (real machine: configured flash, session runs pro)', () => {
  assert.equal(isModelDrift(pro, flash), true)
  assert.equal(isModelDrift(flash, flash), false)
})

test('isModelDrift: provider is only compared when the config specifies it', () => {
  assert.equal(isModelDrift({ model: 'm', provider: 'a' }, { model: 'm', provider: 'b' }), true)
  assert.equal(isModelDrift({ model: 'm', provider: 'a' }, { model: 'm' }), false, 'config without provider = borrows the host default')
})

test('isModelDrift: undecidable cases are not treated as drift (no false positives)', () => {
  assert.equal(isModelDrift(null, flash), false, 'the session has not sent a request yet')
  assert.equal(isModelDrift(pro, null), false, 'no config')
  assert.equal(isModelDrift(pro, { model: '' }), false, 'config is empty')
})

test('sessionWorkspaceSlug: how DSH names the session directory', () => {
  assert.equal(sessionWorkspaceSlug('C:\\Users\\hp\\dsh-workspace'), '--C-Users-hp-dsh-workspace--')
  assert.equal(sessionWorkspaceSlug('/home/lyf/dsh-workspace'), '--home-lyf-dsh-workspace--')
  assert.equal(sessionWorkspaceSlug(''), '')
})

test('sessionDirOf: home + slug + session name; missing arguments return an empty string (the caller skips archiving accordingly)', () => {
  assert.equal(
    sessionDirOf('/home/lyf', '/home/lyf/dsh-workspace', 'studio-t-1-dev'),
    '/home/lyf/.dsh/sessions/--home-lyf-dsh-workspace--/studio-t-1-dev',
  )
  assert.equal(sessionDirOf('/home/lyf', '', 'studio-t-1-dev'), '')
  assert.equal(sessionDirOf('/home/lyf', '/tmp/x', ''), '')
})

test('driftNote: states the actual model, the expected model and the action taken', () => {
  const note = driftNote(pro, flash)
  assert.match(note, /deepseek-official\/deepseek-v4-pro/)
  assert.match(note, /deepseek-official\/deepseek-v4\.1-flash/)
  assert.match(note, /archived the old session and rebuilt it per the configuration/)
})

// ---------------------------------------------------------------- rebuild path
// 2026-11-25 real machine: guardModelDrift derived the old session path from the "current dispatch directory"; after the card changed directory,
// the rename missed → create hit "already exists" → fell back to resume, and the comment said "archived and rebuilt",
// while it was actually still running pro (ending in 503 No available channel). These two tests pin down the real path and the failure branch.
import { readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Dispatcher, configureDispatcher } from '../src/host/dispatcher.js'

function driftHarness({ locationPath, models }) {
  const comments = []
  configureDispatcher({ commentTask: async (_store, id, body) => { comments.push({ id, body }) } })
  const store = { snapshot: () => ({ config: {}, tasks: [], requirements: [] }), mutate: async fn => fn({}) }
  const ctx = {
    agents: { get: () => undefined },
    get: key => (key === 'sessionPersistence'
      ? { stat: async id => ({ header: { id }, location: locationPath === '' ? undefined : { kind: 'file', path: locationPath(id) } }) }
      : undefined),
  }
  const dispatcher = new Dispatcher(ctx, store)
  return { dispatcher, comments }
}

const handleFor = (model, state = {}) => ({
  agent: { session: { requestContext: () => ({ provider: model.provider, model: model.model }) } },
  dispose: async () => { state.disposed = true },
})

test('drift rebuild: archive from the real directory given by sessionPersistence (no longer derived from the current cwd)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-drift-'))
  const sessionId = 'studio-t-drift1-dev'
  const realDir = join(root, '--home-old-workspace--', sessionId)
  await mkdir(realDir, { recursive: true })
  try {
    const { dispatcher, comments } = driftHarness({
      locationPath: id => join(root, '--home-old-workspace--', id),
      models: {},
    })
    dispatcher.archiveRoot = () => join(root, 'archive')
    const state = {}
    const rebuiltHandle = handleFor(flash, state)
    let opened = 0
    const out = await dispatcher.guardModelDrift({
      handle: handleFor(pro, state),
      sessionId,
      dir: join(root, 'repo-current'), // the current dispatch directory has changed; deriving from it would miss
      agentOptions: flash,
      task: { id: 't-drift1' },
      openSession: async () => { opened += 1; return rebuiltHandle },
    })
    assert.equal(out, rebuiltHandle, 'a successful rebuild must return the new session')
    assert.equal(opened, 1)
    assert.equal(state.disposed, true, 'the old session must be disposed first')
    const stillThere = await stat(realDir).then(() => true).catch(() => false)
    assert.equal(stillThere, false, 'the old session directory must really be renamed away, not left in place')
    const archivedEntries = readdirSync(join(root, 'archive', '--home-old-workspace--'))
    assert.equal(archivedEntries.some(name => name.startsWith(sessionId + '.stale-')), true, 'the archive directory must carry a .stale- suffix')
    assert.equal(readdirSync(join(root, '--home-old-workspace--')).length, 0, 'no .stale-* may remain under sessions/<slug>/ (the host would scan it and flag it corrupt)')
    assert.equal(comments.length, 1, 'a successful rebuild must also leave a comment on the card (stating which directory was archived)')
    assert.match(comments[0].body, /rebuilt per the configuration/)
    assert.match(comments[0].body, new RegExp(sessionId))
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {})
  }
})

test('drift rebuild failure: the old session cannot be archived and the rebuilt one still has the old model → fail explicitly, never run on the old model', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-drift2-'))
  try {
    const { dispatcher, comments } = driftHarness({ locationPath: () => '', models: {} })
    await assert.rejects(
      () => dispatcher.guardModelDrift({
        handle: handleFor(pro),
        sessionId: 'studio-t-drift2-dev',
        dir: join(root, 'repo-current'),
        agentOptions: flash,
        task: { id: 't-drift2' },
        openSession: async () => handleFor(pro),
      }),
      error => {
        assert.match(String(error.message), /The session model is still deepseek-official\/deepseek-v4-pro/)
        assert.match(String(error.message), /the model did not change after rebuilding/)
        return true
      },
    )
    assert.equal(comments.length, 1)
    assert.match(comments[0].body, /failed to archive/)
    assert.match(comments[0].body, /this round will not run/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {})
  }
})

test('no drift means no action: no dispose, no rebuild, no comment', async () => {
  const { dispatcher, comments } = driftHarness({ locationPath: () => '', models: {} })
  const handle = handleFor(flash)
  const out = await dispatcher.guardModelDrift({
    handle,
    sessionId: 'studio-t-ok-dev',
    dir: '/tmp/x',
    agentOptions: flash,
    task: { id: 't-ok' },
    openSession: async () => { throw new Error('should not rebuild') },
  })
  assert.equal(out, handle)
  assert.equal(comments.length, 0)
})
