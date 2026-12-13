// Settings → Domains panel + card drawer relations: source-level wiring checks and pure-helper tests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  blockedByText, childCardsOf, completeLinks, domainPayload, domainExpertLabel, linksReadyToSave, linksSignature, openBlockerCards, relationsSummary, splitDomains, usageText, validateDomainDraft,
} from '../web/src/studio/relations-summary.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const card = (id, extra = {}) => ({ id, code: id.toUpperCase(), title: `Card ${id}`, status: 'dev', parent: '', dependsOn: [], links: [], ...extra })

test('wiring: the Domains pane is registered in palette, client settings and the legacy bundle imports', () => {
  assert.match(read('web/src/studio/palette.js'), /\{ id: 'domains', label: 'Domains' \}/)
  const client = read('client.src.js')
  assert.match(client, /\{ id: 'domains', label: 'Domains'/)
  assert.match(client, /if \(id === 'domains'\) return h\(DomainsPanel, \{ state, config, onChanged \}\)/)
  assert.match(client, /domains: \['Domains',/)
  assert.match(read('web/scripts/make-legacy.mjs'), /import \{ DomainsPanel \} from '\.\/studio\/panels\/domains\.js'/)
})

test('wiring: the panel lists, adds, edits, archives and restores through the server routes', () => {
  const panel = read('web/src/studio/panels/domains.js')
  assert.match(panel, /api\('\/domains'\)/, 'usage counts')
  assert.match(panel, /api\('\/domains\/save', \{ domain: domainPayload\(draft\) \}\)/)
  assert.match(panel, /api\('\/domains\/archive', \{ id: domain\.id, archived: archiving \}\)/)
  assert.match(panel, /Add domain/)
  assert.match(panel, /Disclosure, \{ id: 'domains-archived', defaultOpen: false/, 'archived rows live in a collapsed disclosure')
  assert.match(panel, /Archiving never deletes/)
  assert.match(panel, /config\.v8\?\.jobs/, 'default job comes from the jobs registry')
  assert.match(panel, /h\('option', \{ value: '' \}, 'None'\)/, 'default job can be None')
  assert.match(panel, /config\.experts/, 'default experts come from the experts roster')
  assert.match(panel, /setError\(errorText\(cause\)\)/, 'server errors are shown, not swallowed')
  assert.ok(!/from '\.\.\/\.\.\/legacy/.test(panel))
})

test('wiring: the drawer edits type / domain / parent / dependencies / links through the shared fields', () => {
  const drawer = read('web/src/studio/drawer.js')
  assert.ok(!/Business domain \(e\.g\./.test(drawer), 'the free-text business domain prompt is gone')
  assert.ok(!/Change business domain/.test(drawer))
  assert.match(drawer, /from '\.\/card-fields\.js'/)
  for (const name of ['DomainSelect', 'TypeSelect', 'ParentSelect', 'DependsOnField', 'LinksField', 'openBlockers', 'incomingLinks']) assert.match(drawer, new RegExp(`\\b${name}\\b`), name)
  assert.match(drawer, /h\(Disclosure, \{ id: 'drawer-relations'/)
  assert.match(drawer, /push\(\{ type \}\)/)
  assert.match(drawer, /push\(\{ domain \}\)/)
  assert.match(drawer, /push\(\{ parent: value \}\)/)
  assert.match(drawer, /push\(\{ dependsOn \}\)/)
  assert.match(drawer, /push\(\{ links: completeLinks\(rows\) \}\)/)
  assert.match(drawer, /blockedByText\(open\)/)
  assert.match(drawer, /data-linked-from/)
  assert.match(drawer, /typeEditable/, 'legacy types are not editable')
  // existing hooks untouched
  for (const hook of ['data-drawer-meta', 'data-child-cards', 'delivery-status', 'renderHumanGate']) assert.ok(drawer.includes(hook), hook)
})

test('relationsSummary: parent, blockers (with open count), links and children', () => {
  const tasks = [card('a', { code: 'CARD-12', title: 'Parent' }), card('b', { status: 'done' }), card('c'), card('child', { parent: 'me' })]
  const me = card('me', { parent: 'a', dependsOn: ['b', 'c'], links: [{ kind: 'relates_to', target: 'a' }, { kind: 'relates_to', target: 'b' }, { kind: 'relates_to', target: 'c' }] })
  const summary = relationsSummary(me, [...tasks, me])
  assert.equal(summary.text, 'Relations · parent CARD-12 · 2 blockers (1 open) · 3 links · 1 child')
  assert.equal(summary.defaultOpen, true)
  assert.deepEqual([summary.blockers, summary.openCount, summary.links, summary.children], [2, 1, 3, 1])
})

test('relationsSummary: an empty card is collapsed; singular wording; unknown parent falls back to its id', () => {
  const none = relationsSummary(card('x'), [card('x')])
  assert.equal(none.text, 'Relations · none')
  assert.equal(none.defaultOpen, false)
  const one = relationsSummary(card('y', { dependsOn: ['gone'], links: [{ kind: 'relates_to', target: 'x' }], parent: 'missing' }), [])
  assert.equal(one.text, 'Relations · parent missing · 1 blocker (1 open) · 1 link', 'an unknown blocker counts as open')
  assert.equal(one.defaultOpen, true)
  assert.equal(relationsSummary(card('z', { dependsOn: ['b'] }), [card('b', { status: 'done' })]).text, 'Relations · 1 blocker (0 open)')
  assert.equal(relationsSummary(null, null).text, 'Relations · none', 'never throws on missing data')
})

test('blockers and children helpers', () => {
  const tasks = [card('b', { status: 'done' }), card('c', { code: 'CARD-3' }), card('kid', { parent: 'me' })]
  const me = card('me', { dependsOn: ['b', 'c', 'ghost'] })
  assert.deepEqual(openBlockerCards(tasks, me).map(entry => entry.id), ['c', 'ghost'])
  assert.deepEqual(childCardsOf(tasks, me).map(entry => entry.id), ['kid'])
  assert.equal(blockedByText(openBlockerCards(tasks, me)), 'Blocked by 2 cards that are not Done: CARD-3, ghost')
  assert.equal(blockedByText([tasks[1]]), 'Blocked by 1 card that is not Done: CARD-3')
  assert.equal(blockedByText([]), '')
})

test('link rows: half-filled rows stay local, complete ones are sent', () => {
  const rows = [{ kind: 'relates_to', target: 'a' }, { kind: 'relates_to', target: '' }]
  assert.equal(linksReadyToSave(rows), false)
  assert.deepEqual(completeLinks(rows), [{ kind: 'relates_to', target: 'a' }])
  assert.equal(linksReadyToSave([rows[0]]), true)
  assert.equal(linksReadyToSave([]), true, 'removing the last link is a valid save')
  assert.equal(linksSignature([rows[0]]), linksSignature([{ kind: 'relates_to', target: 'a', extra: 1 }]))
  assert.notEqual(linksSignature([rows[0]]), linksSignature([]))
})

test('domain helpers: split, usage text, expert label, validation and payload', () => {
  const domains = [
    { id: 'd1', name: 'Payments', status: 'active', cards: 1, requirements: 0 },
    { id: 'd2', name: 'Risk', status: 'archived' },
    { id: 'd3', name: 'Growth', status: 'active' },
  ]
  const { active, archived } = splitDomains(domains)
  assert.deepEqual(active.map(entry => entry.id), ['d1', 'd3'])
  assert.deepEqual(archived.map(entry => entry.id), ['d2'])
  assert.equal(usageText({ cards: 1, requirements: 0 }), '1 card / 0 requirements')
  assert.equal(usageText({ cards: 12, requirements: 3 }), '12 cards / 3 requirements')
  assert.equal(usageText({}), '0 cards / 0 requirements')
  assert.equal(domainExpertLabel({ id: 'e1', name: 'Ada', role: 'dev' }, { dev: 'Developer' }), 'Ada (Developer)')
  assert.equal(domainExpertLabel({ id: 'e2', name: '', role: '' }), 'e2')
  assert.equal(validateDomainDraft({ name: '  ' }, domains), 'A domain needs a name')
  assert.match(validateDomainDraft({ id: '', name: 'payments' }, domains), /already exists/)
  assert.match(validateDomainDraft({ id: '', name: 'RISK' }, domains), /archived: restore it instead/)
  assert.equal(validateDomainDraft({ id: 'd1', name: 'Payments' }, domains), '', 'a domain does not clash with itself')
  assert.deepEqual(domainPayload({ id: 'd1', name: ' Payments ', description: ' x ', defaultJob: '', defaultExperts: ['a', 'a', ''] }), { name: 'Payments', description: 'x', defaultJob: '', defaultExperts: ['a'], id: 'd1' })
  assert.equal('id' in domainPayload({ name: 'New' }), false)
})

test('relations-summary.js stays importable in plain Node (no BoardUI / client context)', () => {
  const source = read('web/src/studio/relations-summary.js')
  assert.ok(!/^import /m.test(source))
})
