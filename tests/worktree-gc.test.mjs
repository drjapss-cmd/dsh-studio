// worktree directory health check: only "not in git worktree list" = orphan; age and size are measured and passed in by the caller.
import assert from 'node:assert/strict'
import test from 'node:test'

import { classifyWorktrees, formatBytes, normalizePath, worktreeGcLine } from '../src/host/worktree-gc.js'

const dirs = [
  { name: 'alive', path: 'E:/repo/.agents/worktrees/alive', ageDays: 30, sizeBytes: 1000 },
  { name: 'old', path: 'E:/repo/.agents/worktrees/old', ageDays: 20, sizeBytes: 5_000_000 },
  { name: 'fresh', path: 'E:/repo/.agents/worktrees/fresh', ageDays: 2, sizeBytes: 3000, hasSymlinkChildren: true },
]

test('registered ones are kept, unregistered ones count as orphans', () => {
  const result = classifyWorktrees({ dirs, registered: ['E:\\repo\\.agents\\worktrees\\alive'], minAgeDays: 7 })
  assert.deepEqual(result.kept.map(row => row.name), ['alive'], 'backslash paths also count as registered')
  assert.deepEqual(result.orphans.map(row => row.name), ['old', 'fresh'], 'sorted by size, largest first')
  assert.equal(result.orphans[0].removable, true)
  assert.equal(result.orphans[1].removable, false, 'left alone when under 7 days old')
  assert.match(result.orphans[1].reason, /younger than 7 days/)
})

test('size summary: the orphan total and the "removable" amount are counted separately', () => {
  const result = classifyWorktrees({ dirs, registered: [], minAgeDays: 7 })
  assert.equal(result.summary.total, 3)
  assert.equal(result.summary.orphanBytes, 1000 + 5_000_000 + 3000)
  assert.equal(result.summary.removableBytes, 1000 + 5_000_000, 'fresh is not yet 7 days old, so it is not removable')
})

test('the summary line says "how much is removable / whether --apply is needed"', () => {
  const result = classifyWorktrees({ dirs, registered: ['E:/repo/.agents/worktrees/alive'], minAgeDays: 7 })
  const dry = worktreeGcLine(result, { apply: false, minAgeDays: 7 })
  assert.match(dry, /Orphans 2 \/ total 3/)
  assert.match(dry, /can be removed/)
  assert.match(dry, /--apply/)
  const applied = worktreeGcLine(result, { apply: true, minAgeDays: 7 })
  assert.match(applied, /cleaned/)
  assert.ok(!applied.includes('--apply'))
  assert.equal(worktreeGcLine({ orphans: [], kept: [], summary: { total: 0, orphanBytes: 0, removableBytes: 0 } }), 'No worktree directories; nothing to clean up')
})

test('path normalization and size format', () => {
  assert.equal(normalizePath('E:\\repo\\.agents\\'), 'e:/repo/.agents')
  assert.equal(normalizePath('E:/repo/.agents'), 'e:/repo/.agents', 'case-insensitive')
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB')
  assert.equal(formatBytes(3 * 1024 * 1024 * 1024), '3.00 GB')
})

test('empty input does not blow up (a machine without .agents/worktrees)', () => {
  const result = classifyWorktrees({})
  assert.deepEqual(result.orphans, [])
  assert.deepEqual(result.kept, [])
  assert.equal(result.summary.total, 0)
})
