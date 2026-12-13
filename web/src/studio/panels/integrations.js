/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'flex min-w-0 flex-col gap-1' // ×6
/* Settings panels lifted out of client.src.js; shared handles come from the studio context.
 *
 * 面板内部已经全部换成 BoardUI（Tailwind v4 token + 4px 档位），不再用手写类：
 *   - 分区 = 卡片：rounded-xl + border-separator-border + bg-background-primary-default + p-4
 *   - 小节标题 text-title-2-semibold、说明 text-caption-1-regular text-text-tertiary
 *   - 行 = 分隔线（1px + 末行去掉），动作用 BoardUI Button，状态用 Chip
 *   - 空态用 boardui/empty-state（BoardUI 没有空态组件，这是它的 token 拼的等价物）
 *   - 表单控件仍走 TextField / SelectField / ChipField / CheckField / SwitchToggle 适配器
 *   - 列表分区不再走共享的 Editor（那是旧的 panel 那套），这里按同一套 token 内联
 *
 * 最外层容器是纯 Tailwind（设置页外壳已迁 BoardUI），不再借旧的 panel 类过渡。原注释：
 * 分区卡片自带描边与底色，容器不再叠加表面。
 */

import { client } from '../context.js'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { diffDocsReadback, overridesFromDocs } from '../docs-readback.js'

/* 设置页容器：纯 Tailwind（设置页外壳已迁 BoardUI）。 */
const PANE = 'flex min-w-0 flex-col gap-3'

const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
/* 区块标题以前和页面标题同为 20px：两级一样大，读者分不出层级。现在与其它页的 PANEL_HEAD 同一档。 */
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const DESC = 'text-caption-1-regular text-text-tertiary'
const FIELD = C1
const LABEL = 'text-caption-1-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const OK = 'text-caption-1-regular text-state-success-text'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const LISTROW = 'flex min-w-0 items-start justify-between gap-3 border-b border-separator-border py-3 last:border-b-0 last:pb-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'
const LISTROW_TITLE = 'flex flex-wrap items-center gap-2 text-body-2-medium text-text-primary'
const LISTROW_ACTIONS = 'flex shrink-0 flex-wrap items-center gap-2'

/* 列表分区：标题 + 说明 + 新增按钮，下面是行；没有行就是空态。
   以前这里调共享 Editor（panel 壳 / 头 / 体三层），迁移后由面板自己拼。 */
function listSection({ h, title, hint, addLabel, onAdd, rows, empty, hook }) {
  return h('div', { className: SECTION, 'data-section': hook },
    h('div', { className: SECTION_HEAD },
      h('div', { className: C1 },
        h('div', { className: SECTION_TITLE }, title),
        hint === undefined || hint === null ? null : h('div', { className: DESC }, hint),
      ),
      h(Button, { variant: 'secondary', size: 'sm', onClick: onAdd }, addLabel ?? 'Add'),
    ),
    rows.length === 0
      ? h(EmptyState, { title: empty ?? 'Nothing here yet.' })
      : h('div', { className: 'flex min-w-0 flex-col' }, rows),
  )
}

/* 一行表单：标签 + 控件 + 可选说明。 */
function fieldOf(h, label, control, hint) {
  return h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    control,
    hint === undefined || hint === null ? null : h('div', { className: HINT }, hint),
  )
}

export function ReposPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, tipOf, TextField, ChipField, SwitchToggle, SideDrawer, React } = client()
  const projects = config.gitlab?.projects ?? []
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null); setNote(null)
    try { await api('/repos/save', { project: draft }); setDraft(null); setNote('Saved'); toast('Saved'); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  /* 密钥只能写不能清是个真问题：令牌泄漏时界面撤不掉，只能删项目或改库。
     /repos/save 现在认 clearToken（空 token 仍然是「保留旧的」）。 */
  const clearToken = async () => {
    if (draft === null) return
    if (!(await confirmDialog('Clear the saved token of this repository? Sync will stop until you enter a new one.', { title: 'Clear token', danger: true, okText: 'Clear' }))) return
    setBusy(true); setError(null); setNote(null)
    try {
      await api('/repos/save', { project: { ...draft, token: '', clearToken: true } })
      setDraft({ ...draft, token: '', tokenSet: false })
      setNote('Cleared: enter a new one and save to restore')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async project => {
    if (!(await confirmDialog(`Delete GitLab project "${project.name}"? Already synced cards are kept.`, { title: 'Delete GitLab project', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/repos/delete', { id: project.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const test = async project => {
    setBusy(true); setError(null); setNote(null)
    try { const out = await api('/repos/test', { id: project.id }); setNote(`Connected: ${project.project} (${out.sample} sample issues)`) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const sync = async project => {
    setBusy(true); setError(null); setNote(null)
    try {
      const out = await api('/gitlab/sync', { project: project.id })
      const row = (out.summary?.projects ?? [])[0]
      setNote(row === undefined ? 'No projects to sync' : `${row.name}: fetched ${row.fetched}, created ${row.created}${row.error ? ', error ' + row.error : ''}`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })

  const rows = projects.map(project => h('div', { className: LISTROW, key: project.id, 'data-repo-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('span', { className: 'min-w-0 truncate' }, project.name || project.project),
        project.syncEnabled ? h(ChipField, { variant: 'gray' }, 'Auto-sync') : null,
        project.tokenSet ? null : h(ChipField, { variant: 'rose' }, 'Token missing'),
      ),
      h('div', { className: HINT }, `${project.url || config.gitlab.url || '(no URL set)'} / ${project.project}${project.lastSyncAt ? ' · last ' + new Date(project.lastSyncAt).toLocaleString() : ''}`),
      project.lastSyncError ? h('div', { className: ERR }, project.lastSyncError) : null,
    ),
    h('div', { className: LISTROW_ACTIONS },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void sync(project) }, 'Sync'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void test(project) }, 'Test'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...project, token: '' }) }, 'Edit'),
      tipOf('Delete this project (cards are kept)', h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(project), 'data-danger': '1' }, 'Delete')),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'integrations-repos' },
    listSection({
      h, hook: 'repos',
      title: 'Code repositories (GitLab, multiple allowed)',
      hint: 'Each project has its own URL, project path and token; sync de-duplicates per project, so two repositories that both have #12 do not collide.',
      rows, addLabel: 'Add project',
      onAdd: () => setDraft({ id: '', name: '', url: config.gitlab?.url ?? '', project: '', token: '', syncEnabled: false, syncLabel: '' }),
      empty: 'No projects yet; click "Add project".',
    }),
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit repository: ${draft.name || draft.project}` : 'Add repository',
      hint: 'A repository maps to one GitLab project; the token is written to disk only and never shown again; leave empty to keep unchanged.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
        fieldOf(h, 'Display name',
          h(TextField, { value: draft.name, placeholder: 'Order Service', onChange: e => set('name', e.target.value) })),
        fieldOf(h, 'GitLab URL',
          h(TextField, { value: draft.url, placeholder: 'https://gitlab.example.com', onChange: e => set('url', e.target.value) })),
        fieldOf(h, 'Project path (including namespace)',
          h(TextField, { value: draft.project, placeholder: 'backend/order-service', onChange: e => set('project', e.target.value) })),
        fieldOf(h, draft.tokenSet ? 'Access Token (set; leave empty to keep unchanged)' : 'Access Token',
          h(TextField, {
            type: 'password', value: draft.token,
            placeholder: draft.tokenSet ? '••••••••' : 'glpat-…',
            onChange: e => set('token', e.target.value),
          }),
          'Requires api scope; written to disk only and never shown again.'),
        draft.tokenSet === true
          ? h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-clear-token': '' },
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void clearToken() }, 'Clear saved Token'),
            h('span', { className: HINT }, 'Use this to revoke a leaked token: after clearing, sync of this repository stops until you enter a new one.'))
          : null,
        fieldOf(h, 'Only sync issues with this label',
          h(TextField, { value: draft.syncLabel, placeholder: 'Empty = sync all open issues', onChange: e => set('syncLabel', e.target.value) })),
        h(SwitchToggle, {
          checked: draft.syncEnabled === true,
          label: 'Every minute, automatically pull new issues of this project into cards',
          onChange: e => set('syncEnabled', e.target.checked),
        }),
    ),
  )
}

const BOT_EVENTS = [
  { key: 'change', label: 'Card status changes' },
  { key: 'sla', label: 'Bug SLA overdue' },
  { key: 'bug', label: 'Auto-created bugs' },
  { key: 'release', label: 'Release published' },
]

const botEventNames = bot => {
  const events = bot.events !== null && typeof bot.events === 'object' ? bot.events : null
  if (events === null) return bot.notifyOnChange === false ? [] : ['change', 'sla', 'bug', 'release']
  return BOT_EVENTS.filter(item => events[item.key] !== false).map(item => item.label)
}

export function BotsPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, TextField, CheckField, SwitchToggle, SideDrawer, React } = client()
  const bots = config.feishu?.bots ?? []
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [driveFolder, setDriveFolder] = React.useState(config.feishu?.driveFolder ?? '')
  const [autoSync, setAutoSync] = React.useState(config.feishu?.autoSyncArtifacts !== false)
  const [driveBusy, setDriveBusy] = React.useState(false)
  const [driveNote, setDriveNote] = React.useState(null)
  /* 多维表格镜像：卡片 → 飞书表格，一条记录一张卡。以前后端有 /feishu/mirror，
     但设置页填不了 baseToken / tableId、也没有触发按钮，等于这条能力不存在。 */
  const [baseToken, setBaseToken] = React.useState(config.feishu?.baseToken ?? '')
  const [tableId, setTableId] = React.useState(config.feishu?.tableId ?? '')
  const [mirrorBusy, setMirrorBusy] = React.useState(false)
  const [mirrorNote, setMirrorNote] = React.useState(null)
  const saveBitable = async () => {
    setMirrorBusy(true); setMirrorNote(null)
    try {
      await api('/config', { feishu: { baseToken: baseToken.trim(), tableId: tableId.trim() } })
      setMirrorNote('Saved')
      await onChanged()
    } catch (cause) { setMirrorNote(cause instanceof Error ? cause.message : String(cause)) } finally { setMirrorBusy(false) }
  }
  const runMirror = async dryRun => {
    setMirrorBusy(true); setMirrorNote(null)
    try {
      const out = await api('/feishu/mirror', { dryRun: dryRun === true })
      // 返回形状：dryRun → {cards, batches}；真写 → {cards, created, batches}
      const total = Number(out.cards ?? 0)
      const written = Number(out.created ?? 0)
      setMirrorNote(out.ok === true
        ? (dryRun === true
          ? `Dry run complete: ${total} cards in ${(out.batches ?? []).length || 1} batches (nothing was actually written)`
          : `Wrote ${written}/${total}`)
        : `Write failed: ${String(out.error ?? 'first check the Bitable baseToken / tableId and the lark-cli authorization')}`)
      if (dryRun !== true) await onChanged()
    } catch (cause) { setMirrorNote(cause instanceof Error ? cause.message : String(cause)) } finally { setMirrorBusy(false) }
  }
  const saveDrive = async () => {
    setDriveBusy(true); setDriveNote(null)
    try {
      await api('/config', { feishu: { driveFolder: driveFolder.trim(), autoSyncArtifacts: autoSync } })
      setDriveNote('Saved')
      await onChanged()
    } catch (cause) { setDriveNote(cause instanceof Error ? cause.message : String(cause)) } finally { setDriveBusy(false) }
  }
  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null); setNote(null)
    try { await api('/bots/save', { bot: draft }); setDraft(null); setNote('Saved'); toast('Saved'); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async bot => {
    if (!(await confirmDialog(`Delete Feishu bot "${bot.name}"?`, { title: 'Delete bot', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/bots/delete', { id: bot.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const test = async bot => {
    setBusy(true); setError(null); setNote(null)
    try {
      const out = await api('/feishu/test', { id: bot.id })
      const row = (out.results ?? [])[0]
      setNote(row !== undefined && row.ok === true ? `Test message sent to "${bot.name}"` : `Failed to send to "${bot.name}": ${row?.error ?? 'check the Webhook'}`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })
  const eventOn = key => {
    const events = draft.events !== null && typeof draft.events === 'object' ? draft.events : null
    if (events === null) return key === 'change' ? draft.notifyOnChange !== false : true
    return events[key] !== false
  }
  const setEvent = (key, value) => {
    const events = draft.events !== null && typeof draft.events === 'object' ? draft.events : {}
    const next = { ...events, [key]: value }
    setDraft({ ...draft, events: next, notifyOnChange: next.change !== false })
  }

  const rows = bots.map(bot => h('div', { className: LISTROW, key: bot.id, 'data-bot-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('span', { className: 'min-w-0 truncate' }, bot.name),
        bot.enabled === false ? h('span', { className: HINT }, 'Disabled') : null,
        bot.webhookSet ? null : h('span', { className: ERR }, 'Webhook missing'),
      ),
      h('div', { className: HINT }, `Webhook ${bot.webhookHint || '(not set)'}${bot.chatId ? ' · group ' + bot.chatId : ''} · receives: ${botEventNames(bot).join(' / ') || 'nothing'}`),
    ),
    h('div', { className: LISTROW_ACTIONS },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void test(bot) }, 'Test'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...bot, webhook: '' }) }, 'Edit'),
      h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(bot), 'data-danger': '1' }, 'Delete'),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'integrations-bots' },
    listSection({
      h, hook: 'bots',
      title: 'Feishu bots (multiple allowed)',
      hint: 'Create one bot per group chat and check below which events it receives; the dev group only checks bug-related events, the product group only checks releases.',
      rows, addLabel: 'Add bot',
      onAdd: () => setDraft({ id: '', name: '', webhook: '', chatId: '', notifyOnChange: true, events: { change: true, sla: true, bug: true, release: true }, enabled: true }),
      empty: 'No bots yet.',
    }),
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    h('div', { className: SECTION, 'data-section': 'drive-archive' },
      h('div', { className: SECTION_TITLE }, 'Drive archive (deliverable documents)'),
      fieldOf(h, 'Drive root folder token or link',
        h(TextField, {
          value: driveFolder, placeholder: 'IuJPfTCtWlDrzwdCFmLc71aynbg or a folder link',
          onChange: e => setDriveFolder(e.target.value),
        }),
        `Each requirement gets a folder named "number + title" under it, and deliverables are written as .md documents in that folder. Feishu authorization: ${config.feishu?.larkReady ? 'lark-cli ready' : 'lark-cli not ready or not authorized'}`),
      h(SwitchToggle, {
        checked: autoSync,
        label: 'Auto-archive when an Expert registers a deliverable (when off, it is stored only in the platform)',
        onChange: e => setAutoSync(e.target.checked),
      }),
      /* 这个开关以前只写进配置、全仓库没人读（关掉也照样归档）。现在 studio_task_artifact /
         studio_requirement_folder 的 sync 默认值就是它，单次参数仍可覆盖。 */
      h('div', { className: HINT, 'data-auto-sync-hint': '' }, autoSync
        ? 'On: after an Expert registers with studio_task_artifact, an .md is written to the requirement folder immediately (pass sync:false for a single call to skip).'
        : 'Off: registration is kept only in the platform and no longer written to Drive automatically (pass sync:true for a single call to force archiving that one).'),
      h('div', { className: ROW },
        h('Button', { variant: 'primary', size: 'sm', disabled: driveBusy, onClick: () => void saveDrive() }, driveBusy ? 'Saving…' : 'Save'),
        driveNote !== null ? h('div', { className: HINT, role: 'status' }, driveNote) : null,
      ),
    ),
    h('div', { className: SECTION, 'data-section': 'bitable' },
      h('div', { className: SECTION_TITLE }, 'Bitable mirror (cards → Feishu table)'),
      fieldOf(h, 'Bitable baseToken / link',
        h(TextField, {
          value: baseToken, placeholder: 'bascn… or a Bitable link',
          onChange: e => setBaseToken(e.target.value),
        }),
        'One record = one card; written serially in batches of 200.'),
      fieldOf(h, 'Table tableId',
        h(TextField, { value: tableId, placeholder: 'tbl…', onChange: e => setTableId(e.target.value) }),
        'The table needs these columns: Number / Title / Status / Owner / Priority / Requirement / Updated.'),
      h('div', { className: ROW },
        h('Button', { variant: 'primary', size: 'sm', disabled: mirrorBusy, onClick: () => void saveBitable() }, mirrorBusy ? 'Saving…' : 'Save'),
        h('Button', { variant: 'secondary', size: 'sm', disabled: mirrorBusy, onClick: () => void runMirror(true) }, 'Dry run'),
        h('Button', { variant: 'secondary', size: 'sm', disabled: mirrorBusy || baseToken.trim() === '' || tableId.trim() === '', onClick: () => void runMirror(false) }, 'Mirror to table'),
        mirrorNote !== null ? h('div', { className: HINT, role: 'status', 'data-bitable-note': '' }, mirrorNote) : null,
      ),
    ),
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit bot: ${draft.name || draft.id}` : 'Add bot',
      hint: 'The Webhook is written to disk only and never shown again; leave empty to keep unchanged; one bot per group chat is enough.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
        fieldOf(h, 'Name',
          h(TextField, { value: draft.name, placeholder: 'Dev team notifications', onChange: e => set('name', e.target.value) })),
        fieldOf(h, draft.webhookSet ? 'Webhook (set; leave empty to keep unchanged)' : 'Webhook',
          h(TextField, {
            type: 'password', value: draft.webhook,
            placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
            onChange: e => set('webhook', e.target.value),
          }),
          'Get it in a Feishu group via "Add bot → Custom bot"; no self-built app needed.'),
        draft.webhookSet === true
          ? h(Button, {
            variant: 'secondary', size: 'sm', disabled: busy, 'data-clear-webhook': '',
            onClick: async () => {
              if (!(await confirmDialog('Clear the saved Webhook of this bot? The group will no longer receive notifications.', { title: 'Clear Webhook', danger: true, okText: 'Clear' }))) return
              setBusy(true)
              try { await api('/bots/save', { bot: { ...draft, webhook: '', clearWebhook: true } }); setDraft({ ...draft, webhook: '', webhookSet: false }); setNote('Webhook cleared'); await onChanged() }
              catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
            },
          }, 'Clear saved Webhook')
          : null,
        fieldOf(h, 'Group chat_id note (optional)',
          h(TextField, { value: draft.chatId, placeholder: 'oc_…', onChange: e => set('chatId', e.target.value) })),
        fieldOf(h, 'Events to receive',
          h('div', { className: 'flex min-w-0 flex-col gap-2' },
            BOT_EVENTS.map(item => h(CheckField, {
              key: item.key,
              checked: eventOn(item.key),
              onChange: e => setEvent(item.key, e.target.checked),
            }, item.label)),
          ),
          'Checking none keeps this group silent (only test messages remain).'),
        h(SwitchToggle, {
          checked: draft.enabled !== false,
          label: 'Enabled',
          onChange: e => set('enabled', e.target.checked),
        }),
    ),
  )
}

export function SkillsPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, TextField, ChipField, CheckField, SwitchToggle, MdField, SideDrawer , React } = client()
  const [data, setData] = React.useState(null)
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const fileRef = React.useRef(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [overwrite, setOverwrite] = React.useState(false)

  const load = React.useCallback(async () => {
    try {
      const payload = await api('/skills')
      setData({ root: payload.root, skills: payload.skills ?? [], onDisk: payload.onDisk ?? [] })
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }, [])
  React.useEffect(() => { void load() }, [load])

  const skills = data?.skills ?? []
  const onDisk = data?.onDisk ?? []
  const users = name => (config.experts ?? []).filter(expert => (expert.skills ?? []).includes(name))

  const set = (key, value) => setDraft({ ...draft, [key]: value })
  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null); setNote(null)
    try {
      const payload = await api('/skills/save', {
        skill: {
          name: draft.name, description: draft.description, whenToUse: draft.whenToUse,
          tags: draft.tags, content: draft.content, enabled: draft.enabled !== false,
          // 项目范围：空 = 全局技能；填了项目 id 就只在那些项目的派单里注入。
          projects: String(draft.projects ?? '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean),
        },
      })
      setDraft(null)
      setNote(payload.warning ?? (payload.file ? `Wrote ${payload.file}` : 'Saved'))
      await load(); await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async skill => {
    if (!(await confirmDialog(`Delete Skill "${skill.name}"? The SKILL.md on disk is deleted too.`, { title: 'Delete Skill', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null); setNote(null)
    try { await api('/skills/delete', { name: skill.name }); await load(); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const resync = async () => {
    setBusy(true); setError(null); setNote(null)
    try {
      const payload = await api('/skills/sync', {})
      setNote(`Rewrote ${(payload.written ?? []).length} Skills`)
      await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const upload = async file => {
    if (file === undefined || file === null) return
    setUploading(true); setError(null); setNote(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      const step = 0x8000
      for (let index = 0; index < bytes.length; index += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(index, index + step))
      }
      const payload = await api('/skills/upload', {
        fileName: file.name, dataBase64: window.btoa(binary), overwrite,
      })
      const action = payload.overwritten === true ? 'Overwrote' : 'Uploaded'
      setNote(`${action} Skill "${payload.skill.name}"${payload.file ? `, written to ${payload.file}` : ''}`)
      setDraft(null)
      await load(); await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setUploading(false) }
  }

  const rows = skills.map(skill => h('div', { className: LISTROW, key: skill.name, 'data-skill-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('code', { className: 'font-mono text-caption-1-regular' }, skill.name),
        (skill.tags ?? []).map(tag => h(ChipField, { variant: 'gray', key: tag }, tag)),
        skill.enabled === false ? h('span', { className: HINT }, 'Draft / disabled') : null,
        (skill.projects ?? []).length > 0 ? h('span', { className: HINT }, `Projects only: ${skill.projects.join(', ')}`) : null,
        onDisk.includes(skill.name) ? null : h('span', { className: ERR }, 'Not on disk'),
      ),
      h('div', { className: HINT }, skill.description),
      skill.whenToUse ? h('div', { className: HINT }, `When to use: ${skill.whenToUse}`) : null,
      h('div', { className: HINT }, (() => {
        const usage = skill.usage
        if (usage === null || usage === undefined || usage.cards === 0) return 'Not used yet (Experts with it have not picked up a card)'
        return `Used on ${usage.cards} cards (${usage.done} done)${usage.rework > 0 ? `, ${usage.rework} of them sent back (${usage.reworkRate}%)` : ', no rework'}`
      })()),
      users(skill.name).length > 0
        ? h('div', { className: HINT }, `Experts using it: ${users(skill.name).map(expert => `${expert.name}`).join(', ')}`)
        : h('div', { className: DESC }, 'No Expert has this Skill yet'),
    ),
    h('div', { className: LISTROW_ACTIONS },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => { setNote(null); setDraft({ ...skill, editing: true, tags: (skill.tags ?? []).join(', '), projects: (skill.projects ?? []).join(', ') }) } }, 'Edit'),
      h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(skill), 'data-danger': '1' }, 'Delete'),
    ),
  ))

  const stray = onDisk.filter(name => !skills.some(skill => skill.name === name))

  return h('div', { className: PANE, 'data-panel': 'integrations-skills' },
    listSection({
      h, hook: 'skills',
      title: 'Skill library',
      hint: data === null ? 'Loading…' : `Stored in ${data.root}/<name>/SKILL.md; all Experts can load them with the skill tool; Experts can also add Skills here with studio_skill_save. Uploading a SKILL.md or a .zip Skill package containing SKILL.md is supported.`,
      rows, addLabel: 'New Skill',
      onAdd: () => { setNote(null); setDraft({ name: '', description: '', whenToUse: '', tags: '', projects: '', content: '# When to use\n\n# Steps\n\n1. \n', enabled: true, editing: false }) },
      empty: 'No Skills yet. Write down what you worked out once as the first one so you do not have to figure it out again.',
    }),
    stray.length > 0
      ? h('div', { className: HINT }, `There are ${stray.length} more Skill directories on disk not managed here: ${stray.join(', ')}`)
      : null,
    h('div', { className: ROW },
      // 以前把 <input type=file> 藏进长得像按钮的 <label> 里：看起来能点，但
      // **键盘根本到不了**（label 不可聚焦，Tab 跳过它），屏幕阅读器也只报一个标签。
      // 改成正常按钮 + 隐藏的文件输入框：按钮能被 Tab 聚焦、Enter/Space 触发，
      // 真正去点的是那个 1px 的 input。
      h(Button, {
        variant: 'secondary', size: 'sm',
        disabled: uploading,
        title: 'Upload a SKILL.md or a .zip Skill package containing SKILL.md',
        onClick: () => fileRef.current?.click(),
      }, uploading ? 'Uploading…' : 'Upload Skill'),
      h('input', {
        type: 'file',
        accept: '.md,.markdown,.txt,.zip',
        ref: fileRef,
        tabIndex: -1,
        'aria-hidden': 'true',
        style: { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' },
        onChange: event => { const file = event.target.files === null ? undefined : event.target.files[0]; event.target.value = ''; void upload(file) },
      }),
      h(CheckField, {
        checked: overwrite,
        onChange: event => setOverwrite(event.target.checked),
      }, 'Overwrite Skill with the same name'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy || skills.length === 0, onClick: () => void resync() }, 'Rewrite to disk'),
      note !== null ? h('span', { className: OK, role: 'status' }, note) : null,
      /* 同步/测试失败以前只在抽屉 footer 里渲染 —— 抽屉没打开时错误完全不显示，
         表现是「按钮灰一下又恢复，像同步成功了」。放到面板级，失败一定看得见。 */
      error !== null && draft === null ? h('span', { className: ERR, role: 'alert' }, error) : null,
    ),
    draft === null ? null : h(SideDrawer, {
      title: draft.editing === true ? `Edit Skill: ${draft.name}` : 'New Skill',
      hint: 'The Skill body is a SKILL.md: when to use, steps, commands, pitfalls. After saving it is written to ~/.dsh/skills/<name>/SKILL.md.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy || draft.name.length === 0 || draft.content.trim().length === 0, onClick: () => void save() }, busy ? 'Saving…' : 'Save Skill'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
        h('div', { className: 'flex min-w-0 items-start gap-2' },
          h('div', { className: C1, style: { flex: 1 } },
            h('div', { className: LABEL }, 'Skill name (kebab-case)'),
            h(TextField, {
              value: draft.name, disabled: draft.editing === true,
              placeholder: 'gitlab-mr-review',
              onChange: e => set('name', e.target.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-')),
            }),
          ),
          h('div', { className: C1, style: { flex: 2 } },
            h('div', { className: LABEL }, 'When to use (one line; the model decides from this whether to load it)'),
            h(TextField, { value: draft.description, placeholder: 'When reviewing a GitLab MR: how to read the diff and how to leave comments', onChange: e => set('description', e.target.value) }),
          ),
        ),
        h('div', { className: 'flex min-w-0 items-start gap-2' },
          h('div', { className: C1, style: { flex: 2 } },
            h('div', { className: LABEL }, 'Extra trigger conditions (optional)'),
            h(TextField, { value: draft.whenToUse, placeholder: 'When @Dev is mentioned with an MR link', onChange: e => set('whenToUse', e.target.value) }),
          ),
          h('div', { className: C1, style: { flex: 1 } },
            h('div', { className: LABEL }, 'Tags (comma separated)'),
            h(TextField, { value: draft.tags, placeholder: 'gitlab, review', onChange: e => set('tags', e.target.value) }),
          ),
        ),
        fieldOf(h, 'Project scope (optional, comma-separated project ids)',
          h(TextField, { value: draft.projects ?? '', placeholder: 'Empty = global Skill; if set, injected only into dispatches of those projects', onChange: e => set('projects', e.target.value) })),
        fieldOf(h, 'Skill body (Markdown: when to use, steps, commands, pitfalls)',
          h(MdField, {
            rows: 14, value: draft.content,
            placeholder: '# When to use\n\n# Steps\n\n1. \n\n# Pitfalls\n\n- ',
            onChange: e => set('content', e.target.value),
          })),
        h(SwitchToggle, {
          checked: draft.enabled !== false,
          label: 'Enabled (when disabled it is not written to disk)',
          onChange: e => set('enabled', e.target.checked),
        }),
    ),
  )
}
/** 文档出口：artifact 永远是真源，飞书 / WeKnora 只是投影（判据见 src/host/doc-sink.js）。 */
export function DocsSinkPanel({ config, onChanged }) {
  const { h, api, TextField, SelectField, React, confirmDialog } = client()
  const docs = config.docs ?? {}
  const weknora = docs.weknora ?? {}
  const projects = Array.isArray(config.projects) ? config.projects : []
  const [provider, setProvider] = React.useState(docs.provider ?? 'feishu')
  const [baseUrl, setBaseUrl] = React.useState(weknora.baseUrl ?? '')
  const [apiKey, setApiKey] = React.useState('')
  const [tenantId, setTenantId] = React.useState(weknora.tenantId ?? '')
  const [kb, setKb] = React.useState(weknora.knowledgeBaseId ?? '')
  /* 项目级覆盖用一个数组表示（初值 docs.perProject）。服务端是「整表替换」，
     所以保存时永远提交完整表：删掉一行 = 该项目回落到全局默认。 */
  /* 初值走纯函数 overridesFromDocs：它不做项目存在性过滤（未知行默认保留，R9 有单测钉住）。 */
  const [overrides, setOverrides] = React.useState(() => overridesFromDocs(docs.perProject))
  const [addProject, setAddProject] = React.useState('')
  const [addProvider, setAddProvider] = React.useState('feishu')
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  /* 探活的状态与保存分开：测试不该改动草稿，也不该被「未保存」影响。 */
  const [testBusy, setTestBusy] = React.useState(false)
  const [testNote, setTestNote] = React.useState(null)
  const projectOf = id => projects.find(item => String(item.id ?? '') === id)
  /* 保存后用回读值刷新本地状态（R7）：apiKey 回读恒空，控件回到「留空保持不变」的占位。 */
  const applyReadback = next => {
    if (next === null || typeof next !== 'object') return
    setProvider(next.provider ?? 'feishu')
    setOverrides(overridesFromDocs(next.perProject))
    setBaseUrl(next.weknora?.baseUrl ?? '')
    setTenantId(next.weknora?.tenantId ?? '')
    setKb(next.weknora?.knowledgeBaseId ?? '')
    setApiKey('')
  }
  const removeUnknown = async item => {
    /* 未知项目（/state.projects 里没有，多半是已删/归档的项目）默认保留：R9 禁止静默删。
       只有人明确点「删除覆盖」才从本地表移除，而且必须再点「保存」才落库；确认文案写明 key 与后果。 */
    const ok = await confirmDialog(`Remove the override of project ${item.id}? The project will fall back to the global default (currently ${provider}).`, { title: 'Remove project override', danger: true, okText: 'Delete' })
    if (!ok) return
    setOverrides(rows => rows.filter(row => row.id !== item.id))
    setNote({ status: 'dirty', text: `Removed the override of project ${item.id} locally; click "Save" to apply.` })
  }
  const save = async () => {
    setBusy(true); setNote(null)
    /* 永远发四字段 WeKnora + 完整 perProject 表：
       只发改动字段会踩「apiKey 留空 = 不修改」与「整表替换静默清掉别的项目」两个坑。 */
    const payload = {
      provider,
      weknora: { baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), tenantId: tenantId.trim(), knowledgeBaseId: kb.trim() },
      perProject: Object.fromEntries(overrides.map(item => [item.id, item.provider])),
    }
    try {
      const out = await api('/config', { docs: payload })
      let readback = out?.state?.config?.docs
      if (readback === undefined || readback === null) readback = (await api('/state'))?.state?.config?.docs
      const diffs = diffDocsReadback(payload, readback, { apiKeySetBefore: weknora.apiKeySet === true })
      applyReadback(readback)
      await onChanged()
      if (diffs.length > 0) {
        setNote({ status: 'mismatch', text: `Read-back after saving does not match: ${diffs.join('; ')}` })
        return
      }
      setNote({ status: 'saved', text: 'Saved' })
    } catch (cause) {
      /* 400 的结构化错误（哪个键错 / 缺什么 / 影响哪些范围）直接给原文，控件保留用户输入便于就地改。 */
      setNote({ status: 'error', text: cause instanceof Error ? cause.message : String(cause) })
    } finally { setBusy(false) }
  }
  const addableProjects = projects.filter(item => !overrides.some(row => row.id === String(item.id ?? '')))
  const renderOverrideRow = item => {
    const known = projectOf(item.id)
    const archived = known?.status === 'archived'
    const name = known === undefined ? `Unknown project (${item.id})` : String(known.name ?? known.id ?? item.id)
    return h('div', {
      key: item.id, className: LISTROW,
      'data-perproject-row': true, 'data-perproject-id': item.id, 'data-perproject-value': item.provider,
      'data-perproject-known': known === undefined ? 'false' : 'true',
      'data-perproject-archived': archived ? 'true' : 'false',
    },
      h('div', { className: LISTROW_MAIN },
        h('div', { className: LISTROW_TITLE },
          h('span', { className: 'min-w-0 truncate' }, name),
          archived ? h('span', { className: HINT }, 'Archived') : null,
          known === undefined ? h('span', { className: HINT, title: 'This project is no longer in the project list; the override is kept by default and is not silently deleted' }, 'Not in the project list') : null,
        ),
        h('div', { className: HINT }, item.id),
      ),
      h('div', { className: LISTROW_ACTIONS },
        h(SelectField, {
          size: 'sm',
          value: item.provider,
          'aria-label': `Destination of project ${name}`,
          onChange: event => {
            const next = event.target.value
            setOverrides(rows => (next === ''
              ? rows.filter(row => row.id !== item.id)
              : rows.map(row => (row.id === item.id ? { ...row, provider: next } : row))))
          },
        },
          h('option', { value: '' }, 'Follow global'),
          h('option', { value: 'feishu' }, 'Feishu Drive only'),
          h('option', { value: 'weknora' }, 'WeKnora only'),
          h('option', { value: 'both' }, 'Write to both (Feishu primary)'),
        ),
        known === undefined
          ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void removeUnknown(item) }, 'Delete override')
          : null,
      ),
    )
  }
  /* 出口选择：以前是原生 <select>，现在走 SelectField（BoardUI 的
     react-aria Select）。探针靠面板根上的 data-docs-sink 读出口，不依赖控件长相。 */
  return h('div', { className: PANE, 'data-docs-sink': provider, 'data-panel': 'integrations-docs' },
    h('div', { className: SECTION, 'data-section': 'provider' },
      h('div', { className: SECTION_TITLE }, 'Document destination'),
      h('div', { className: DESC }, 'The local artifact is always the source of truth for deliverables; this only decides where they are delivered on sync. With both, Feishu is primary, and a WeKnora failure is only recorded as an error and does not block deliverable registration.'),
      fieldOf(h, 'Destination',
        h(SelectField, {
          size: 'md',
          value: provider,
          'aria-label': 'Deliverable delivery destination',
          onChange: event => setProvider(event.target.value),
        },
          h('option', { value: 'feishu' }, 'Feishu Drive only'),
          h('option', { value: 'weknora' }, 'WeKnora knowledge base only'),
          h('option', { value: 'both' }, 'Write to both (Feishu primary)'),
        )),
      fieldOf(h, 'WeKnora URL',
        h(TextField, { value: baseUrl, placeholder: 'http://kb.example.com/api/v1', onChange: event => setBaseUrl(event.target.value) }),
        'With or without /api/v1 both work; all projects share this one WeKnora connection'),
      fieldOf(h, 'API Key',
        h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'WeKnora API Key', value: apiKey, placeholder: weknora.apiKeySet ? 'Configured (leave empty to keep unchanged)' : 'sk-…', onChange: event => setApiKey(event.target.value) }),
        weknora.apiKeySet ? 'Saved; leave empty to keep unchanged, enter a new value to overwrite' : 'Only the retrieve capability is needed; add chat to run Q&A'),
      /* Key 泄漏时要能**撤销**，不能只能覆盖（GitLab token / 机器人 webhook 早就能撤了）。 */
      weknora.apiKeySet === true
        ? h('div', { className: ROW },
          h(Button, {
            variant: 'destructive', size: 'sm', disabled: busy, 'data-clear-weknora-key': '',
            onClick: async () => {
              if (!(await confirmDialog('Clear the saved WeKnora API Key? The WeKnora destination will fail to connect until you enter a new one.', { title: 'Clear Key', danger: true, okText: 'Clear' }))) return
              setBusy(true); setNote(null)
              try {
                await api('/config', { docs: { provider, perProject: Object.fromEntries(overrides.map(item => [item.id, item.provider])), weknora: { ...weknora, clearApiKey: true } } })
                setApiKey('')
                setNote('WeKnora API Key cleared')
                await onChanged?.()
              } catch (cause) { setNote(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
            },
          }, 'Clear Key'),
          h('span', { className: HINT }, 'Revocation path: previously a key could only be overwritten, not cleared'),
        )
        : null,
      fieldOf(h, 'Tenant ID',
        h(TextField, { value: tenantId, placeholder: '10000', onChange: event => setTenantId(event.target.value) })),
      fieldOf(h, 'Knowledge base ID',
        h(TextField, { value: kb, placeholder: 'deba6be0-…', onChange: event => setKb(event.target.value) }),
        'Deliverables are written into this base as manual documents and reparse is triggered automatically'),
      /* 探活：以前填错只能等第一次归档交付物才炸；现在能在这里测。 */
      h('div', { className: ROW },
        h(Button, {
          variant: 'secondary', size: 'sm', disabled: busy || testBusy, 'data-docs-test': '',
          onClick: async () => {
            setTestBusy(true); setTestNote(null)
            try {
              const out = await api('/docs/test', {})
              setTestNote(out.ok === true
                ? `Connection OK: knowledge bases visible (${out.count ?? 0} total)`
                : `Cannot connect: ${String(out.error ?? 'check URL / Key / knowledge base id')}`)
            } catch (cause) { setTestNote(cause instanceof Error ? cause.message : String(cause)) } finally { setTestBusy(false) }
          },
        }, testBusy ? 'Testing…' : 'Test connection'),
        h('span', { className: HINT }, 'Save first, then test: it tests the saved connection; the result also goes into "Integration health"'),
        testNote === null ? null : h('span', { className: HINT, role: 'status', 'data-docs-test-note': '' }, testNote),
      ),
    ),
    h('div', { className: SECTION, 'data-section': 'per-project' },
      h('div', { className: SECTION_TITLE }, 'Project-level overrides'),
      h('div', { className: DESC }, 'By default all projects follow the global destination. Saving submits the full table: deleting a row = that project falls back to the global default; historical overrides for projects not in the project list are kept by default and are not silently deleted.'),
      overrides.length === 0
        ? h(EmptyState, { title: 'All projects follow the global default.' })
        : h('div', { className: 'flex min-w-0 flex-col' }, overrides.map(renderOverrideRow)),
      h('div', { className: ROW },
        h(SelectField, {
          size: 'sm',
          value: addProject,
          'aria-label': 'Project to override',
          onChange: event => setAddProject(event.target.value),
        },
          h('option', { value: '' }, addableProjects.length === 0 ? 'All projects are already overridden' : 'Select a project…'),
          addableProjects.map(item => h('option', { key: item.id, value: String(item.id) }, `${item.key ? `${item.key} · ` : ''}${item.name ?? item.id}${item.status === 'archived' ? ' (archived)' : ''}`)),
        ),
        h(SelectField, {
          size: 'sm',
          value: addProvider,
          'aria-label': 'Destination of new override',
          onChange: event => setAddProvider(event.target.value),
        },
          h('option', { value: 'feishu' }, 'Feishu Drive only'),
          h('option', { value: 'weknora' }, 'WeKnora only'),
          h('option', { value: 'both' }, 'Write to both (Feishu primary)'),
        ),
        h(Button, {
          variant: 'secondary', size: 'sm', disabled: busy || addProject === '',
          onClick: () => {
            if (addProject === '') return
            setOverrides(rows => [...rows, { id: addProject, provider: addProvider }])
            setAddProject('')
          },
        }, '+ Add project override'),
      ),
    ),
    h('div', { className: ROW },
      h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: save, 'data-docs-save': true }, busy ? 'Saving…' : 'Save'),
      h('span', { className: HINT }, 'After saving, the config.docs read back from the server is checked; if it does not match, "Saved" is not shown.'),
    ),
    note === null
      ? null
      : h('div', {
        className: note.status === 'saved' ? OK : note.status === 'error' || note.status === 'mismatch' ? ERR : HINT,
        role: 'status', 'data-docs-note': true, 'data-docs-status': note.status,
      }, note.text),
  )
}
