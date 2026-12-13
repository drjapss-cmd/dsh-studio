// Second batch of small gaps: attribution, keyboard access, command palette fields, concurrency input, WeKnora key revocation, clickable KPIs, due-date validation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { buildDocsConfig } from '../src/host/docs-config.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('code review / project check / merge gate / merge are all attributed to the current signed-in user (no longer hard-coded "人")', () => {
  const drawer = source('web/src/studio/drawer.js')
  for (const route of ['/task/coding', '/task/quality', '/task/merge-gate', '/task/merge']) {
    const line = drawer.split(/\r?\n/).find(text => text.includes(`api('${route}'`) && text.includes('by:')) ?? ''
    assert.ok(line.includes('currentUser()'), `${route} 的署名要取 currentUser()，实际：${line.trim()}`)
  }
  assert.ok(!/by: '人'/.test(drawer), '抽屉里不该再有写死的 by: 人')
})

test('board cards are keyboard accessible (role/tabIndex/Enter·Space)', () => {
  const card = source('web/src/studio/card.js')
  assert.match(card, /role: 'button'/)
  assert.match(card, /tabIndex: 0/)
  assert.match(card, /event\.key !== 'Enter' && event\.key !== ' '/)
  assert.match(card, /'aria-label': `Open card /)
})

test('command palette no longer reads non-existent fields: owner is a string, requirement title is looked up by requirementId', () => {
  const palette = source('web/src/studio/palette.js')
  assert.match(palette, /typeof task\.owner === 'string' \? task\.owner : \(task\.owner\?\.label \?\? ''\)/, '负责人两种形状都要认')
  assert.ok(!/task\.requirementTitle/.test(palette), '卡上没有 requirementTitle 字段')
  assert.match(palette, /requirementTitleOf\(task\.requirementId\)/)
})

test('batch case-run concurrency has a UI (1–8, written back to config.testing.concurrency)', () => {
  const people = source('web/src/studio/panels/people.js')
  assert.match(people, /aria-label': 'Concurrency for batch test runs'/)
  assert.match(people, /concurrency: value/)
  assert.match(people, /Math\.min\(8, Math\.max\(1,/)
})

test('WeKnora API Key can be revoked: leaving it empty keeps it, only clearApiKey=true clears it', () => {
  const base = {
    provider: 'both',
    perProject: {},
    weknora: { baseUrl: 'http://kb.example.com/api/v1', apiKey: 'real-key', tenantId: '1', knowledgeBaseId: 'kb-1' },
  }
  const kept = buildDocsConfig(base, { weknora: { baseUrl: 'http://kb.example.com/api/v1' } })
  assert.equal(kept.weknora.apiKey, 'real-key', '留空 = 不修改')

  assert.throws(() => buildDocsConfig(base, { weknora: { clearApiKey: true } }), /not fully configured/, '仍启用 WeKnora 时撤销要被拦住')

  const cleared = buildDocsConfig(base, { provider: 'feishu', weknora: { clearApiKey: true } })
  assert.equal(cleared.weknora.apiKey, '', '切回飞书后可以撤销')

  assert.throws(() => buildDocsConfig(base, { weknora: { clearApiKey: 'yes' } }), /not-boolean/)

  const panel = source('web/src/studio/panels/integrations.js')
  assert.match(panel, /'data-clear-weknora-key': ''/)
  assert.match(panel, /clearApiKey: true/)
})

test('dashboard KPI cards are clickable (keyboard too) → go to the board', () => {
  const page = source('web/src/studio/pages/insights.js')
  assert.match(page, /'data-kpi-link': label/)
  assert.match(page, /onClick: \(\) => onOpenBoard\(\)/)
  assert.match(page, /event\.key !== 'Enter' && event\.key !== ' '/)
})

test('a wrong expected-completion date no longer silently becomes 0: red text on the spot', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /'data-due-invalid': ''/)
  assert.match(drawer, /Date not recognized; use YYYY-MM-DD/)
  assert.match(drawer, /'aria-invalid': plan\.due\.trim\(\) !== ''/)
})
