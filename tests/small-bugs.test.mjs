// A batch of small bugs: integration-health retry reads the wrong field, release-admission failure shown in the success colour, a single service cannot configure a check command,
// the settings page showing "Saved" and "Unsaved" at the same time.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('integration health: the alerts retry tests every configured endpoint and reports each failure; an empty list says so', () => {
  const panel = source('web/src/studio/panels/governance.js')
  assert.match(panel, /channel === 'alerts'/, 'alerts has its own retry branch')
  assert.match(panel, /api\('\/alerts\/test', \{ id: endpoint\.id \}\)/, 'every endpoint is tested, not just the first')
  assert.match(panel, /No alert endpoint configured/, 'say it clearly when none is configured')
  assert.ok(!/No Feishu bot configured/.test(panel), 'the Feishu bot wording is gone')
  assert.match(panel, /channel === 'webhook'/, 'the outbound webhook channel keeps its own branch (it must not fall through to the code-isolation text)')
})

test('发布准入：保存失败用错误色，不当成功显示', () => {
  const panel = source('web/src/studio/panels/people.js')
  assert.match(panel, /setRulesNote\(\{ ok: false, text:/, '失败要记 ok:false')
  assert.match(panel, /rulesNote\.ok === true \? OK : ERR/, '颜色按 ok 走')
  assert.match(panel, /'data-release-rules-note': rulesNote\.ok === true \? 'ok' : 'error'/)
})

test('project: a single service can also configure a service-level check command (only dependencies need "other services")', () => {
  const panel = source('web/src/studio/panels/platform.js')
  assert.match(panel, /No dependencies needed with a single service/, '单服务要给出说明而不是整行消失')
  assert.match(panel, /'aria-label': `Check command of service \$\{index \+ 1\}`/, '检查命令输入框必须一直在')
  // 依赖列表仍然只在 others 非空时出现
  assert.match(panel, /others\.length === 0[\s\S]{0,80}No dependencies needed with a single service[\s\S]{0,300}\.\.\.others\.map/, '依赖 chips 仍按 others 渲染')
})

test('settings page: any edit clears "Saved", so there are never two contradictory status lines', () => {
  const client = source('client.src.js')
  assert.match(client, /const markDirty = event => \{[\s\S]{0,400}setStatus\(null\)/, 'markDirty 要先清 status')
})
