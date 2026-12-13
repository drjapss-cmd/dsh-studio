// Batch three: optimistic-lock wiring, delete confirmation, stall criterion, tray navigation, design review comments, editable fields on the plan tab.
// Shape: drive the host directly wherever possible (changing the type renumbers the card); pure front-end wiring is guarded by source assertions.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { configureExecutor, updateTask } from '../src/host/executor.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

configureExecutor(new Proxy({ serviceDependencies: () => [], serviceConflicts: () => undefined }, { get: (target, key) => (key in target ? target[key] : () => undefined) }))

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ux-batch-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    return await fn(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('changing the type renumbers: DEV-001 turned into a bug card becomes BUG-001 (incrementing within the same requirement)', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.requirements.push({ id: 'req-1', code: 'REQ-2026-001', title: 'Inventory', status: 'active', points: [], docs: [], history: [] })
      state.tasks.push({
        id: 't-dev', code: 'DEV-001', title: 'Implement reservation', type: 'dev', status: 'dev', role: 'dev',
        requirementId: 'req-1', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
      state.tasks.push({
        id: 't-bug', code: 'BUG-001', title: 'Existing bug', type: 'bug', status: 'dev', role: 'dev',
        requirementId: 'req-1', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    const changed = await updateTask(store, 't-dev', { type: 'bug' })
    assert.equal(changed.type, 'bug')
    assert.equal(changed.code, 'BUG-002', 'it must not stay DEV-001 as a bug card, nor collide with the existing BUG-001')

    // changing only the priority must not touch the code
    const same = await updateTask(store, 't-dev', { priority: 'urgent' })
    assert.equal(same.code, 'BUG-002', 'the code stays unchanged when neither the type nor the requirement changed')
  })
})

test('optimistic lock: a concurrent edit carrying ifVersion is rejected and the card content is not lost', async () => {
  await withStore(async store => {
    await store.mutate(state => {
      state.tasks.push({
        id: 't-lock', code: 'DEV-003', title: 'Concurrency', type: 'dev', status: 'dev', role: 'dev',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    const first = await updateTask(store, 't-lock', { priority: 'urgent' })
    const version = Number(first.version)
    const second = await updateTask(store, 't-lock', { priority: 'normal', ifVersion: version })
    assert.equal(second.priority, 'normal')
    await assert.rejects(
      () => updateTask(store, 't-lock', { title: 'Title changed on an old version', ifVersion: version }),
      error => error?.code === 'version_conflict' && error?.current?.id === 't-lock',
      'a write based on an old version must return 409 with the current card',
    )
    assert.notEqual(store.snapshot().tasks.find(item => item.id === 't-lock').title, 'Title changed on an old version', 'the rejected write must not be stored')
  })
})

test('all panel write paths carry ifVersion (drawer / drag / command palette / whole-column advance), 409 is shown in place', () => {
  const client = source('client.src.js')
  const drawer = source('web/src/studio/drawer.js')
  const palette = source('web/src/studio/palette.js')
  assert.match(client, /failure\.status = response\.status/, 'api() must expose the status code')
  assert.match(client, /failure\.code = payload\.code/, 'api() must expose the business code')
  assert.match(drawer, /ifVersion: Number\(task\.version\)/, 'the drawer generic write entry must carry ifVersion')
  assert.match(drawer, /const guard = Number\.isInteger\(Number\(task\.version\)\)/, 'advancing must carry ifVersion too')
  assert.match(drawer, /version_conflict/, '409 must be shown in place and refresh')
  assert.match(client, /ifVersion: version/, 'board drag must carry ifVersion')
  assert.match(palette, /ifVersion: Number\(card\.version\)/, 'command palette advance must carry ifVersion')
  assert.match(palette, /ifVersion: Number\(task\.version\)/, 'whole-column advance must carry ifVersion per card')
})

test('optimistic lock: the panel no longer sends a bare hand-filled patch without a version (regression guard)', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.ok(!/api\('\/task\/update', \{ id: task\.id, patch \}\)/.test(drawer), 'the generic write entry must not go without ifVersion')
})

test('deleting an artifact / checklist item needs a second confirmation', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /const removeArtifact = async \(item\) => \{[\s\S]{0,300}confirmDialog\(/, 'deleting an artifact must confirm first')
  assert.match(drawer, /const removeChecklist = async \(item\) => \{[\s\S]{0,300}confirmDialog\(/, 'deleting a checklist item must confirm first')
})

test('the card stall criterion follows the server (task.stalled)', () => {
  const card = source('web/src/studio/card.js')
  assert.match(card, /if \(task\.stalled === true\) return 'stalled'/, 'a crashed card must show as stalled per the server verdict')
})

test('rows of the run tray can open the matching card', () => {
  const tray = source('web/src/studio/run-tray.js')
  const client = source('client.src.js')
  assert.match(tray, /function RunTray\(\{ state, onOpenTask \}\)/)
  assert.match(tray, /typeof onOpenTask === 'function' && info\.taskId/)
  assert.match(tray, /role: 'button'/, 'clickable rows need keyboard-accessible semantics')
  assert.match(client, /h\(RunTray, \{ state, onOpenTask: id => setOpenId\(id\) \}\)/)
})

test('design review: a comment can be written, and rejection must give one', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /'data-design-note': ''/, 'the design page needs a comment input')
  assert.match(drawer, /action === 'changes'[\s\S]{0,600}promptDialog\(/, 'rejection must open the comment prompt')
  assert.match(drawer, /Requesting changes needs a comment/, 'an empty rejection must be blocked')
  assert.match(drawer, /status: 'changes_requested', note: String\(written\)\.trim\(\)/, 'the comment must be submitted with the review')
})

test('the plan tab can change type / priority / parent task', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /type: task\.type \?\? 'requirement'/, 'the plan draft must carry the type')
  assert.match(drawer, /priority: task\.priority \?\? 'normal'/, 'the plan draft must carry the priority')
  assert.match(drawer, /parent: task\.parent \?\? ''/, 'the plan draft must carry the parent task')
  assert.match(drawer, /'aria-label': 'Parent task'/, 'the page must have a parent task selector')
  assert.match(drawer, /type: plan\.type,[\s\S]{0,120}priority: plan\.priority,/, 'saving the plan must submit all three together')
})

test('settings page: a BoardUI dropdown also counts as unsaved (only inside a draft block)', () => {
  const client = source('client.src.js')
  assert.match(client, /const inDraftScope = event =>/, 'must be able to tell whether it is a draft block')
  assert.match(client, /if \(tag === undefined \|\| tag === null\) \{[\s\S]{0,200}setDirty\(true\)/, 'a dropdown event without tagName must be able to mark dirty')
  assert.match(client, /'data-draft-form': \['board', 'agents'\]\.includes\(section\)/, 'draft blocks are declared by the container')
})
