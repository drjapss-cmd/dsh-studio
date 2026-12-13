import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { StudioStore } from '../src/host/store.js'

/* When two processes are open at the same time, it used to be a "whole-package overwrite" - the later writer erased the other's changes,
   leaving only one side's data on disk, **with no log, no audit and no error** (measured by the backend architect on 2026-11-18:
   A creates taskA, B creates taskB → only taskB on disk).
   Now the base version is compared before writing to disk, and the second write reports a conflict directly instead of silently overwriting. */
describe('store: single-writer check (silent overwrite is not allowed)', () => {
  it('two instances write in sequence: the second is rejected, the first one\'s data stays on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-cas-'))
    const file = join(dir, 'state.db')
    try {
      const first = new StudioStore(file)
      await first.ready
      const second = new StudioStore(file)
      await second.ready

      await first.mutate(state => { state.tasks.push({ id: 'taskA', title: 'A' }) })

      // The second instance is still based on the old version - it must be rejected instead of overwriting taskA
      await assert.rejects(
        () => second.mutate(state => { state.tasks.push({ id: 'taskB', title: 'B' }) }),
        /modified by another process/,
      )

      const reader = new StudioStore(file)
      await reader.ready
      const ids = reader.state.tasks.map(task => task.id)
      assert.deepEqual(ids, ['taskA'], 'the card written first should be kept on disk instead of being overwritten by the later one')
    } finally {
      // On Windows the directory cannot be removed while the SQLite handle is open: a cleanup failure must not turn the assertions red
      try { rmSync(dir, { recursive: true, force: true }) } catch { /* left to the system temp directory */ }
    }
  })

  it('consecutive writes from the same instance are unaffected (the check must not hurt itself)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-cas-'))
    const file = join(dir, 'state.db')
    try {
      const store = new StudioStore(file)
      await store.ready
      await store.mutate(state => { state.tasks.push({ id: 'one' }) })
      await store.mutate(state => { state.tasks.push({ id: 'two' }) })

      const reader = new StudioStore(file)
      await reader.ready
      assert.deepEqual(reader.state.tasks.map(task => task.id), ['one', 'two'])
    } finally {
      // On Windows the directory cannot be removed while the SQLite handle is open: a cleanup failure must not turn the assertions red
      try { rmSync(dir, { recursive: true, force: true }) } catch { /* left to the system temp directory */ }
    }
  })
})
