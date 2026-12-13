// Cloud drive orphan folder detection (the criteria of npm run drive:gc): conservative, only deletes folders that "look like requirement folders and are referenced by nobody".
import assert from 'node:assert/strict'
import test from 'node:test'

import { classifyDriveFolders, gcSummary } from '../src/host/drive-gc.js'

const folder = (name, token) => ({ name, token, type: 'folder' })

test('orphans: name looks like REQ-* and the ledger does not reference it → delete; referenced → keep', () => {
  const items = [
    folder('REQ-2026-001 Points redemption', 't-req-live'),
    folder('REQ-2026-001 Points redemption', 't-req-orphan'),
    folder('Unassigned projects', 't-unassigned'),
    folder('ORD Order Center', 't-project'),
    { name: 'report.md', token: 't-file', type: 'file' },
  ]
  const out = classifyDriveFolders(items, {
    requirementTokens: ['t-req-live'],
    projectFolders: { 'proj-1': 't-project' },
    liveProjectIds: ['proj-1'],
    unassignedToken: 't-unassigned',
  })
  assert.deepEqual(out.orphan.map(item => item.token), ['t-req-orphan'])
  assert.deepEqual(out.keep.map(item => item.token).sort(), ['t-file', 't-project', 't-req-live', 't-unassigned'])
  assert.match(gcSummary(out), /Kept 4, orphaned 1/)
})

test('conservative: anything not understood is kept, files are never deleted', () => {
  const out = classifyDriveFolders([
    folder('Backup 2026-11', 't-a'),
    folder('REQ-2026-002 also looks like a requirement but is unreferenced', 't-b'),
    { name: 'x.md', token: 't-c', type: 'file' },
    { name: 'No type and not REQ either', token: 't-d' },
  ], { requirementTokens: [], projectFolders: {} })
  assert.deepEqual(out.orphan.map(item => item.token), ['t-b'], 'Only REQ-* can be orphans')
  assert.equal(out.keep.length, 3)
})

test('every unreferenced REQ-* counts as an orphan; an empty list does not blow up', () => {
  const many = Array.from({ length: 3 }, (_, i) => folder(`REQ-2026-10${i} x`, `t-${i}`))
  assert.equal(classifyDriveFolders(many, {}).orphan.length, 3)
  assert.deepEqual(classifyDriveFolders([], {}), { keep: [], orphan: [] })
  assert.deepEqual(classifyDriveFolders(undefined, {}), { keep: [], orphan: [] })
})

test('project deleted but its folder remains → also an orphan (happens when deleting a project without deleteFolder)', () => {
  const items = [
    { name: 'ADM admin-portal', token: 't-orphan-project', type: 'folder' },
    { name: 'ORD Order Center', token: 't-live-project', type: 'folder' },
    { name: 'Unassigned projects', token: 't-unassigned', type: 'folder' },
  ]
  const out = classifyDriveFolders(items, {
    requirementTokens: [],
    projectFolders: { 'proj-gone': 't-orphan-project', 'proj-ord': 't-live-project', __unassigned__: 't-unassigned' },
    liveProjectIds: ['proj-ord'],
    unassignedToken: 't-unassigned',
  })
  assert.deepEqual(out.orphan.map(item => item.token), ['t-orphan-project'])
  assert.equal(out.keep.length, 2, 'In-use project folders and the unassigned folder must be kept')
  // Without liveProjectIds this check is skipped (conservative)
  const lenient = classifyDriveFolders(items, { projectFolders: { 'proj-gone': 't-orphan-project' }, requirementTokens: [] })
  assert.equal(lenient.orphan.length, 0)
})
