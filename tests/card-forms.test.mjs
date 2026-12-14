// New task dialog + New Requirement form use the shared card-fields components.
// (a) pure helpers of card-fields.js  (b) source-level wiring  (c) server-render of NewTaskDialog with a fake client().
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

import {
  dependencyCandidates, domainOptions, parentCandidates, parseList, relationPayload,
} from '../web/src/studio/card-fields.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const itemTypes = [
  { id: 'epic', label: 'Epic', parents: [] },
  { id: 'feature', label: 'Feature', parents: ['epic'] },
  { id: 'story', label: 'Story', parents: ['feature'] },
  { id: 'task', label: 'Task', parents: 'any' },
  { id: 'bug', label: 'Bug', parents: 'any' },
  { id: 'spike', label: 'Spike', parents: 'any' },
  { id: 'requirement', label: 'Requirement', parents: 'any' },
  { id: 'dev', label: 'Development', parents: 'any', legacy: true },
]
const tasks = [
  { id: 'e1', code: 'EPIC-1', title: 'Epic', type: 'epic', status: 'dev', parent: '', dependsOn: [] },
  { id: 'f1', code: 'FEAT-1', title: 'Feature', type: 'feature', status: 'dev', parent: 'e1', dependsOn: [] },
  { id: 's1', code: 'STORY-1', title: 'Story', type: 'story', status: 'dev', parent: 'f1', dependsOn: [] },
  { id: 't1', code: 'TASK-1', title: 'Task one', type: 'task', status: 'dev', parent: 's1', dependsOn: [] },
  { id: 't2', code: 'TASK-2', title: 'Task two', type: 'task', status: 'dev', parent: '', dependsOn: ['t1'] },
  { id: 't3', code: 'TASK-3', title: 'Done task', type: 'task', status: 'done', parent: '', dependsOn: [] },
]
const ids = list => list.map(task => task.id)

/* ── (a) pure helpers ── */

test('parentCandidates: excludes self and descendants, and types the child may not sit under', () => {
  assert.deepEqual(ids(parentCandidates(tasks, itemTypes, { type: 'feature' })), ['e1'], 'a feature only sits under an epic')
  assert.deepEqual(ids(parentCandidates(tasks, itemTypes, { type: 'story' })), ['f1'])
  assert.deepEqual(ids(parentCandidates(tasks, itemTypes, { type: 'epic' })), [], 'an epic is top level')
  const forTask = ids(parentCandidates(tasks, itemTypes, { type: 'task', selfId: 'f1' }))
  assert.ok(!forTask.includes('f1'), 'not itself')
  assert.ok(!forTask.includes('s1') && !forTask.includes('t1'), 'not its own descendants (cycle)')
  assert.ok(forTask.includes('e1') && forTask.includes('t2'))
  assert.equal(forTask.at(-1), 't3', 'done cards sort last')
})

test('dependencyCandidates: excludes self, ancestors, and cards that already depend on it', () => {
  const forT1 = ids(dependencyCandidates(tasks, { selfId: 't1' }))
  assert.ok(!forT1.includes('t1'), 'not itself')
  assert.ok(!forT1.includes('s1') && !forT1.includes('f1') && !forT1.includes('e1'), 'not its ancestors')
  assert.ok(!forT1.includes('t2'), 't2 already depends on t1: offering it would create a cycle')
  assert.ok(forT1.includes('t3'))
  const forNew = ids(dependencyCandidates(tasks, { parentId: 'f1' }))
  assert.ok(!forNew.includes('f1') && !forNew.includes('e1'), 'on create the picked parent and its ancestors are excluded')
  assert.ok(forNew.includes('s1') && forNew.includes('t1'))
})

test('domainOptions: active domains only, but an archived or unknown current value stays selectable', () => {
  const domains = [{ name: 'Payments', status: 'active' }, { name: 'Legacy', status: 'archived' }, { name: 'Billing' }]
  assert.deepEqual(domainOptions(domains).map(option => option.value), ['Payments', 'Billing'])
  const kept = domainOptions(domains, 'legacy')
  assert.equal(kept.length, 3)
  assert.match(kept.at(-1).label, /archived/)
  assert.match(domainOptions(domains, 'Mystery').at(-1).label, /not in Settings/)
  assert.equal(domainOptions(domains, 'payments').length, 2, 'case-insensitive match of an active value adds nothing')
  assert.deepEqual(domainOptions(undefined), [])
})

test('parseList + relationPayload: shape, empty-link filtering, write set parsing', () => {
  assert.deepEqual(parseList('src/a/**, docs/*.md\n\nsrc/a/**\n  x  '), ['src/a/**', 'docs/*.md', 'x'])
  assert.deepEqual(parseList(''), [])
  const payload = relationPayload({
    parent: 'e1', dependsOn: ['t1'],
    links: [{ kind: 'relates_to', target: 't2' }, { kind: '', target: 't3' }, { kind: 'duplicates', target: '' }],
    lane: 'Fast Lane', job: 'JOB-X', contextRef: 'docs/SPEC.md#§3', writeSet: 'src/**\ndocs/*.md',
  })
  assert.deepEqual(payload, {
    parent: 'e1', dependsOn: ['t1'], links: [{ kind: 'relates_to', target: 't2' }],
    execution_lane: 'Fast Lane', current_job_id: 'JOB-X', context_index_ref: 'docs/SPEC.md#§3', write_set: ['src/**', 'docs/*.md'],
  })
  assert.deepEqual(relationPayload({}), {}, 'fields that are not on the form are not sent')
})

/* ── (b) source-level wiring ── */

test('source: the New task dialog uses the shared card fields and has no free-text business domain', () => {
  const src = read('web/src/studio/dialogs/new-task.js')
  for (const name of ['DomainSelect', 'ParentSelect', 'TypeSelect', 'AdvancedSection', 'relationPayload']) assert.match(src, new RegExp(`\\b${name}\\b`), `${name} is used`)
  assert.match(src, /\.\.\.relationPayload\(/, 'relation fields are merged into the create body')
  assert.ok(!src.includes('Business domain'), 'the free-text Business domain input is gone')
  assert.match(src, /data-dialog': 'new-task'/)
  assert.match(src, /'data-action': 'submit'/)
  assert.match(src, /'data-action': 'cancel'/)
})

test('source: the New Requirement form uses DomainSelect and neutral wording', () => {
  const src = read('web/src/studio/pages/requirements.js')
  assert.match(src, /h\(DomainSelect,/)
  assert.ok(!src.includes('Business domain'), 'no free-text business domain input')
  assert.ok(src.includes('Spec / PRD URL'))
  assert.ok(!/Feishu|Lark|cloud doc/i.test(src), 'no vendor wording in the requirements page')
})

/* ── (c) server render of NewTaskDialog ── */

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

/* new-task.js imports BoardUI (.tsx, browser-only): copy it to a temp file with absolute imports and a Button stub. */
async function loadDialog() {
  const root = new URL('../web/src/studio/', import.meta.url)
  let src = read('web/src/studio/dialogs/new-task.js')
  const stub = 'data:text/javascript,export const Button = ({ children, variant, size, ...rest }) => globalThis.__testH("button", rest, children)'
  src = src.replace(/from '\.\.\/\.\.\/boardui\/index'/, `from '${stub}'`)
  src = src.replace(/from '\.\.\/([\w-]+\.js)'/g, (_, file) => `from '${new URL(file, root).href}'`)
  const dir = mkdtempSync(join(tmpdir(), 'card-forms-'))
  const file = join(dir, 'new-task.mjs')
  writeFileSync(file, src)
  try { return await import(pathToFileURL(file).href) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('NewTaskDialog markup: active domains only; Advanced is a closed <details> holding every control-plane field', async () => {
  const { provideClient } = await import('../web/src/studio/context.js')
  const { resetOpenMemory } = await import('../web/src/studio/disclosure.js')
  resetOpenMemory()
  globalThis.__testH = React.createElement
  const h = React.createElement
  const field = tag => ({ children, ...props }) => {
    const { onChange, ...rest } = props
    return h(tag, { ...rest, onChange: () => {}, ...(tag === 'input' || tag === 'textarea' ? { readOnly: true } : {}) }, ...(tag === 'input' ? [] : [children]))
  }
  provideClient({
    h, React, api: async () => ({}),
    SelectField: field('select'), TextField: field('input'), TextAreaField: field('textarea'),
    DateField: field('input'), MdField: field('textarea'),
  })
  const { NewTaskDialog } = await loadDialog()
  const state = {
    itemTypes, linkKinds: [{ id: 'relates_to', label: 'Relates to', inverse: 'Related from' }],
    tasks: [{ ...tasks[0], requirementId: 'r1' }, ...tasks.slice(1)],
    requirements: [{ id: 'r1', code: 'REQ-1', title: 'First' }],
    config: {
      projects: [], v8: { jobs: [{ id: 'JOB-CODE-API', name: 'Code API', enabled: true }] },
      domains: [{ name: 'Payments', status: 'active' }, { name: 'Legacy', status: 'archived' }, { name: 'Billing', status: 'active' }],
    },
  }
  const html = renderToStaticMarkup(h(NewTaskDialog, { state, onClose() {}, onCreated: async () => {} }))

  assert.ok(!html.includes('Business domain'))
  const domainSelect = html.match(/<select[^>]*data-field="domain"[^>]*>[\s\S]*?<\/select>/)?.[0]
  assert.ok(domainSelect, 'a Domain <select> is rendered')
  assert.match(domainSelect, /<option[^>]*value="Payments"/)
  assert.match(domainSelect, /<option[^>]*value="Billing"/)
  assert.ok(!domainSelect.includes('Legacy'), 'archived domains are not offered')

  const typeSelect = html.match(/<select[^>]*data-field="type"[^>]*>[\s\S]*?<\/select>/)?.[0]
  assert.ok(typeSelect)
  for (const id of ['epic', 'feature', 'story', 'task', 'bug', 'spike', 'requirement']) assert.match(typeSelect, new RegExp(`value="${id}"`))
  assert.ok(!typeSelect.includes('value="dev"'), 'legacy types are not offered')
  assert.match(typeSelect, /<option[^>]*value="task"[^>]*selected|<option[^>]*selected[^>]*value="task"/, 'task is the default type')

  assert.match(html, /data-field="parent"/)
  assert.match(html, /data-dialog="new-task"/)
  assert.match(html, /data-action="submit"/)

  const details = [...html.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)].map(match => match[0])
  assert.equal(details.length, 1, 'exactly one disclosure')
  const advanced = details[0]
  assert.match(advanced, /^<details\b(?![^>]*\sopen)/, 'collapsed by default (no open attribute)')
  assert.match(advanced, /Advanced \/ Control Plane/)
  const outside = html.replace(advanced, '')
  for (const marker of ['data-field="lane"', 'data-field="job"', 'data-field="context-ref"', 'data-field="write-set"', 'data-field="depends-on-add"', 'data-action="add-link"']) {
    assert.ok(advanced.includes(marker), `${marker} lives inside the Advanced section`)
    assert.ok(!outside.includes(marker), `${marker} is not outside the Advanced section`)
  }
  assert.match(advanced, /JOB-CODE-API/)
  assert.match(advanced, /Fast Lane/)
  resetOpenMemory()
})
