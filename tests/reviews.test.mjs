// issue #9 items 2/4: requirement reference normalization + review tools (previously only HTTP routes could do this).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { requirementRefHint, resolveRequirement, reviewRequirement, saveTaskDesign } from '../src/host/reviews.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

const requirements = [
  { id: 'req-078f16', code: 'REQ-2026-001', title: 'Refund ledger', status: 'draft', review: null },
  { id: 'req-aaaa11', code: 'REQ-2026-002', title: 'Reconciliation', status: 'draft', review: null },
]

test('reference normalization: both internal id and code find the requirement, case-insensitive', () => {
  const state = { requirements }
  assert.equal(resolveRequirement(state, 'req-078f16')?.id, 'req-078f16')
  assert.equal(resolveRequirement(state, 'REQ-2026-002')?.id, 'req-aaaa11')
  assert.equal(resolveRequirement(state, 'req-2026-001')?.id, 'req-078f16', 'code is case-insensitive')
  assert.equal(resolveRequirement(state, 'REQ-9999') , undefined)
  assert.equal(resolveRequirement(state, '  '), undefined)
})

test('when not found, list the available references instead of just saying no requirement', () => {
  const hint = requirementRefHint({ requirements }, 'REQ-2026-999')
  assert.match(hint, /Requirement "REQ-2026-999" not found/)
  assert.match(hint, /REQ-2026-001 \(req-078f16\)/)
  assert.match(hint, /either can be passed/, 'must tell the user the correct format')
})

test('requirement review: submit / approve / reject share one code path, and the code can be passed too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-reviews-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => { state.requirements.push({ ...requirements[0], points: [], docs: [], history: [], pool: null }) })

    const submitted = await reviewRequirement(store, { id: 'REQ-2026-001', decision: 'submit', by: 'Product Manager' })
    assert.equal(submitted.status, 'review')
    assert.equal(submitted.review.status, 'pending')

    const approved = await reviewRequirement(store, { id: 'req-078f16', decision: 'approve', by: 'Architect', note: 'Scope is clear' })
    assert.equal(approved.status, 'active', 'after approval it becomes active; only then is splitting into cards allowed')
    assert.equal(approved.review.status, 'approved')
    assert.equal(approved.review.note, 'Scope is clear')

    await assert.rejects(() => reviewRequirement(store, { id: 'req-078f16', decision: 'reject', by: 'Architect' }), /write a review comment/)
    const rejected = await reviewRequirement(store, { id: 'req-078f16', decision: 'reject', by: 'Architect', note: 'Acceptance criteria are not decidable' })
    assert.equal(rejected.status, 'draft')
    assert.equal(rejected.review.status, 'changes_requested')

    await assert.rejects(() => reviewRequirement(store, { id: 'REQ-404', decision: 'approve' }), /not found/)
    await assert.rejects(() => reviewRequirement(store, { id: 'req-078f16', decision: 'whatever' }), /Unknown review action/)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('design review tool: partial updates do not wipe existing drafts, finalizing leaves history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-design-tool-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push({
        id: 't-d1', code: 'DEV-001', title: 'Multi-draft', status: 'design', role: 'architect',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    const first = await saveTaskDesign(store, 't-d1', {
      drafts: [{ id: 'a', name: 'Option A', link: 'https://x/a' }, { id: 'b', name: 'Option B', link: 'https://x/b' }],
    }, 'Product Manager')
    assert.equal(first.drafts.length, 2)
    assert.equal(first.chosenId, '', 'two drafts are not finalized')

    // The review verdict comes from another party: adding a draft and approving it yourself is self-review, which defeats the review
    const approved = await saveTaskDesign(store, 't-d1', { status: 'approved', chosenId: 'b' }, 'Human')
    assert.equal(approved.status, 'approved')
    assert.equal(approved.chosenId, 'b')

    // Passing only chosenId: the multiple drafts must remain (merge, not overwrite)
    const second = await saveTaskDesign(store, 't-d1', { chosenId: 'b' }, 'Product Manager')
    assert.equal(second.drafts.length, 2, 'a partial update must not wipe the drafts')
    assert.equal(second.chosenId, 'b')
    const card = store.snapshot().tasks.find(item => item.id === 't-d1')
    assert.ok(card.history.some(entry => String(entry.note ?? '') === 'Design finalized: Option B'), 'finalizing must leave history')

    // Stale chosenId: with only one draft left, fall back to that draft
    const third = await saveTaskDesign(store, 't-d1', { drafts: [{ id: 'a', name: 'Option A', link: 'https://x/a' }], chosenId: 'ghost' }, 'Product Manager')
    assert.equal(third.chosenId, 'a')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('design review cannot be self-review: reject when the drafts and approved come from the same person', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-design-self-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push({
        id: 't-d2', code: 'DEV-002', title: 'Self-review', status: 'design', role: 'architect',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    await assert.rejects(
      () => saveTaskDesign(store, 't-d2', {
        drafts: [{ id: 'a', name: 'Option A', link: 'https://x/a' }],
        status: 'approved',
      }, 'Architect'),
      /cannot be self-reviewed/,
    )
    const blocked = store.snapshot().tasks.find(item => item.id === 't-d2')
    assert.ok(blocked.design === null || blocked.design === undefined, 'a rejected self-review submission must not be persisted')

    // The same person may add drafts only (no verdict); a different person approving passes
    const drafted = await saveTaskDesign(store, 't-d2', { drafts: [{ id: 'a', name: 'Option A', link: 'https://x/a' }] }, 'Architect')
    assert.equal(drafted.status, 'pending')
    const approved = await saveTaskDesign(store, 't-d2', { status: 'approved' }, 'Human')
    assert.equal(approved.status, 'approved', 'another reviewer setting approved must pass')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a malformed requirement link errors out instead of being silently stored as an empty string (issue #9 item 1)', async () => {
  const { saveRequirement } = await import('../src/host/executor.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-links-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await assert.rejects(() => saveRequirement(store, { title: 'Bad link', links: { prd: 'docs/prd.md' } }), /is invalid/)
    await assert.rejects(() => saveRequirement(store, { title: 'Bad link', links: { proto: 'ftp://x/y' } }), /is invalid/)
    const ok = await saveRequirement(store, { title: 'Good link', links: { prd: 'https://example.com/p', proto: '/prototypes/a' } })
    assert.equal(ok.links.prd, 'https://example.com/p')
    assert.equal(ok.links.proto, '/prototypes/a')
    assert.equal(ok.links.acceptance, '', 'unfilled links stay an empty string')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('two distinct experts in the roster are not self-review: Architect may review the Payment Architect draft', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-design-roster-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.experts = [
        { id: 'arch', name: 'Architect', role: 'architect', enabled: true },
        { id: 'pay-arch', name: 'Payment Architect', role: 'architect', enabled: true },
        { id: 'dev', name: 'Developer', role: 'dev', enabled: true },
      ]
      state.tasks.push({
        id: 't-d3', code: 'DEV-003', title: 'Roster self-review', status: 'design', role: 'architect',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    await saveTaskDesign(store, 't-d3', { drafts: [{ id: 'a', name: 'Option A', link: 'https://x/a', by: 'Payment Architect' }] }, 'Payment Architect')
    await assert.rejects(
      () => saveTaskDesign(store, 't-d3', { status: 'approved', chosenId: 'a' }, 'Payment Architect'),
      /cannot be self-reviewed/,
      'the same person (identical name) still counts as self-review',
    )
    const approved = await saveTaskDesign(store, 't-d3', { status: 'approved', chosenId: 'a' }, 'Architect')
    assert.equal(approved.status, 'approved', 'another expert in the roster must be allowed to review ("Architect" is a substring of "Payment Architect" but is not self-review)')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

