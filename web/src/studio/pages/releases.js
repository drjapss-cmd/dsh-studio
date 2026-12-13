/* Page-level components lifted out of client.src.js; shared handles come from the studio context. */

import { toDateInput, fromDateInput } from '../roster.js'
import { fmtDate } from '../format.js'
import { client } from '../context.js'
import { RELEASE_STATUS_ORDER, RELEASE_STATUS_LABEL, REQ_STATUS_LABEL } from '../labels.js'
import { Button, Select, Chip } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { PAGE, PANEL, PANEL_HEAD, PANEL_BODY } from './layout.js'
import { StatCard } from '../../boardui/chart-card'

/* 整页 BoardUI：面板/表单/列表/动作全部走 token + Tailwind（4px 档位），不再写手写类。 */
/* [&>*]:shrink-0 —— 纵向 flex 默认会压缩子项：内容高于视口时每个分区被压扁，
   而分区自己 overflow-hidden，里面的内容就被裁掉（工作台出现「空条」的根因）。 */
const HINT = 'text-caption-1-regular text-text-tertiary'
const LABEL = 'text-caption-1-medium text-text-secondary'
const FIELD = 'flex min-w-0 flex-col gap-1'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const ACTIONS = 'flex flex-wrap items-center gap-2'
const LISTROW = 'flex min-w-0 items-start justify-between gap-4 border-b border-separator-border py-3 last:border-b-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'

export function ReleasesPage({ focusRelease, state, onOpenTask }) {
  const { h, React, api, toast, confirmDialog, promptDialog, tipOf, TextField, CheckField, MdField, currentUser } = client()
  const [items, setItems] = React.useState([])
  const [selected, setSelected] = React.useState(null)
  /* 命令面板（⌘K）搜到某个版本时要**定位**那一条，而不只是切页签。 */
  React.useEffect(() => { if (focusRelease && focusRelease.id) setSelected(focusRelease.id) }, [focusRelease])
  const [detail, setDetail] = React.useState(null)
  const [form, setForm] = React.useState(null)
  const [notes, setNotes] = React.useState('')
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [picker, setPicker] = React.useState('')
  const [smokeText, setSmokeText] = React.useState('')
  const [grayName, setGrayName] = React.useState('')
  const [grayPercent, setGrayPercent] = React.useState('10')
  // 部署环境：只登记「这个版本上过哪个环境」，平台不触发部署。
  const [deployEnv, setDeployEnv] = React.useState('')
  const [deployNote, setDeployNote] = React.useState('')

  const refresh = React.useCallback(async (keepId) => {
    const out = await api('/releases')
    const list = out.releases ?? []
    setItems(list)
    const wanted = keepId ?? (list.some(item => item.id === selected) ? selected : (list[0]?.id ?? null))
    setSelected(wanted)
    if (wanted === null) {
      setDetail(null)
      return
    }
    const one = await api('/release/get', { id: wanted })
    setDetail(one)
    setForm({
      id: one.release.id,
      version: one.release.version,
      name: one.release.name,
      project: one.release.project,
      owner: one.release.owner,
      status: one.release.status,
      plannedAt: one.release.plannedAt,
      tagName: one.release.tagName ?? '',
      commitSha: one.release.commitSha ?? '',
    })
    setNotes(one.release.notes ?? '')
  }, [selected])

  React.useEffect(() => {
    let alive = true
    refresh()
      .then(() => { if (alive) setError(null) })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => { alive = false }
  }, [state.revision, refresh])

  async function pick(id) {
    setSelected(id)
    setBusy(true)
    try {
      const one = await api('/release/get', { id })
      setDetail(one)
      setForm({
        id: one.release.id,
        version: one.release.version,
        name: one.release.name,
        project: one.release.project,
        owner: one.release.owner,
        status: one.release.status,
        plannedAt: one.release.plannedAt,
        tagName: one.release.tagName ?? '',
        commitSha: one.release.commitSha ?? '',
      })
      setNotes(one.release.notes ?? '')
      setNotice('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  function createNew() {
    setSelected(null)
    setDetail(null)
    setForm({ id: '', version: '', name: '', project: '', owner: '', status: 'draft', plannedAt: 0, tagName: '', commitSha: '' })
    setNotes('')
    setNotice('')
  }

  async function act(path, body, done) {
    setBusy(true)
    setError(null)
    try {
      const out = await api(path, body)
      setNotice(done ?? 'Saved')
      toast(done ?? 'Saved')
      await refresh(out.release?.id ?? selected)
    } catch (cause) {
      const verb = cause instanceof Error ? cause.message : String(cause)
      setError(verb)
      toast(verb, 'error')
    } finally {
      setBusy(false)
    }
  }

  if (error !== null && items.length === 0) return h('div', { className: PAGE, 'data-releases-page': '' }, h('div', { className: 'text-caption-1-regular text-text-error-primary' }, error))

  const gate = detail?.gate
  const release = detail?.release
  const tasks = detail?.tasks ?? []
  const candidates = state.tasks.filter(task => task.releaseId === '' || task.releaseId === undefined)
  /* 发布状态不能手改：下拉只给草稿 / 待发布 / 已审批；已发布 / 已回滚 只做展示，
     真要发版或回滚走下面的「发布」「回滚」按钮（服务端同样拒绝手写这两个状态）。 */
  const releaseStatusOptions = RELEASE_STATUS_ORDER
    .filter(value => !['released', 'rolled_back'].includes(value) || release?.status === value)
    .map(value => ({ value, label: RELEASE_STATUS_LABEL[value] }))
  const projectOptions = [
    { value: '', label: 'No project' },
    ...(state.config.projects ?? []).map(item => ({ value: item.id, label: item.name })),
  ]
  const envOptions = [
    { value: '', label: 'Select environment…' },
    ...(state.config?.environments ?? []).map(env => ({ value: env.id, label: env.name })),
  ]
  const candidateOptions = [
    { value: '', label: `Pick a card to attach (${candidates.length} available)` },
    ...candidates.map(task => ({ value: task.id, label: `${task.code ? `${task.code} ` : ''}${task.title}` })),
  ]

  const listPane = h('div', { className: 'flex min-w-0 flex-col gap-2' },
          
    h('div', { className: 'flex items-center justify-between gap-2' },
      h('span', { className: HINT }, `${items.length} ${items.length === 1 ? 'release' : 'releases'}`),
      h(Button, { variant: 'secondary', size: 'sm', onClick: createNew }, '+ New Release'),
    ),
    items.length === 0
      ? h(EmptyState, { title: 'No releases yet. Create a release first, then attach cards to it.' })
      : items.map(item => h('div', {
        key: item.id,
        className: selected === item.id
          ? 'flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-accent-500 bg-background-secondary-default px-3 py-2'
          : 'flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-separator-border bg-background-primary-default px-3 py-2 hover:border-border-button-hover',
        'data-on': selected === item.id ? '1' : '0',
        'data-release-row': item.id,
        onClick: () => void pick(item.id),
      },
        h('div', { className: 'text-body-2-medium text-text-primary' }, `${item.version || item.id} ${item.name}`.trim()),
        h('div', { className: 'flex flex-wrap items-center gap-2' },
          h(Chip, { color: 'soft', 'data-kind': item.status }, RELEASE_STATUS_LABEL[item.status] ?? item.status),
          h(Chip, { color: 'gray' }, `${item.gate.stats.done}/${item.gate.stats.tasks} cards`),
          item.gate.blockers.length === 0
            ? h(Chip, { color: 'lime' }, 'Gate passed')
            : h(Chip, { color: 'rose' }, `${item.gate.blockers.length} blocking`),
        ),
      )),
  )

  /* 首屏顺序：先看「能不能发」（发布门禁），再看「版本信息」表单 ——
     以前表单占满首屏、门禁要滚一屏才看到。两块抽成渲染函数后顺序一眼可见。 */
  const renderGatePanel = () => (
      release === null || release === undefined
        ? null
        : h('div', { className: `${PANEL}` },
          h('div', { className: PANEL_HEAD }, 'Release Gate',
            h('span', { className: HINT }, 'A release can ship only when all cards are done, none are blocked, bugs are closed, and no test cases fail')),
          h('div', { className: PANEL_BODY },
            h('div', { className: 'grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6' },
              h(StatCard, { label: 'Done cards', value: String(gate?.stats.done ?? 0) }),
              h(StatCard, { label: 'Open', value: String(gate?.stats.open ?? 0), warn: (gate?.stats.open ?? 0) > 0 }),
              h(StatCard, { label: 'Blocked', value: String(gate?.stats.blocked ?? 0), warn: (gate?.stats.blocked ?? 0) > 0 }),
              h(StatCard, { label: 'Open bugs', value: String(gate?.stats.bugs ?? 0), warn: (gate?.stats.bugs ?? 0) > 0 }),
              h(StatCard, { label: 'Failing cases', value: String(gate?.stats.failing ?? 0), warn: (gate?.stats.failing ?? 0) > 0 }),
              h(StatCard, { label: 'Deliverables', value: String(gate?.stats.artifacts ?? 0) }),
            ),
            (gate?.blockers ?? []).map((line, index) => h('div', { key: `b${index}`, className: 'text-caption-1-regular text-text-error-primary' }, `${line}`)),
            (gate?.warnings ?? []).map((line, index) => h('div', { key: `w${index}`, className: HINT }, `${line}`)),
            h('div', { className: 'flex flex-wrap items-center justify-between gap-2' },
              h('div', { className: ACTIONS },
                h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/release/notes', { id: form.id }, 'Release notes generated') }, 'Generate Release Notes'),
                release.status === 'approved'
                  ? h(Button, {
                    variant: 'ghost', size: 'sm', disabled: busy,
                    title: 'After revoking, the release must be approved again before it can ship',
                    onClick: async () => {
                      if (await confirmDialog(`Revoke approval for "${release.version || release.name || 'this release'}"? After revoking, the release must be approved again before it can ship.`, { title: 'Revoke approval', danger: true, okText: 'Revoke' })) {
                        void act('/release/approve', { id: form.id, by: currentUser(), action: 'revoke' }, 'Approval revoked')
                      }
                    },
                  }, 'Revoke Approval')
                  : h(Button, {
                    variant: 'secondary', size: 'sm',
                    disabled: busy || gate?.approvable !== true,
                    title: gate?.approvable === true ? 'Record the approval conclusion on the release (publishing also requires cards / test cases / smoke checks to pass)' : `Clear the other gates before approving: ${(gate?.blockers ?? []).filter(item => item !== '还没有发布审批：先在版本上点「审批通过」并写结论' && !/^No release approval yet/i.test(String(item))).slice(0, 3).join('; ') || 'gate data not loaded yet'}`,
                    onClick: () => void act('/release/approve', { id: form.id, by: currentUser() }, 'Approved; ready to publish'),
                  }, 'Approve'),
              ),
              h('div', { className: ACTIONS },
              h(Button, {
                variant: 'primary', size: 'sm',
                disabled: busy || !gate?.ready || release.status === 'released',
                onClick: async () => {
                  const label = release.version || release.name || 'this release'
                  const ok = await confirmDialog(`Publish "${label}"? Its status becomes Published and the version number can no longer be changed; this step is written to the deployment log.`, { title: 'Publish release', okText: 'Publish' })
                  if (!ok) return
                  void act('/release/publish', { id: form.id, by: currentUser() }, 'Published')
                },
              }, release.status === 'released' ? 'Published' : 'Publish'),
              tipOf('Publish even when the release admission checks (staging deployment / requirement sign-off) have not passed: a reason is required and is recorded in the deployment log', h(Button, {
                variant: 'ghost', size: 'sm',
                disabled: busy || !gate?.ready || release.status === 'released',
                'data-force': '1',
                onClick: async () => {
                  const reason = await promptDialog('Reason for forced publishing (recorded in the deployment log for review):', { title: 'Force publish', okText: 'Force publish', placeholder: 'Why not wait for the staging deployment / requirement sign-off?' })
                  if (reason === null) return
                  if (String(reason).trim() === '') { setNotice('A reason is required for forced publishing'); return }
                  void act('/release/publish', { id: form.id, by: currentUser(), force: true, forceNote: String(reason).trim() }, 'Force published (reason recorded in the deployment log)')
                },
              }, 'Force Publish')),
              release.status === 'released'
                ? h(Button, {
                  variant: 'ghost', size: 'sm', disabled: busy,
                  onClick: async () => {
                    const reason = await promptDialog('Rollback reason (goes into the review record):', { title: 'Roll back this release', danger: true, okText: 'Roll back' })
                    if (reason !== null && reason.trim() !== '') void act('/release/rollback', { id: form.id, reason }, 'Rolled back')
                  },
                }, 'Roll Back')
                : null,
              ),
            ),
            release.rollbackReason === '' ? null : h('div', { className: 'text-caption-1-regular text-text-error-primary' }, `Rollback reason: ${release.rollbackReason}`),
          ),
        )
  )
  const renderInfoPanel = () => (
      h('div', { className: `${PANEL} mt-1` },
        h('div', { className: PANEL_HEAD }, 'Release Info'),
        h('div', { className: `${PANEL_BODY} grid gap-3 md:grid-cols-2` },
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Version'),
            h(TextField, { value: form.version, placeholder: 'v1.3.0', disabled: release?.status === 'released', onChange: event => setForm({ ...form, version: event.target.value }) })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Release name'),
            h(TextField, { value: form.name, placeholder: 'First points-redemption release', onChange: event => setForm({ ...form, name: event.target.value }) })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Business project'),
            h(Select, {
              className: 'w-full', value: form.project, options: projectOptions,
              'aria-label': 'Business project',
              onChange: event => setForm({ ...form, project: event.target.value }),
            })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Release owner'),
            h(TextField, { value: form.owner, onChange: event => setForm({ ...form, owner: event.target.value }) })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Planned release time'),
            h(TextField, {
              value: toDateInput(form.plannedAt),
              onChange: event => setForm({ ...form, plannedAt: fromDateInput(event.target.value) }),
            })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Release tag'),
            h(TextField, { value: form.tagName ?? '', placeholder: 'v1.0.0', onChange: event => setForm({ ...form, tagName: event.target.value }) })),
          h('label', { className: FIELD }, h('span', { className: LABEL }, 'Commit (sha, optional)'),
            h(TextField, { value: form.commitSha ?? '', placeholder: 'a1b2c3d', onChange: event => setForm({ ...form, commitSha: event.target.value }) })),
          h('div', { className: 'flex items-end justify-end gap-2 md:col-span-2' },
            h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void act('/release/save', { release: form }, 'Release saved') }, 'Save'),
            form.id === ''
              ? null
              : h(Button, {
                variant: 'destructive', size: 'sm',
                disabled: busy,
                onClick: async () => {
                  const ok = await confirmDialog('Delete this release? Cards are kept; they are just detached from the release.', { title: 'Delete release', danger: true, okText: 'Delete' })
                  if (ok) void act('/release/delete', { id: form.id }, 'Release deleted')
                },
              }, 'Delete')),
        ),
      )
  )

  const detailPane = form === null
    ? h('div', { className: HINT }, 'Select a release on the left, or create one.')
    : h('div', { className: 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4', 'data-release-detail': '' },
      // 版本 ↔ 需求：卡上挂着哪条需求，这里就列哪条，不用人再维护一遍。
      (release?.requirements ?? []).length === 0 ? null : h('div', { className: ROW },
        h('span', { className: HINT }, `This release involves ${release.requirements.length} requirements:`),
        release.requirements.map(req => h(Chip, {
          key: req.id, color: 'soft', title: req.title,
        }, `${req.code || req.id} ${req.title} (${REQ_STATUS_LABEL[req.derived] ?? req.derived})`)),
      ),
      h('div', { className: 'flex min-w-0 flex-wrap items-start justify-between gap-3' },
        h('div', null,
          h('div', { className: 'text-title-2-semibold text-text-primary' }, `${form.version || 'Unnumbered'} ${form.name}`.trim()),
          h('div', { className: HINT }, release === undefined || release === null
            ? 'New release: fill in the version and name first; after saving you can attach cards'
            : `Created ${fmtDate(release.createdAt)}${release.releasedAt > 0 ? ` · Published ${fmtDate(release.releasedAt)}` : ''}${release.approveBy !== '' ? ` · Approver ${release.approveBy}` : ''}`),
        ),
        h('div', { className: ACTIONS },
          h(Select, {
            className: 'w-28', value: form.status, options: releaseStatusOptions,
            'aria-label': 'Release status',
            onChange: event => setForm({ ...form, status: event.target.value }),
          }),
        ),
      ),
      renderGatePanel(),
      renderInfoPanel(),
      release === null || release === undefined
        ? null
        : h('div', { className: `${PANEL}` },
          h('div', { className: PANEL_HEAD }, 'Release Smoke Checklist',
            h('span', { className: HINT }, `${(release.smoke ?? []).filter(item => item.done).length}/${(release.smoke ?? []).length} passed · tick every item before publishing for the gate to pass`)),
          h('div', { className: PANEL_BODY },
            (release.smoke ?? []).length === 0
              ? h(EmptyState, { title: 'No smoke items yet: list the checks that must pass before publishing, e.g. "can log in", "order payment succeeds", "home page loads without errors".' })
              : null,
            (release.smoke ?? []).map(item => h('div', { key: item.id, className: LISTROW },
              h('label', { className: 'flex min-w-0 flex-1 cursor-pointer items-center gap-2' },
                h(CheckField, { 'aria-label': item.text, checked: item.done === true,
                  onChange: () => void act('/release/smoke', { id: form.id, action: 'toggle', itemId: item.id, done: item.done !== true, by: currentUser() }, item.done ? 'Unchecked' : 'Smoke item passed'),
                }),
                h('span', { className: item.done ? 'text-text-tertiary line-through' : 'text-body-2-regular text-text-primary' }, item.text),
              ),
              item.done && item.by !== '' ? h('span', { className: HINT }, `${item.by} · ${fmtDate(item.at)}`) : null,
              h('div', { className: ACTIONS },
                h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/release/smoke', { id: form.id, action: 'remove', itemId: item.id }, 'Deleted') }, '×')),
            )),
            h('div', { className: `${ROW} mt-2` },
              h(TextField, {
                style: { flex: 1 }, value: smokeText,
                placeholder: 'What must be verified before publishing?', onChange: event => setSmokeText(event.target.value),
              }),
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: busy || smokeText.trim() === '',
                onClick: () => {
                  const label = smokeText.trim()
                  if (label === '') return
                  setSmokeText('')
                  void act('/release/smoke', { id: form.id, action: 'add', text: label }, 'Smoke item added')
                },
              }, '+ Add item')),
          ),
        ),
      release === null || release === undefined
        ? null
        : h('div', { className: `${PANEL}` },
          h('div', { className: PANEL_HEAD }, 'Approvals, Staged Rollout & Deployments',
            h('span', { className: HINT }, `${(release.approvals ?? []).length} approvals · ${(release.grayBatches ?? []).length} rollout batches`)),
          h('div', { className: PANEL_BODY },
            (release.approvals ?? []).length === 0
              ? h(EmptyState, { title: 'No approval records yet: click "Approve" above and the system will record here who approved and with what conclusion.' })
              : (release.approvals ?? []).map(item => h('div', { key: item.id, className: LISTROW },
                h('div', { className: LISTROW_MAIN },
                  h('div', null, `${item.by} approved`),
                  h('div', { className: HINT }, item.note || '(no conclusion written)'),
                ),
                h('span', { className: HINT }, fmtDate(item.at)),
              )),
            h('div', { className: 'my-2 border-t border-separator-border' }),
            (release.grayBatches ?? []).length === 0
              ? h('div', { className: HINT }, 'No staged rollout batches: publishing goes to everyone at once. Add a 10% batch first and run a round before the full rollout, so problems are easy to contain.')
              : (release.grayBatches ?? []).map(item => h('div', { key: item.id, className: LISTROW },
                h('div', { className: LISTROW_MAIN },
                  h('div', null, `${item.name} · ${item.percent}%`),
                  h('div', { className: HINT }, `${({ pending: 'Pending', running: 'Rolling out', passed: 'Passed', rolled_back: 'Rolled back' })[item.status] ?? item.status}${item.note === '' ? '' : ` · ${item.note}`}`),
                ),
                h('div', { className: ACTIONS },
                  item.status === 'pending' ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/release/gray', { id: form.id, action: 'start', batchId: item.id, by: currentUser() }, 'Rollout started') }, 'Start') : null,
                  item.status === 'running' ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/release/gray', { id: form.id, action: 'advance', batchId: item.id, by: currentUser() }, 'This batch passed') }, 'Pass') : null,
                  item.status === 'running' || item.status === 'passed'
                    ? h(Button, {
                      variant: 'destructive', size: 'sm', disabled: busy,
                      onClick: async () => {
                        const ok = await confirmDialog(`Roll back staged rollout "${item.name}"? This rolls back the whole release, and it must be published again afterwards.`, { title: 'Roll back staged rollout', danger: true, okText: 'Roll back' })
                        if (!ok) return
                        void act('/release/gray', { id: form.id, action: 'rollback', batchId: item.id, by: currentUser(), note: 'Manual rollback' }, 'Rolled back')
                      },
                    }, 'Roll Back')
                    : null,
                  item.status === 'passed' ? h(Chip, { color: 'lime', 'data-on': '1' }, 'Passed') : null,
                  item.status === 'rolled_back' ? h(Chip, { color: 'rose', 'data-sla': 'overdue' }, 'Rolled back') : null,
                ),
              )),
            h('div', { className: `${ROW} mt-2` },
              h(TextField, {
                style: { flex: 2 }, value: grayName,
                placeholder: 'Batch name, e.g. Beta users', onChange: event => setGrayName(event.target.value),
              }),
              h(TextField, {
                style: { flex: '0 0 88px' }, type: 'number', min: 1, max: 100,
                'aria-label': 'Staged rollout batch percentage',
                value: grayPercent, onChange: event => setGrayPercent(event.target.value),
              }),
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: busy || Number(grayPercent) <= 0,
                onClick: async () => {
                  await act('/release/gray', { id: form.id, action: 'add', name: grayName, percent: Number(grayPercent), by: currentUser() }, 'Rollout batch added')
                  setGrayName('')
                  setGrayPercent('10')
                },
              }, '+ Add batch'),
            ),
            h('div', { className: 'my-2 border-t border-separator-border' }),
            // 部署环境：这里只留痕，平台不接 CD，也不会去调任何部署脚本。
            h('div', { className: HINT }, 'Environments deployed to (record only; does not trigger a deployment)'),
            (release.deploys ?? []).length === 0 ? null : h('div', { className: `${ROW} mt-2` },
              release.deploys.map(item => h(Chip, {
                key: item.id,
                color: item.at === 0 ? 'soft' : 'lime',
                'data-env': item.kind,
                'data-on': item.at === 0 ? '0' : '1',
                title: item.at === 0 ? `Not yet recorded as deployed to "${item.name}"` : `${item.name}: ${fmtDate(item.at)} ${item.action} · ${item.by}`,
              }, item.at === 0 ? `${item.name} —` : `${item.name} ✓`)),
            ),
            h('div', { className: `${ROW} mt-2` },
              h(Select, {
                className: 'w-36', value: deployEnv, options: envOptions,
                'aria-label': 'Deployment environment',
                onChange: event => setDeployEnv(event.target.value),
              }),
              h(TextField, {
                style: { flex: 1 }, value: deployNote,
                placeholder: 'Note: who deployed and what (optional)',
                onChange: event => setDeployNote(event.target.value),
              }),
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: busy || deployEnv === '',
                onClick: async () => {
                  await act('/release/deploy', { id: form.id, env: deployEnv, note: deployNote, by: currentUser() }, 'Deployment recorded (no deployment was triggered)')
                  setDeployNote('')
                },
              }, 'Record Deployment'),
            ),
            h('div', { className: `${HINT} mt-3` }, 'Deployment & rollout records (latest 8)'),
            (() => {
              const GRAY = { pending: 'Pending', running: 'Rolling out', passed: 'Passed', rolled_back: 'Rolled back' }
              const rows = [
                ...(release.deployLog ?? []).map(item => ({ at: item.at, kind: 'deploy', by: item.by, text: `${item.action}${item.env === '' ? '' : ` · ${(state.config?.environments ?? []).find(env => env.id === item.env)?.name ?? item.env}`}`, note: item.note })),
                ...(release.grayBatches ?? []).map(item => ({ at: item.at ?? item.createdAt ?? 0, kind: 'gray', by: item.by ?? 'User', text: `Rollout ${item.name} ${item.percent}%`, note: GRAY[item.status] ?? item.status })),
              ].filter(entry => entry.at).sort((a, b) => a.at - b.at).slice(-8).reverse()
              if (rows.length === 0) return h(EmptyState, { title: 'No deployment or rollout records yet.' })
              return rows.map(entry => h('div', { key: `${entry.at}-${entry.kind}-${entry.text}`, className: HINT },
                h(Chip, { color: 'soft', className: 'me-2' }, entry.kind === 'gray' ? 'Rollout' : 'Deploy'),
                `${fmtDate(entry.at)} · ${entry.text} · ${entry.by}${entry.note === '' || entry.note === undefined ? '' : `: ${entry.note}`}`))
            })(),
          ),
        ),
      release === null || release === undefined
        ? null
        : h('div', { className: `${PANEL}` },
          h('div', { className: PANEL_HEAD }, 'Cards in This Release', h('span', { className: HINT }, `${tasks.length} cards`)),
          h('div', { className: PANEL_BODY },
            tasks.length === 0
              ? h(EmptyState, { title: 'No cards yet. Pick one below, or choose "Release" in the card details.' })
              : tasks.map(task => h('div', { key: task.id, className: LISTROW },
                h('div', { className: LISTROW_MAIN },
                  h('div', null, `${task.code ? `${task.code} ` : ''}${task.title}`),
                  h('div', { className: HINT }, `${(state.statuses ?? []).find(entry => entry.id === task.status)?.label ?? task.status}${task.blocked !== null && task.blocked !== undefined ? ' · Blocked' : ''}${task.type === 'bug' ? ' · Bug' : ''}`),
                ),
                h('div', { className: ACTIONS },
                  h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenTask(task.id) }, 'Open'),
                  h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/release/link', { id: form.id, taskId: task.id, action: 'remove' }, 'Removed from release') }, 'Remove'),
                ),
              )),
            h('div', { className: `${ROW} mt-2` },
              h(Select, {
                className: 'flex-1', value: picker, options: candidateOptions,
                'aria-label': 'Pick a card to attach',
                onChange: event => setPicker(event.target.value),
              }),
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: busy || picker === '',
                onClick: async () => {
                  await act('/release/link', { id: form.id, taskId: picker, action: 'add' }, 'Attached to this release')
                  setPicker('')
                },
              }, 'Attach'),
            ),
          ),
        ),
      release === null || release === undefined
        ? null
        : h('div', { className: `${PANEL}` },
          h('div', { className: PANEL_HEAD }, 'Release Notes',
            h(Button, {
              variant: 'ghost', size: 'sm', disabled: busy,
              onClick: () => void navigator.clipboard?.writeText(notes).then(() => setNotice('Release notes copied'), () => undefined),
            }, 'Copy')),
          h('div', { className: PANEL_BODY },
            h(MdField, {
              rows: 12, value: notes,
              placeholder: 'Click "Generate Release Notes" to summarize automatically by type; you can add to it manually here afterwards',
              onChange: event => setNotes(event.target.value),
              onBlur: () => { if (notes !== (release.notes ?? '')) void act('/release/save', { release: { ...form, notes } }, 'Release notes saved') },
            })),
        ),
      error === null ? null : h('div', { className: 'mt-2 text-caption-1-regular text-text-error-primary' }, error),
      notice === '' ? null : h('div', { className: HINT, style: { marginTop: 8 } }, notice),
    )

  return h('div', { className: PAGE, 'data-releases-page': '' },
    h('div', { className: 'grid grid-cols-1 items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]' }, listPane, detailPane),
  )
}
