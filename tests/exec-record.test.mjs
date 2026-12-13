// Run record P0 batch (expert review): conclusion first, semantic colours, no duplicated actions.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const drawer = () => readFileSync(new URL('../web/src/studio/drawer.js', import.meta.url), 'utf8')

test('review badge is coloured semantically (approved green / changes requested red / pending yellow), no longer always gray', () => {
  const s = drawer()
  assert.match(s, /const REVIEW_CHIP_VARIANT = \{ approved: 'lime', changes_requested: 'rose', pending: 'yellow' \}/)
  assert.match(s, /variant: REVIEW_CHIP_VARIANT\[coding\.review\.status\]/, '徽标要用这张映射')
})

test('conclusion row: who · when · four merge-gate states (not synced / not applicable / N items remaining / passed)', () => {
  const s = drawer()
  assert.match(s, /'data-review-conclusion'/, '要有结论行钩子')
  assert.match(s, /'data-gate-state':/, '门禁状态要能被子断言读到')
  // 回归：以前 mergeGate===null 时 blockers 兜成空数组，直接写「已通过」（8/8 张卡默认触发）
  assert.match(s, /Merge gate: not synced/, '没同步过不能写「已通过」')
  assert.match(s, /gate\.applicable === false/, '不适用要单独一态')
  assert.match(s, /\$\{blockers\.length\} item\(s\) remaining/, '缺项要写明数量')
  assert.match(s, /gate\.state === 'success'/, '只有 success 才算已通过')
})

test('unit-test badge carries the failure count; no unit tests is not shown as green', () => {
  const s = drawer()
  assert.match(s, /`Unit tests \$\{passed\}\/\$\{total\}\$\{failed > 0 \? ` · \$\{failed\} failed` : ''\}`/)
  assert.match(s, /variant: failed > 0 \? 'rose' : 'lime'/)
  assert.match(s, /'No unit tests'/, '0 条单测要单独一档，不能显示成通过')
})

test('"Verify code facts" is not hidden without a worktree (disabled + reason given)', () => {
  const s = drawer()
  assert.match(s, /worktree === null\r?\n\s+\? tipOf\('This card has no worktree/, '缺 worktree 要给按钮和原因，而不是整个消失')
  assert.ok(!/worktree === null \? null : tipOf\(/.test(s), '旧写法（直接不渲染按钮）要消失')
})

test('drop the misleading "Mark as merged" (it only writes mergedAt and does not merge)', () => {
  const s = drawer()
  assert.ok(!/mergeCoding/.test(s), '不再保留 mergeCoding（真合并走合并门禁的「合并 MR」）')
  assert.ok(!/'Mark as merged'/.test(s), '按钮名也不能留在渲染里')
})

test('the primary review action is unique: approve = primary, request changes = secondary', () => {
  const s = drawer()
  assert.match(s, /variant: 'primary', size: 'sm', disabled: busy, onClick: \(\) => void reviewCoding\('approved'\)/, '评审通过要是主行动')
  assert.match(s, /variant: 'secondary', size: 'sm', disabled: busy, onClick: \(\) => void reviewCoding\('changes_requested'\)/)
})

test('file list: one stats line (with added/deleted totals) + Top 3 + expand the rest', () => {
  const s = drawer()
  const block = s.slice(s.indexOf("'data-coding-files': ''"), s.indexOf("'data-coding-files': ''") + 2000)
  assert.match(block, /file\(s\)/, '要有「N 个文件」')
  assert.match(block, /tabular-nums text-state-success-text/, '+ 行数要带色且等宽对齐')
  assert.match(block, /tabular-nums text-text-error-primary/, '− 行数同理')
  assert.match(s, /const top = byWeight\.slice\(0, 3\)/, '默认只列 Top3')
  assert.match(block, /data-coding-files-rest/, '其余要能展开')
})

test('context and review comment are collapsed by default (a 600-char note no longer spreads in full)', () => {
  const s = drawer()
  assert.match(s, /'data-coding-context': ''/, '上下文要折叠')
  assert.match(s, /'data-review-note-full': ''/, '评审意见要折叠')
  assert.match(s, /text-caption-1-medium text-text-secondary' \},\s*`Review comment/, 'label（谁·何时）与正文要分开')
})

test('P2: commit list collapsed + inline code has a container + empty-state copy not duplicated', () => {
  const s = drawer()
  assert.match(s, /'data-coding-commits': ''/, '本块提交要折叠')
  assert.match(s, /'data-gitlab-commits': ''/, 'GitLab 提交要折叠')
  assert.match(s, /const CODE_CHIP = 'shrink-0 rounded bg-background-secondary-default px-1 font-mono/, '行内 code 要容器 + 等宽 + 字阶')
  assert.match(s, /h\('code', \{ className: CODE_CHIP \}/, '提交号要用它')
  assert.ok(!/hint: 'Code changes need a record: who, which model, what changed'/.test(s), '空态 hint 不该与小节说明逐字重复')
})

test('primary actions sit next to the conclusion: approve/request changes always visible, the comment input collapsed by default', () => {
  const s = drawer()
  assert.match(s, /'data-review-actions': ''/, '要有主行动行')
  assert.match(s, /'data-review-note-toggle': ''/, '要有「写意见」开关')
  /* 类串已抽成常量（C*），这里只断言语义：意见输入由 noteOpen 控制、后面才渲染 TextField。 */
  assert.match(s, /noteOpen \? |noteOpen\n/, '意见输入默认不渲染')
  assert.match(s, /const \[noteOpen, setNoteOpen\] = React\.useState\(false\)/)
})

test('"Verify from GitLab" is disabled when no MR is linked (no longer errors only after clicking)', () => {
  const s = drawer()
  assert.match(s, /disabled: busy \|\| !\(Number\(task\.gitlabMR\?\.iid\) > 0\)/, '前置条件要进 disabled')
  assert.match(s, /This card is not linked to an MR yet/, 'disabled 时要说清原因')
})

test('feed and skill-mining sections render conditionally on content/state', () => {
  const s = drawer()
  assert.match(s, /renderFeedSection = \(\) => \(feedCount === 0 \? null : \(/, '没有播报不渲染')
  assert.match(s, /renderSkillSection = \(\) => \(task\.status !== 'accept' && task\.status !== 'done' \? null : \(/, '技能沉淀只对验收/完成列')
})

test('conclusion row differs by whether an MR exists (without an MR, do not tell people to click a button that must fail)', () => {
  const s = drawer()
  assert.match(s, /Merge gate: no MR linked yet/, '没 MR 要单独一句')
  assert.match(s, /Merge gate: not synced \(sync it once under "Merge gate" below\)/, '有 MR 才说去同步')
  assert.match(s, /disabled: busy \|\| mergeRun\.busy \|\| !\(Number\(task\.gitlabMR\?\.iid \?\? 0\) > 0\)/, '同步按钮要前置 disabled')
})
