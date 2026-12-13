// #8 regression: none of the three studio_task_artifact actions may "throw but still write"
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

test('studio_task_artifact: add / update / remove do not throw and the writes are real', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-artifact-'))
  const store = new StudioStore(join(dir, 'state.json'), {
    dbFile: join(dir, 'state.db'),
    secrets: new SecretStore(join(dir, '.secrets.json')),
  })
  try {
    await store.ready
    const tools = []
    const ctx = { tools: { register: tool => { tools.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }),
      recordAudit: async () => {},
      getActiveDispatcher: () => undefined,
      getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    await store.mutate(state => {
      state.tasks.push({
        id: 't-art-1', code: 'DEV-999', title: '(self-check) artifact tool', type: 'requirement',
        status: 'dev', role: 'dev', comments: [], history: [], checklist: [], cases: [], artifacts: [],
        updatedAt: Date.now(),
      })
    })
    const artifactTool = tools.find(tool => tool.name === 'studio_task_artifact')
    assert.ok(artifactTool !== undefined, 'studio_task_artifact should be registered')

    // add：this line used to always throw Cannot read properties of undefined (reading 'length')
    const added = await artifactTool.execute({ id: 't-art-1', kind: 'doc', title: 'self-check artifact', ref: 'tmp/x.md', content: 'body', sync: false }, {})
    assert.match(String(added), /now 1\./)
    const card = store.snapshot().tasks.find(item => item.id === 't-art-1')
    assert.equal(card.artifacts.length, 1, 'the artifact must really be written')
    const artifactId = card.artifacts[0].id

    // update
    const updated = await artifactTool.execute({ id: 't-art-1', action: 'update', artifactId, kind: 'doc', title: 'edited title', content: 'new body', sync: false }, {})
    assert.match(String(updated), /now 1\./)
    assert.equal(store.snapshot().tasks.find(item => item.id === 't-art-1').artifacts[0].title, 'edited title')

    // remove
    const removed = await artifactTool.execute({ id: 't-art-1', action: 'remove', artifactId, sync: false }, {})
    assert.match(String(removed), /now 0\./)
    assert.equal(store.snapshot().tasks.find(item => item.id === 't-art-1').artifacts.length, 0)

    // limit: hitting the cap must throw, not silently drop the one just added (the old slice(0, 40) lost data that way)
    await store.mutate(state => { state.config.limits = { ...(state.config.limits ?? {}), artifactsPerTask: 2 } })
    await artifactTool.execute({ id: 't-art-1', kind: 'doc', title: 'first', sync: false }, {})
    await artifactTool.execute({ id: 't-art-1', kind: 'doc', title: 'second', sync: false }, {})
    await assert.rejects(
      () => artifactTool.execute({ id: 't-art-1', kind: 'doc', title: 'third', sync: false }, {}),
      /at most 2 deliverables/,
      'hitting the cap must throw explicitly',
    )
    const capped = store.snapshot().tasks.find(item => item.id === 't-art-1')
    assert.equal(capped.artifacts.length, 2, 'the rejected one must not be stored, nor push out existing ones')
    assert.deepEqual(capped.artifacts.map(item => item.title), ['first', 'second'])

    // update must also throw when the target is missing, rather than "succeed but change nothing"
    await assert.rejects(
      () => artifactTool.execute({ id: 't-art-1', action: 'update', artifactId: 'a-missing', title: 'x', sync: false }, {}),
      /Deliverable "a-missing" not found/,
    )
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
