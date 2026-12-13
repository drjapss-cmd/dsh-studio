// A batch of small bugs: integration-health retry reads the wrong field, release-admission failure shown in the success colour, a single service cannot configure a check command,
// the settings page showing "Saved" and "Unsaved" at the same time.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('integration health: Feishu retry reads the results array (it used to read the singular result and always showed "No Feishu bot configured")', () => {
  const panel = source('web/src/studio/panels/governance.js')
  assert.match(panel, /const rows = Array\.isArray\(out\.results\) \? out\.results : \[\]/, '要读 results')
  assert.ok(!/out\.result\?\.error \?\? 'No Feishu bot configured'/.test(panel), 'must no longer fall back to "No Feishu bot configured" on the singular result')
  assert.match(panel, /No Feishu bot configured/, '一台都没配时要说清')
  assert.match(panel, /channel === 'webhook'/, 'webhook 要有自己的分支，不能落到「代码隔离」文案')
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
