/* Command palette: one box that finds a card, a requirement or a release by
   code, title or owner. Pure helpers first (searchItems / filterItems) so they
   can be unit-tested without React; the component is a thin shell over them. */

import { fmtTime } from './format.js'
import { ROLE_LABEL } from './labels.js'

const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + '…' : text)

export function searchItems(state) {
  const items = []
  const statusLabel = new Map((state.statuses ?? []).map((entry) => [entry.id, entry.label]))
  /* 卡上没有「需求标题」字段：要搜到它就得按 requirementId 回查一次。 */
  const requirementTitleById = new Map((state.requirements ?? []).map(entry => [String(entry.id ?? ''), String(entry.title ?? '')]))
  const requirementTitleOf = id => requirementTitleById.get(String(id ?? '')) ?? String(id ?? '')
  for (const task of state.tasks ?? []) {
    items.push({
      key: 'task:' + task.id,
      kind: 'task',
      id: task.id,
      label: `${task.code ?? ''} ${task.title}`.trim(),
      /* 负责人线上是字符串，老夹具/老数据里可能是 {label}：两种都认，别再读 undefined。 */
      hint: [statusLabel.get(task.status) ?? task.status, typeof task.owner === 'string' ? task.owner : (task.owner?.label ?? '')].filter(Boolean).join(' · '),
      /* 卡上没有 requirementTitle 字段（需求标题在 requirements 里）：以前读它永远是 undefined，
         ⌘K 搜需求标题搜不到卡。这里用 requirementId 查一次标题，查不到就退回 id。 */
      search: [task.code, task.title, requirementTitleOf(task.requirementId), task.id].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  for (const requirement of state.requirements ?? []) {
    items.push({
      key: 'requirement:' + requirement.id,
      kind: 'requirement',
      id: requirement.id,
      label: `${requirement.code ?? ''} ${requirement.title}`.trim(),
      hint: ['Requirement', requirement.domain || '', requirement.owner || ''].filter(Boolean).join(' · '),
      search: [requirement.code, requirement.title, requirement.domain].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  for (const release of state.releases ?? []) {
    items.push({
      key: 'release:' + release.id,
      kind: 'release',
      id: release.id,
      label: `${release.name ?? ''} ${release.tagName ?? ''}`.trim(),
      hint: ['Release', release.status ?? '', release.at ? fmtTime(release.at) : ''].filter(Boolean).join(' · '),
      search: [release.name, release.tagName, release.status].filter(Boolean).join(' ').toLowerCase(),
    })
  }

  for (const expert of state.config?.experts ?? []) {
    items.push({
      key: 'expert:' + expert.id,
      kind: 'expert',
      id: expert.id,
      label: expert.name,
      hint: ['Expert', ROLE_LABEL[expert.role] ?? expert.role ?? '', expert.domain ?? ''].filter(Boolean).join(' · '),
      search: [expert.name, expert.id, expert.domain, expert.description, ROLE_LABEL[expert.role]].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  for (const team of state.config?.teams ?? []) {
    items.push({
      key: 'team:' + team.id,
      kind: 'team',
      id: team.id,
      label: team.name,
      hint: ['Team', (team.members ?? []).length + ' members'].join(' · '),
      search: [team.name, team.id, team.description, ...(team.members ?? []).map((member) => member.name ?? member.id)].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  for (const project of state.config?.projects ?? []) {
    items.push({
      key: 'project:' + project.id,
      kind: 'project',
      id: project.id,
      label: project.name,
      hint: ['Project', (project.services ?? []).length + ' services', (project.iterations ?? []).length + ' iterations'].filter(Boolean).join(' · '),
      search: [project.name, project.id, project.description, ...(project.services ?? []).map((service) => service.name ?? service.repoPath)].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  for (const skill of state.skills ?? []) {
    items.push({
      key: 'skill:' + skill.name,
      kind: 'skill',
      id: skill.name,
      label: skill.name,
      hint: ['Skill', skill.enabled === false ? 'Disabled' : 'Enabled', (skill.users ?? 0) + ' experts using it'].join(' · '),
      search: [skill.name, skill.description, ...(skill.tags ?? [])].filter(Boolean).join(' ').toLowerCase(),
    })
  }
  return items
}

/** Things you can *do*, as opposed to records you can jump to. */
const SETTINGS_PANES = [
  { id: 'projects', label: 'Projects & Iterations' },
  { id: 'experts', label: 'Experts' },
  { id: 'teams', label: 'Teams' },
  { id: 'skills', label: 'Skill Library' },
  { id: 'columns', label: 'Column Owners' },
  { id: 'github', label: 'GitHub' },
  { id: 'alerts', label: 'Human Alerts' },
  { id: 'regulated', label: 'Regulated Projects (PHI)' },
  { id: 'v8registry', label: 'Jobs & Agents' },
  { id: 'domains', label: 'Domains' },
  { id: 'health', label: 'Integration Health' },
  { id: 'agents', label: 'Auto-dispatch' },
  { id: 'testing', label: 'Test Execution' },
  { id: 'costs', label: 'Cost & Budget' },
  { id: 'environments', label: 'Deployment Environments' },
  { id: 'board', label: 'Board Appearance' },
  { id: 'ldap', label: 'Single Sign-On' },
  { id: 'access', label: 'Access & Audit' },
  { id: 'storage', label: 'Data & Backup' },
]

/** 面板之外也能用的全局快捷键。两道坑都踩过：
 *  - Ctrl/⌘+Shift+字母被浏览器占了（无痕窗口 / 重开标签页 / 收藏所有标签页），页面拦不住；
 *  - Ctrl/⌘+Alt+字母被 dsh 宿主自己占了（Ctrl+Alt+N = 新会话），按下去会同时开一个会话。
 *  所以落在这档：Ctrl/⌘+Alt+Shift+一个字母，浏览器和宿主都不认。 */
export const SHORTCUTS = [
  { id: 'new-requirement', key: 'n', label: 'Ctrl/⌘+Alt+Shift+N' },
  { id: 'new-task', key: 't', label: 'Ctrl/⌘+Alt+Shift+T' },
  { id: 'card-dispatch', key: 'd', label: 'Ctrl/⌘+Alt+Shift+D' },
]

const shortcutById = new Map(SHORTCUTS.map((entry) => [entry.id, entry.label]))

/** 事件是否发生在输入框里（在输入框里打字不该触发离场动作）。 */
export function isTypingTarget(target) {
  if (target === null || target === undefined) return false
  const tag = String(target.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target.isContentEditable === true
}

/** 面板自己的输入框：在它里面按快捷键要能切动作，所以不算「正在打字」。 */
function inPaletteInput(target) {
  if (target === null || target === undefined) return false
  if (typeof target.getAttribute !== 'function') return false
  return target.getAttribute('data-palette-input') === '1'
}

/** 从键盘事件解析出要执行的面板动作；不是快捷键、或在别的输入框里打字时返回 null。 */
export function paletteShortcut(event) {
  if (event === null || event === undefined) return null
  if (!(event.ctrlKey === true || event.metaKey === true) || event.altKey !== true || event.shiftKey !== true) return null
  if (!inPaletteInput(event.target) && isTypingTarget(event.target)) return null
  // 优先用物理键位（event.code）：macOS 上 Option+字母会变成变音字符，event.key 不可靠
  const physical = /^Key([A-Z])$/.exec(String(event.code ?? ''))
  const key = physical === null ? String(event.key ?? '').toLowerCase() : physical[1].toLowerCase()
  const hit = SHORTCUTS.find((entry) => entry.key === key)
  return hit === undefined ? null : hit.id
}

export const ACTION_ITEMS = [
  { id: 'new-requirement', shortcut: shortcutById.get('new-requirement'), label: 'New requirement', hint: 'Requirement → feature points → split into cards', keys: '新建 需求 new requirement 提需求' },
  { id: 'new-task', shortcut: shortcutById.get('new-task'), label: 'New task', hint: 'Create a card directly on the board', keys: '新建 任务 卡片 new task 建卡' },
  { id: 'import-spec', label: 'Import spec (.md / .zip)', hint: 'Preview and create cards from a structured Markdown spec', keys: '导入 规格 import spec markdown md zip 卡片' },
  { id: 'tab:board', label: 'Open Board', hint: 'Eight swimlane columns · drag to move', keys: '看板 board 泳道' },
  { id: 'tab:requirements', label: 'Open Requirements', hint: 'Requirements · feature points · documents · exit gate', keys: '需求 requirements prd' },
  { id: 'tab:cases', label: 'Open Test Cases', hint: 'Cross-card test case overview · latest results', keys: '用例 case 用例库 测试用例 总览' },
  { id: 'tab:releases', label: 'Open Releases', hint: 'Releases · staged rollout · deployment records', keys: '版本 release 发布 部署' },
  { id: 'tab:analytics', label: 'Open Insights', hint: 'Cycle time · rework · AI adoption', keys: '效能 analytics 度量 报表' },
  { id: 'tab:dashboard', label: 'Open Dashboard', hint: 'Risks and today\'s to-dos', keys: '工作台 dashboard 风险 待办' },
  { id: 'export:tasks', label: 'Export tasks CSV', hint: 'Cards on the board; opens directly in Excel', keys: '导出 csv 任务 export tasks 下载' },
  { id: 'export:requirements', label: 'Export requirements CSV', hint: 'Requirements and exit-gate status', keys: '导出 csv 需求 export requirements 下载' },
  { id: 'theme:light', label: 'Switch theme: Light', hint: 'Light interface', keys: '主题 明亮 light theme 浅色' },
  { id: 'theme:dark', label: 'Switch theme: Dark', hint: 'Dark interface', keys: '主题 深色 dark theme 夜间' },
  { id: 'theme:system', label: 'Switch theme: System', hint: 'Follow the host or operating system light/dark setting', keys: '主题 系统 system theme 自动' },
  { id: 'card-advance-note', label: 'Advance with a note', hint: 'Pick a card → write a note → advance to the next column', keys: '推进 留言 advance note 交接 换列 card' },
  { id: 'card-advance', label: 'Advance a card to the next column', hint: 'Pick a card → advance to the next status', keys: '推进 advance 下一列 换列 移动 move card' },
  { id: 'card-dispatch', shortcut: shortcutById.get('card-dispatch'), label: 'Dispatch a card to an expert', hint: 'Pick a card → pick an expert to start it', keys: '派单 dispatch assign 执行 run 专家 expert card' },
  { id: 'card-comment', label: 'Comment on a card', hint: 'Pick a card → write a comment', keys: '留言 comment 讨论 评论 card' },
  { id: 'clear-recents', label: 'Forget recently used actions', hint: 'Clear the recent-action order stored on this computer', keys: '清除 清空 忘掉 重置 最近 recent clear reset' },
  { id: 'column-advance', label: 'Advance a whole column', hint: 'Pick a column and advance all its cards to the next column', keys: '整列 批量 批量推进 column batch advance' },
  { id: 'refresh', label: 'Refresh data', hint: 'Reload the board and requirements', keys: '刷新 refresh 重载 同步' },
  ...SETTINGS_PANES.map((pane) => ({ id: 'settings:' + pane.id, label: 'Open settings: ' + pane.label, hint: 'Settings → ' + pane.label, keys: '设置 settings 配置 ' + pane.label + ' ' + pane.id })),
]

export function actionItems() {
  return ACTION_ITEMS.map((action) => ({
    key: 'action:' + action.id,
    kind: 'action',
    id: action.id,
    label: action.label,
    hint: action.hint,
    shortcut: action.shortcut,
    search: (action.label + ' ' + action.hint + ' ' + action.keys + ' ' + (action.shortcut ?? '')).toLowerCase(),
  }))
}

/** 最近用过的动作置顶，其余保持原顺序；recents 里不存在的 id 直接忽略。 */
export function sortByRecent(items, recents) {
  if (!Array.isArray(recents) || recents.length === 0) return items.slice()
  const rank = new Map()
  recents.forEach((id, index) => { if (!rank.has(id)) rank.set(id, index) })
  const front = []
  const rest = []
  for (const item of items) {
    const hit = item.kind === 'action' ? rank.get(item.id) : undefined
    if (hit === undefined) rest.push(item)
    else front.push({ item, hit })
  }
  front.sort((a, b) => a.hit - b.hit)
  return [...front.map((entry) => entry.item), ...rest]
}

export const RECENT_ACTIONS_KEY = 'dsh-studio:recent-actions'
export const RECENT_LIMIT = 6

/** 把刚用过的动作记到最前面（保持去重与上限）。 */
/** 清空本机记录的最近动作；localStorage 不可用时静默跳过。 */
export function forgetRecents() {
  try {
    globalThis.localStorage?.removeItem(RECENT_ACTIONS_KEY)
  } catch {
    // 隐身模式或存储被禁用时忽略
  }
}

export function rememberAction(recents, id, limit = RECENT_LIMIT) {
  const next = [id, ...(Array.isArray(recents) ? recents : []).filter((entry) => entry !== id)]
  return next.slice(0, limit)
}

export function paletteItems(state) {
  return [...actionItems(), ...searchItems(state)]
}

export function filterItems(items, query, limit = 20) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items.slice(0, limit)
  const scored = []
  items.forEach((item, order) => {
    let score = 0
    let hit = true
    for (const word of words) {
      const at = item.search.indexOf(word)
      if (at < 0) { hit = false; break }
      score += at === 0 ? 3 : at < 8 ? 2 : 1
    }
    if (hit) scored.push({ item, score, order })
  })
  // 同分时保持来源顺序：操作项在 paletteItems() 里排在前面，所以「新建需求」永远比「新建任务」靠前
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.slice(0, limit).map((entry) => entry.item)
}

const KIND_LABEL = { task: 'Card', requirement: 'Requirement', release: 'Release', expert: 'Expert', team: 'Team', project: 'Project', skill: 'Skill', action: 'Action' }

const CARD_FLOWS = {
  'card-advance': { step: 'card', title: 'Advance to next column' },
  'card-advance-note': { step: 'card', title: 'Advance with a note' },
  'card-dispatch': { step: 'card', title: 'Dispatch to expert' },
  'card-comment': { step: 'card', title: 'Comment on card' },
  'column-advance': { step: 'column', title: 'Advance column' },
}

/** 卡片在状态序列里的下一列；已经是最后一列时返回 null。 */
/** 某一列的计划：这一列有哪些卡、下一列是什么；已经是最后一列时 next 为 null。 */
export function columnPlan(state, columnId) {
  const statuses = state.statuses ?? []
  const index = statuses.findIndex((entry) => entry.id === columnId)
  if (index < 0) return null
  /* 阻塞卡不参与批量推进：换列会自动清掉 blocked 标记，批量推等于静默解除阻塞。
     要推进阻塞卡，得先在卡片里处理掉阻塞原因。 */
  const blocked = (state.tasks ?? []).filter((task) => task.status === columnId && (task.blocked ?? null) !== null)
  const ids = (state.tasks ?? [])
    .filter((task) => task.status === columnId && (task.blocked ?? null) === null)
    .map((task) => task.id)
  return {
    column: statuses[index],
    next: index + 1 >= statuses.length ? null : statuses[index + 1],
    total: ids.length,
    ids,
    /** 被跳过的阻塞卡数量：确认框里要写明，否则用户以为全推过去了 */
    skippedBlocked: blocked.length,
  }
}

/** 命令面板里「先选动作、再选卡」的动作真正落地；返回的 effect 由调用方执行（刷新 / 打开抽屉）。 */
export async function runPaletteAction(item, ctx) {
  const { api, state, confirm, prompt, notify } = ctx
  const statuses = state?.statuses ?? []
  const statusLabel = (id) => statuses.find((entry) => entry.id === id)?.label ?? id
  const card = (state?.tasks ?? []).find((entry) => entry.id === item.cardId)
  const cardName = card === undefined ? item.cardId : ((card.code ?? '') + ' ' + card.title).trim()
  /* 推进也带乐观锁（与看板拖拽、抽屉同一口径）：卡在这期间被 AI/同事改过就 409，
     宁可报「已被改过」再刷新，也不要把对方的改动静默覆盖掉。 */
  const guard = Number.isInteger(Number(card?.version)) ? { ifVersion: Number(card.version) } : {}
  try {
    if (item.action === 'card-advance') {
      const next = nextStatusOf(state, item.cardId)
      if (next === null) { notify('This card is already in the last column', 'error'); return {} }
      await api('/task/update', { id: item.cardId, status: next, ...guard })
      notify('Moved "' + cardName + '" to "' + statusLabel(next) + '"')
      return { refresh: true, open: item.cardId }
    }
    if (item.action === 'card-advance-note') {
      const next = nextStatusOf(state, item.cardId)
      if (next === null) { notify('This card is already in the last column', 'error'); return {} }
      const note = await prompt('Advance "' + cardName + '" to "' + statusLabel(next) + '" with a note', { title: 'Advance with a note', placeholder: 'e.g. Review passed, moving to testing' })
      if (note === null || String(note).trim() === '') return {}
      await api('/task/comment', { id: item.cardId, body: String(note).trim() })
      await api('/task/update', { id: item.cardId, status: next, ...guard })
      notify('Advanced to "' + statusLabel(next) + '" with a note')
      return { refresh: true, open: item.cardId }
    }
    if (item.action === 'card-dispatch') {
      const expert = (state?.config?.experts ?? []).find((entry) => entry.id === item.expertId)
      await api('/agents/run', { id: item.cardId, expert: item.expertId })
      notify('Dispatched to ' + (expert === undefined ? item.expertId : expert.name))
      return { refresh: true }
    }
    if (item.action === 'card-comment') {
      const body = await prompt('Leave a comment on "' + cardName + '"', { title: 'Card comment', placeholder: 'e.g. Load test passed, ready for review' })
      if (body === null || String(body).trim() === '') return {}
      await api('/task/comment', { id: item.cardId, body: String(body).trim() })
      notify('Comment posted to "' + cardName + '"')
      return { refresh: true }
    }
    if (item.action === 'column-advance') {
      const result = await advanceColumn({ api, state, columnId: item.columnId, confirm })
      if (result.error !== undefined) { notify(result.error, 'error'); return {} }
      if (result.canceled === true) return {}
      if (result.failed.length === 0) notify('Moved ' + result.moved + ' card(s) to "' + result.nextLabel + '"')
      else notify('Advanced ' + result.moved + ', ' + result.failed.length + ' not moved: ' + result.failed[0], 'error')
      return { refresh: true }
    }
  } catch (cause) {
    notify(cause instanceof Error ? cause.message : String(cause), 'error')
  }
  return {}
}

/** 把某一列的卡批量推进到下一列；确认、请求与失败收集都在这里，调用方只管提示。 */
export async function advanceColumn({ api, state, columnId, confirm }) {
  const plan = columnPlan(state, columnId)
  if (plan === null) return { error: 'Column not found' }
  if (plan.next === null) return { error: '"' + plan.column.label + '" is already the last column' }
  if (plan.total === 0) {
    return { error: plan.skippedBlocked > 0
      ? '"' + plan.column.label + '" only has ' + plan.skippedBlocked + ' blocked card(s); blocked cards are excluded from bulk advance'
      : '"' + plan.column.label + '" has no cards' }
  }
  /* 有阻塞卡被跳过时必须在确认框里说清 —— 否则用户以为整列都推过去了 */
  const skipNote = plan.skippedBlocked > 0 ? ' (' + plan.skippedBlocked + ' blocked card(s) will be skipped)' : ''
  const ok = await confirm('Advance all ' + plan.total + ' card(s) in "' + plan.column.label + '" to "' + plan.next.label + '"?' + skipNote, { title: 'Advance column', okText: 'Advance ' + plan.total })
  if (ok !== true) return { canceled: true }
  let moved = 0
  const failed = []
  for (const id of plan.ids) {
    try {
      const task = (state.tasks ?? []).find((entry) => entry.id === id)
      /* 整列推进也逐张带 ifVersion：某张卡在批量期间被改过的，跳过并报出来，
         不会因为「一次性推 N 张」把别人的改动盖掉。 */
      const guard = Number.isInteger(Number(task?.version)) ? { ifVersion: Number(task.version) } : {}
      await api('/task/update', { id, status: plan.next.id, ...guard })
      moved += 1
    } catch (cause) {
      const task = (state.tasks ?? []).find((entry) => entry.id === id)
      failed.push(((task?.code ?? '') + ' ' + (task?.title ?? id)).trim() + ': ' + (cause instanceof Error ? cause.message : String(cause)))
    }
  }
  return { moved, failed, nextLabel: plan.next.label }
}

export function nextStatusOf(state, taskId) {
  const statuses = state.statuses ?? []
  const task = (state.tasks ?? []).find((entry) => entry.id === taskId)
  if (task === undefined) return null
  const index = statuses.findIndex((entry) => entry.id === task.status)
  if (index < 0 || index + 1 >= statuses.length) return null
  return statuses[index + 1].id
}

export function createPalette({ h, React, TextField }) {
  return function Palette({ state, onPick, onClose, initialAction, initialSeq }) {
    const [query, setQuery] = React.useState('')
    const [active, setActive] = React.useState(0)
    const [flow, setFlow] = React.useState(null)
    const [recents, setRecents] = React.useState(() => {
      try {
        const stored = window.localStorage.getItem(RECENT_ACTIONS_KEY)
        const parsed = stored === null ? [] : JSON.parse(stored)
        return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
      } catch (error) {
        return []
      }
    })
    const remember = (item) => {
      if (item === null || item === undefined || item.kind !== 'action') return
      const next = rememberAction(recents, item.id)
      setRecents(next)
      try { window.localStorage.setItem(RECENT_ACTIONS_KEY, JSON.stringify(next)) } catch (error) { /* ignore write failures in private mode */ }
    }
    const inputRef = React.useRef(null)
    const all = React.useMemo(() => paletteItems(state), [state])
    const cards = React.useMemo(() => searchItems(state).filter((item) => item.kind === 'task'), [state])
    const experts = React.useMemo(() => searchItems(state).filter((item) => item.kind === 'expert'), [state])
    const columns = React.useMemo(() => (state.statuses ?? []).map((column) => ({
      key: 'column:' + column.id,
      kind: 'column',
      id: column.id,
      label: column.label,
      hint: (state.tasks ?? []).filter((task) => task.status === column.id).length + ' cards',
      search: String(column.label ?? '').toLowerCase(),
    })), [state.statuses, state.tasks])

    const list = React.useMemo(() => {
      if (flow === null) return sortByRecent(filterItems(all, query), query === '' ? recents : [])
      if (flow.step === 'expert') return filterItems(experts, query)
      if (flow.step === 'column') return filterItems(columns, query)
      return filterItems(cards, query)
    }, [flow, all, cards, columns, experts, query, recents])

    React.useEffect(() => { inputRef.current?.focus() }, [])

    // 用快捷键打开时直接进到对应动作（跳到选卡那一步，或立刻执行）。
    // 依赖 initialSeq：面板已经开着时再按另一个快捷键也要切过去，不能只认第一次。
    React.useEffect(() => {
      if (initialAction === undefined || initialAction === null) return
      const item = all.find((entry) => entry.id === initialAction)
      if (item === undefined) return
      if (item.kind === 'action' && CARD_FLOWS[item.id] !== undefined) { start(item.id); return }
      onPick(item)
      onClose()
    }, [initialSeq])
    React.useEffect(() => { setActive(0) }, [query])

    const start = (action) => {
      setFlow({ action, step: CARD_FLOWS[action].step })
      setQuery('')
      setActive(0)
    }

    const pick = (item) => {
      if (item === undefined) return
      if (flow === null) {
        // 「忘掉最近用过」自己不进最近记录，否则刚清完又冒出来
        if (item.id === 'clear-recents') { forgetRecents(); onClose(); return }
        remember(item)
        if (item.kind === 'action' && CARD_FLOWS[item.id] !== undefined) { start(item.id); return }
        onPick(item)
        onClose()
        return
      }
      if (flow.step === 'column') {
        onPick({ kind: 'run', action: flow.action, columnId: item.id })
        onClose()
        return
      }
      if (flow.step === 'card') {
        if (flow.action === 'card-dispatch') {
          setFlow({ action: flow.action, cardId: item.id, step: 'expert' })
          setQuery('')
          setActive(0)
          return
        }
        onPick({ kind: 'run', action: flow.action, cardId: item.id })
        onClose()
        return
      }
      onPick({ kind: 'run', action: flow.action, cardId: flow.cardId, expertId: item.id })
      onClose()
    }

    const back = () => {
      if (flow === null) { onClose(); return }
      setFlow(flow.step === 'expert' ? { action: flow.action, step: 'card' } : null)
      setQuery('')
      setActive(0)
    }

    /* 高亮项始终滚进可视区（列表最多 12 项可见，连按 ↓ 会让高亮跑到屏幕外） */
    const keepVisible = (index) => {
      const items = document.querySelectorAll('[data-palette] [data-palette-list] > *')
      const node = items[index]
      if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' })
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); back(); return }
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => { const next = Math.min(list.length - 1, index + 1); keepVisible(next); return next }); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => { const next = Math.max(0, index - 1); keepVisible(next); return next }); return }
      if (event.key === 'Enter') { event.preventDefault(); pick(list[active]) }
    }

    const placeholder = flow === null
      ? 'Search cards / requirements / releases / experts / skills, or type "new", "export", "advance" (↑↓ to select, Enter to run, Esc to close)'
      : flow.step === 'expert'
        ? 'Pick an expert (type to filter, Esc to go back)'
        : flow.step === 'column'
          ? 'Pick a column (type to filter, Esc to go back)'
          : 'Pick a card (type to filter, Esc to go back)'

    const banner = flow === null
      ? null
      : h('div', { className: 'flex-none border-b border-separator-border bg-background-secondary-default px-3 py-2 text-caption-1-medium text-text-secondary', 'data-palette-flow': flow.step },
        CARD_FLOWS[flow.action].title + (flow.step === 'expert' ? ' → pick an expert' : flow.step === 'column' ? ' → pick a column' : ' → pick a card'))

    /* 遮罩的定位（fixed / 顶部让开桌面标题栏 / 层级 / 不吃窗口拖拽）用内联样式写死：
       这是 issue #4 的修复点，遮罩的底色/层级由这里内联给定，不依赖 overlay 白名单那条规则。
       外观（底色、居中、留白）走 token 工具类。 */
    return h('div', {
      className: 'flex items-start justify-center bg-black/40 pt-[12vh] dark:bg-black/60',
      'data-palette-veil': '',
      style: {
        position: 'fixed',
        inset: 0,
        top: 'max(env(titlebar-area-height, 0px), var(--ds-titlebar-floor, 0px))',
        zIndex: 120,
        WebkitAppRegion: 'no-drag',
      },
      onClick: onClose,
    },
      h('div', {
        className: 'w-[min(560px,92vw)] overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-2xl',
        role: 'dialog',
        'aria-label': 'Global search',
        'data-palette': '1',
        /* 键盘处理挂在根上：焦点 Tab 到列表项之后，输入框上的 onKeyDown 就不会再触发，
           那时 Esc 关不掉面板（占位符里承诺的 Esc 只在焦点还在输入框时成立）。 */
        onKeyDown,
        onClick: (event) => event.stopPropagation(),
      },
        banner,
        /* 全站最后一个原生表单控件。官方 Input（TextField + InputBase），
           inputRef 透传到底层 <input>，打开面板时自动聚焦、方向键/Esc 照常走 onKeyDown。 */
        h('div', { className: 'p-3 pb-2' },
          h(TextField, {
            inputRef,
            autoFocus: true,
            'aria-label': 'Global search',
            placeholder,
            value: query,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown,
            'data-palette-input': '1',
          }),
        ),
        h('div', { className: 'max-h-[min(58vh,440px)] overflow-y-auto p-1', 'data-palette-list': '' },
          list.length === 0
            ? h('div', { className: 'px-3 py-3 text-caption-1-regular text-text-tertiary' },
              flow === null ? 'No matching results' : flow.step === 'expert' ? 'No matching experts' : 'No matching cards')
            : list.map((item, index) => h('div', {
              key: item.key,
              className: 'flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 hover:bg-background-secondary-default data-[active="1"]:bg-background-secondary-default',
              'data-active': index === active ? '1' : '0',
              'data-palette-item': item.kind,
              onMouseEnter: () => setActive(index),
              onClick: () => pick(item),
            },
              h('span', { className: 'w-[52px] shrink-0 truncate text-caption-1-medium text-text-tertiary', 'data-kind': item.kind }, KIND_LABEL[item.kind] ?? item.kind),
              h('span', { className: 'min-w-0 flex-1 truncate text-body-2-medium text-text-primary' }, clip(item.label, 80)),
              item.hint === '' ? null : h('span', { className: 'max-w-[42%] truncate text-caption-1-regular text-text-tertiary' }, clip((item.kind === 'action' && query === '' && recents.includes(item.id) ? 'Recently used · ' : '') + item.hint, 40)),
              item.shortcut === undefined || item.shortcut === null
                ? null
                : h('span', { className: 'shrink-0 rounded border border-separator-border px-1 text-caption-2-regular tabular-nums text-text-tertiary', title: 'Global shortcut' }, item.shortcut),
            )),
        ),
      ),
    )
  }
}
