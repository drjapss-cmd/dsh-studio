// Design review rejection = back to "pending review" (owner decision 2026-12-01): the card returns to the design column, and the design status must not stay at "changes requested".
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { saveTaskDesign } from '../src/host/reviews.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-design-reject-'))
  const store = new StudioStore(join(dir, 'dsh-studio.json'), { dbFile: join(dir, 'dsh-studio.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push({
        id: 't-1', code: 'DEV-001', title: 'Card with a design', status: 'dev', type: 'dev',
        createdAt: Date.now(), updatedAt: Date.now(), history: [], cases: [], checklist: [], artifacts: [],
        design: { status: 'approved', drafts: [{ id: 'd1', name: 'Draft A', link: 'https://example.com/a' }], chosenId: 'd1', note: '' },
      })
    })
    await fn(store)
  } finally {
    try { store.db?.close?.() } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
}

test('design review rejection: status returns to "pending review", the reason stays in note and history, the card returns to the design column', async () => {
  await withStore(async store => {
    await saveTaskDesign(store, 't-1', { status: 'changes_requested', note: 'Spacing and grid do not match, review again after fixing' }, 'Architect')
    const task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.design.status, 'pending', 'after rejection it goes back to pending review, no longer stuck at "changes requested"')
    assert.match(String(task.design.note ?? ''), /Spacing and grid/, 'the rejection reason must stay in design.note')
    assert.equal(task.status, 'design', 'the card returns to the design column (reusing the design send-back rule)')
    const notes = (task.history ?? []).map(entry => String(entry.note ?? ''))
    assert.ok(notes.some(note => note.includes('Design review rejected')), 'history must have a rejection entry: ' + notes.join(' / '))
    assert.ok(notes.some(note => note.includes('Design sent back')), 'history must have the entry for returning to the design column')
  })
})

test('with the design gate off, an explicit rejection also returns the card to the design column (gate off ≠ a rejected design may still enter development)', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.config.design = { ...(state.config.design ?? {}), enabled: false } })
    await saveTaskDesign(store, 't-1', { status: 'changes_requested', note: 'The design needs changes' }, 'Architect')
    const task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.design.status, 'pending')
    assert.equal(task.status, 'design', 'must return to the design column even with the gate off')
  })
})

test('design review approved: status stays approved, the card does not move', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.tasks[0].status = 'design' })
    await saveTaskDesign(store, 't-1', { status: 'approved' }, 'Architect')
    const task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.design.status, 'approved')
    assert.equal(task.status, 'design')
  })
})
