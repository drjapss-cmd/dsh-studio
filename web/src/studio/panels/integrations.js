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
import { Disclosure, skillSummary } from '../disclosure.js'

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

const errorText = cause => (cause instanceof Error ? cause.message : String(cause))

/* ── GitHub: connection card + repositories ─────────────────────────────────── */

const WEBHOOK_EVENTS = ['pull_request', 'check_run', 'workflow_run']
const DEPLOY_MODES = [['off', 'Off (no automatic TEST deployment)'], ['workflow_dispatch', 'GitHub workflow_dispatch'], ['webhook', 'Webhook (POST to your deploy runner)']]

export function GithubPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, TextField, ChipField, SelectField, SwitchToggle, SideDrawer, React } = client()
  const github = config.github ?? {}
  const projects = github.projects ?? []
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const [form, setForm] = React.useState(() => ({
    apiUrl: github.apiUrl ?? '', token: '', webhookSecret: '',
    protectedBranches: (github.protectedBranches ?? ['main', 'master']).join(', '),
    syncEnabled: github.syncEnabled === true,
  }))
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const run = async work => {
    setBusy(true); setError(null); setNote(null)
    try { await work() } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  const setField = (key, value) => setForm({ ...form, [key]: value })

  const saveGithub = () => run(async () => {
    const branches = form.protectedBranches.split(/[,\s]+/).map(item => item.trim()).filter(Boolean)
    await api('/github/save', { github: {
      apiUrl: form.apiUrl.trim(), token: form.token, webhookSecret: form.webhookSecret,
      protectedBranches: branches, syncEnabled: form.syncEnabled,
    } })
    setForm({ ...form, token: '', webhookSecret: '' })
    setNote('Saved'); toast('Saved'); await onChanged()
  })
  const clearSecret = (which, text) => async () => {
    const label = which === 'token' ? 'GitHub token' : 'webhook secret'
    if (!(await confirmDialog(text, { title: `Clear ${label}`, danger: true, okText: 'Clear' }))) return
    await run(async () => {
      await api('/github/save', { github: which === 'token' ? { clearToken: true } : { clearWebhookSecret: true } })
      setNote(`Cleared the ${label}`); await onChanged()
    })
  }
  const syncNow = () => run(async () => {
    const out = await api('/github/sync', {})
    const summary = out.summary ?? {}
    const errors = Array.isArray(summary.errors) ? summary.errors : []
    setNote(`Synced ${summary.repos ?? 0} repositories: ${summary.listed ?? 0} open pull requests, ${summary.matched ?? 0} matched to cards${errors.length > 0 ? `; ${errors.length} failed: ${errors.join(' | ')}` : ''}`)
    await onChanged()
  })

  /* repository editor */
  const blankRepo = () => ({
    id: '', name: '', repo: '', baseBranch: 'main', prMode: 'draft', e2eWorkflow: '', token: '', tokenSet: false,
    testDeploy: { mode: 'off', workflow: '', ref: '', webhookUrl: '', webhookSecret: '', webhookSecretSet: false, environment: 'test' },
  })
  const editRepo = project => setDraft({
    ...blankRepo(), ...project, token: '',
    testDeploy: { ...blankRepo().testDeploy, ...(project.testDeploy ?? {}), webhookSecret: '', environment: 'test' },
  })
  const setRepo = (key, value) => setDraft({ ...draft, [key]: value })
  const setDeploy = (key, value) => setDraft({ ...draft, testDeploy: { ...draft.testDeploy, [key]: value } })
  const repoPayload = extra => {
    const { tokenSet, lastSyncAt, lastSyncError, ...rest } = draft
    const { webhookSecretSet, environment, ...deploy } = draft.testDeploy
    return { ...rest, testDeploy: deploy, ...extra }
  }
  const saveRepo = () => run(async () => {
    if (draft.repo.trim() === '') throw new Error('Enter the repository as owner/name (for example acme/billing)')
    await api('/github/repo/save', { repo: repoPayload({ repo: draft.repo.trim() }) })
    setDraft(null); setNote('Saved'); toast('Saved'); await onChanged()
  })
  const clearRepoToken = async () => {
    if (!(await confirmDialog('Clear the saved token of this repository? Sync and PR actions stop until you enter a new one.', { title: 'Clear token', danger: true, okText: 'Clear' }))) return
    await run(async () => {
      await api('/github/repo/save', { repo: repoPayload({ token: '', clearToken: true }) })
      setDraft({ ...draft, token: '', tokenSet: false })
      setNote('Cleared: enter a new token and save to restore'); await onChanged()
    })
  }
  const removeRepo = async project => {
    if (!(await confirmDialog(`Delete repository "${project.name || project.repo}"? Cards that already track its pull requests are kept.`, { title: 'Delete repository', danger: true, okText: 'Delete' }))) return
    await run(async () => { await api('/github/repo/delete', { id: project.id }); await onChanged() })
  }
  const testRepo = project => run(async () => {
    const out = await api('/github/repo/test', { id: project.id })
    const perms = out.permissions !== null && typeof out.permissions === 'object' ? out.permissions : null
    const warn = perms !== null && perms.admin === true ? ' · WARNING: this token has admin rights; use a token without merge/admin scope' : ''
    setNote(`Connected: ${out.repo ?? project.repo}${out.defaultBranch ? ` (default branch ${out.defaultBranch})` : ''}${warn}`)
  })

  const repoRows = projects.map(project => h('div', { className: LISTROW, key: project.id, 'data-repo-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('span', { className: 'min-w-0 truncate' }, project.name || project.repo),
        h('code', { className: 'font-mono text-caption-1-regular text-text-secondary' }, project.repo),
        project.tokenSet ? null : h(ChipField, { variant: 'rose' }, 'Token missing'),
        h(ChipField, { variant: 'gray' }, project.prMode === 'open' ? 'PR: open' : 'PR: draft'),
        project.testDeploy?.mode !== undefined && project.testDeploy.mode !== 'off' ? h(ChipField, { variant: 'gray' }, `TEST deploy: ${project.testDeploy.mode}`) : null,
      ),
      h('div', { className: HINT }, `Base ${project.baseBranch || 'main'}${project.e2eWorkflow ? ` · E2E workflow ${project.e2eWorkflow}` : ' · no E2E workflow set'}${project.lastSyncAt ? ' · last sync ' + new Date(project.lastSyncAt).toLocaleString() : ''}`),
      project.lastSyncError ? h('div', { className: ERR }, project.lastSyncError) : null,
    ),
    h('div', { className: LISTROW_ACTIONS },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void testRepo(project), 'data-repo-test': '' }, 'Test connection'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => editRepo(project) }, 'Edit'),
      h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void removeRepo(project), 'data-danger': '1' }, 'Delete'),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'integrations-github' },
    h('div', { className: SECTION, 'data-section': 'github' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'GitHub'),
          h('div', { className: DESC }, 'Pull requests, CI results and TEST-deploy facts come from GitHub. The control plane opens branches and draft PRs but never merges and never deploys to production.'),
        ),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void syncNow(), 'data-github-sync': '' }, 'Sync pull requests now'),
      ),
      fieldOf(h, 'API URL',
        h(TextField, { value: form.apiUrl, placeholder: 'https://api.github.com', onChange: e => setField('apiUrl', e.target.value) }),
        'Leave as https://api.github.com, or set your GitHub Enterprise API URL.'),
      fieldOf(h, 'Default token (write-only)',
        h('div', { className: ROW },
          h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'GitHub token', value: form.token, placeholder: github.tokenSet ? '••••••••  (leave empty to keep)' : 'github_pat_…', onChange: e => setField('token', e.target.value) }),
          github.tokenSet ? h(ChipField, { variant: 'gray', 'data-token-set': '' }, 'token set') : h(ChipField, { variant: 'rose' }, 'no token'),
          github.tokenSet ? h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void clearSecret('token', 'Clear the default GitHub token? Repositories without their own token stop syncing until you enter a new one.')(), 'data-clear-github-token': '' }, 'Clear') : null,
        ),
        'Used by repositories that have no token of their own. Use a fine-grained token with no merge or admin permission; it is stored on the server only and never shown again.'),
      fieldOf(h, 'Webhook secret (write-only)',
        h('div', { className: ROW },
          h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'GitHub webhook secret', value: form.webhookSecret, placeholder: github.webhookSecretSet ? '••••••••  (leave empty to keep)' : 'a long random string', onChange: e => setField('webhookSecret', e.target.value) }),
          github.webhookSecretSet ? h(ChipField, { variant: 'gray', 'data-secret-set': '' }, 'secret set') : h(ChipField, { variant: 'rose' }, 'no secret'),
          github.webhookSecretSet ? h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void clearSecret('secret', 'Clear the webhook secret? Signed GitHub webhooks and CI events will be rejected until you set a new one.')(), 'data-clear-github-secret': '' }, 'Clear') : null,
        )),
      h('div', { className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-separator-border bg-background-secondary-default p-3', 'data-webhook-urls': '' },
        h('div', { className: LABEL }, 'Webhooks to configure on GitHub'),
        h('div', { className: HINT }, 'Pull requests and checks: Payload URL below, content type application/json, the secret above, events:'),
        h('code', { className: 'break-all font-mono text-caption-1-regular text-text-primary', 'data-webhook-github': '' }, `${origin}/studio-api/v8/webhook/github`),
        h('div', { className: ROW }, WEBHOOK_EVENTS.map(event => h(ChipField, { variant: 'gray', key: event }, event))),
        h('div', { className: HINT }, 'CI steps (optional): have a workflow step POST its result here, signed with the same secret in the X-Studio-Signature-256 header (sha256=<hex HMAC of the raw body>):'),
        h('code', { className: 'break-all font-mono text-caption-1-regular text-text-primary', 'data-webhook-ci': '' }, `${origin}/studio-api/v8/events/ci`),
      ),
      fieldOf(h, 'Protected branches (comma separated)',
        h(TextField, { value: form.protectedBranches, placeholder: 'main, master', onChange: e => setField('protectedBranches', e.target.value) }),
        'The control plane never merges and never deploys to production; keep branch protection on. Agents can never push to these branches.'),
      h(SwitchToggle, {
        checked: form.syncEnabled,
        label: 'Auto-sync: periodically pull open pull requests and CI status into cards',
        onChange: e => setField('syncEnabled', e.target.checked),
      }),
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveGithub(), 'data-github-save': '' }, busy ? 'Saving…' : 'Save GitHub settings'),
        github.lastSyncAt ? h('span', { className: HINT }, `Last sync ${new Date(github.lastSyncAt).toLocaleString()}`) : null,
        github.lastSyncError ? h('span', { className: ERR }, github.lastSyncError) : null,
      ),
    ),
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    listSection({
      h, hook: 'github-repos',
      title: 'Repositories',
      hint: 'One entry per GitHub repository. Link work projects to them under Projects & Iterations. A repository token overrides the default token.',
      rows: repoRows, addLabel: 'Add repository',
      onAdd: () => setDraft(blankRepo()),
      empty: 'No repositories yet; click "Add repository".',
    }),
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit repository: ${draft.name || draft.repo}` : 'Add repository',
      hint: 'Tokens and secrets are written to the server only and never shown again; leave them empty to keep the saved value.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveRepo() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
      fieldOf(h, 'Repository (owner/name)',
        h(TextField, { value: draft.repo, placeholder: 'acme/billing', onChange: e => setRepo('repo', e.target.value) })),
      fieldOf(h, 'Display name',
        h(TextField, { value: draft.name, placeholder: 'Billing service', onChange: e => setRepo('name', e.target.value) })),
      fieldOf(h, 'Base branch',
        h(TextField, { value: draft.baseBranch, placeholder: 'main', onChange: e => setRepo('baseBranch', e.target.value) })),
      fieldOf(h, 'Pull request mode',
        h(SelectField, { size: 'md', value: draft.prMode ?? 'draft', 'aria-label': 'Pull request mode', onChange: e => setRepo('prMode', e.target.value) },
          h('option', { value: 'draft' }, 'Draft (recommended): a human marks it ready'),
          h('option', { value: 'open' }, 'Open: ready for review immediately')),
        'Agents open the PR; a human merges it. The control plane never merges.'),
      fieldOf(h, 'E2E workflow name',
        h(TextField, { value: draft.e2eWorkflow, placeholder: 'e2e-test', onChange: e => setRepo('e2eWorkflow', e.target.value) }),
        'The GitHub Actions workflow whose result counts as the Test-Env E2E gate for the Human Gate.'),
      fieldOf(h, 'Repository token (write-only)',
        h('div', { className: ROW },
          h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'Repository token', value: draft.token, placeholder: draft.tokenSet ? '••••••••  (leave empty to keep)' : 'empty = use the default token', onChange: e => setRepo('token', e.target.value) }),
          draft.tokenSet ? h(ChipField, { variant: 'gray', 'data-token-set': '' }, 'token set') : null,
          draft.tokenSet === true && draft.id ? h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void clearRepoToken(), 'data-clear-repo-token': '' }, 'Clear') : null,
        ),
        'Needs contents + pull requests + actions (read); no merge or admin permission.'),
      h('div', { className: 'flex min-w-0 flex-col gap-3 rounded-lg border border-separator-border p-3', 'data-section': 'test-deploy' },
        h('div', { className: SECTION_TITLE }, 'TEST deployment (TEST only)'),
        h('div', { className: ROW },
          h(ChipField, { variant: 'gray', 'data-deploy-env': '' }, 'Environment: test'),
          h('span', { className: HINT }, 'Fixed. There is no way to point this at production.'),
        ),
        h('div', { className: 'rounded-md bg-status-yellow-background px-3 py-2 text-caption-1-regular text-status-yellow-text', 'data-production-warning': '' },
          'Production is always manual. The control plane only deploys the verified commit to the TEST environment; a human decides and performs any production release.'),
        fieldOf(h, 'Mode',
          h(SelectField, { size: 'md', value: draft.testDeploy.mode ?? 'off', 'aria-label': 'TEST deployment mode', onChange: e => setDeploy('mode', e.target.value) },
            DEPLOY_MODES.map(([id, text]) => h('option', { key: id, value: id }, text)))),
        draft.testDeploy.mode === 'workflow_dispatch'
          ? [
            fieldOf(h, 'Workflow file', h(TextField, { key: 'wf', value: draft.testDeploy.workflow, placeholder: 'deploy-test.yml', onChange: e => setDeploy('workflow', e.target.value) })),
            fieldOf(h, 'Ref (branch or tag)', h(TextField, { key: 'ref', value: draft.testDeploy.ref, placeholder: 'defaults to the card head commit', onChange: e => setDeploy('ref', e.target.value) })),
          ]
          : null,
        draft.testDeploy.mode === 'webhook'
          ? [
            fieldOf(h, 'Webhook URL', h(TextField, { key: 'url', value: draft.testDeploy.webhookUrl, placeholder: 'https://deploy.example.com/test', onChange: e => setDeploy('webhookUrl', e.target.value) })),
            fieldOf(h, 'Webhook secret (write-only)',
              h('div', { key: 'sec', className: ROW },
                h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'TEST deploy webhook secret', value: draft.testDeploy.webhookSecret, placeholder: draft.testDeploy.webhookSecretSet ? '••••••••  (leave empty to keep)' : 'signing secret', onChange: e => setDeploy('webhookSecret', e.target.value) }),
                draft.testDeploy.webhookSecretSet ? h(ChipField, { variant: 'gray' }, 'secret set') : null,
              ),
              'To revoke it, switch the mode to Off or enter a replacement.'),
          ]
          : null,
      ),
    ),
  )
}

/* ── Human alerts ───────────────────────────────────────────────────────────── */

const ALERT_KIND_OPTIONS = [
  ['waiting_for_human', 'Waiting for Human'],
  ['blocked', 'Blocked'],
  ['circuit_breaker', 'Circuit breaker'],
  ['escalation', 'Escalation'],
  ['notice', 'Notice (opt-in)'],
]
const PAGING_DEFAULT = ['waiting_for_human', 'blocked', 'circuit_breaker', 'escalation']

export function AlertsPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, TextField, ChipField, CheckField, SelectField, SwitchToggle, SideDrawer, React } = client()
  const alerts = config.alerts ?? {}
  const endpoints = alerts.endpoints ?? []
  const [enabled, setEnabled] = React.useState(alerts.enabled === true)
  const [baseUrl, setBaseUrl] = React.useState(alerts.baseUrl ?? '')
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const run = async work => {
    setBusy(true); setError(null); setNote(null)
    try { await work() } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  const saveSettings = () => run(async () => {
    await api('/alerts/save', { alerts: { enabled, baseUrl: baseUrl.trim() } })
    setNote('Saved'); toast('Saved'); await onChanged()
  })
  const blank = () => ({ id: '', name: '', url: '', urlSet: false, urlHint: '', secret: '', secretSet: false, format: 'slack', kinds: [...PAGING_DEFAULT], enabled: true })
  const set = (key, value) => setDraft({ ...draft, [key]: value })
  const toggleKind = kind => set('kinds', draft.kinds.includes(kind) ? draft.kinds.filter(item => item !== kind) : [...draft.kinds, kind])
  const payloadOf = extra => {
    const { urlSet, urlHint, secretSet, ...rest } = draft
    return { ...rest, ...extra }
  }
  const saveEndpoint = () => run(async () => {
    if (draft.name.trim() === '') throw new Error('Give the endpoint a name')
    if (draft.url.trim() === '' && draft.urlSet !== true) throw new Error('Enter the webhook URL')
    await api('/alerts/endpoint/save', { endpoint: payloadOf({ name: draft.name.trim() }) })
    setDraft(null); setNote('Saved'); toast('Saved'); await onChanged()
  })
  const clearUrl = async () => {
    if (!(await confirmDialog('Clear the saved webhook URL of this endpoint? It stops receiving alerts until you enter a new one.', { title: 'Clear webhook URL', danger: true, okText: 'Clear' }))) return
    await run(async () => {
      await api('/alerts/endpoint/save', { endpoint: payloadOf({ url: '', clearUrl: true }) })
      setDraft({ ...draft, url: '', urlSet: false, urlHint: '' })
      setNote('Webhook URL cleared'); await onChanged()
    })
  }
  const remove = async endpoint => {
    if (!(await confirmDialog(`Delete alert endpoint "${endpoint.name}"?`, { title: 'Delete endpoint', danger: true, okText: 'Delete' }))) return
    await run(async () => { await api('/alerts/endpoint/delete', { id: endpoint.id }); await onChanged() })
  }
  const test = endpoint => run(async () => {
    try {
      const out = await api('/alerts/test', { id: endpoint.id })
      const result = out.result ?? {}
      setNote(result.ok === false ? `Test alert failed: ${result.error ?? 'check the webhook URL'}` : `Test alert sent to "${endpoint.name}"`)
    } catch (cause) {
      const detail = cause?.payload?.result?.error
      throw new Error(detail !== undefined ? `Test alert failed: ${detail}` : errorText(cause))
    }
    await onChanged()
  })
  const kindLabel = kind => (ALERT_KIND_OPTIONS.find(([id]) => id === kind) ?? [kind, kind])[1]

  const rows = endpoints.map(endpoint => h('div', { className: LISTROW, key: endpoint.id, 'data-alert-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('span', { className: 'min-w-0 truncate' }, endpoint.name),
        h(ChipField, { variant: 'gray' }, endpoint.format === 'generic' ? 'Generic webhook' : 'Slack'),
        endpoint.enabled === false ? h('span', { className: HINT }, 'Disabled') : null,
        endpoint.urlSet ? null : h('span', { className: ERR }, 'URL missing'),
      ),
      h('div', { className: HINT }, `URL ${endpoint.urlHint || '(not set)'} · ${(endpoint.kinds ?? []).map(kindLabel).join(' / ') || 'no kinds'}${endpoint.format === 'generic' ? (endpoint.secretSet ? ' · signed' : ' · unsigned') : ''}`),
    ),
    h('div', { className: LISTROW_ACTIONS },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void test(endpoint), 'data-alert-test': '' }, 'Send test alert'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...blank(), ...endpoint, url: '', secret: '' }) }, 'Edit'),
      h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(endpoint), 'data-danger': '1' }, 'Delete'),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'integrations-alerts' },
    h('div', { className: SECTION, 'data-section': 'alerts' },
      h('div', { className: C1 },
        h('div', { className: SECTION_TITLE }, 'Human alerts'),
        h('div', { className: DESC }, 'A short message to a person when a card needs them: Waiting for Human (the Human Gate), Blocked, Circuit breaker (retry budget spent) and Escalation. Agents never page anyone; only the control plane does.'),
      ),
      h(SwitchToggle, { checked: enabled, label: 'Send human alerts', onChange: e => setEnabled(e.target.checked) }),
      fieldOf(h, 'Board base URL',
        h(TextField, { value: baseUrl, placeholder: 'https://studio.example.com', onChange: e => setBaseUrl(e.target.value) }),
        'Used to put a link to the card in each alert.'),
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveSettings(), 'data-alerts-save': '' }, busy ? 'Saving…' : 'Save'),
      ),
    ),
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    listSection({
      h, hook: 'alert-endpoints',
      title: 'Alert endpoints',
      hint: 'A webhook URL is a secret: it is stored on the server and shown only as a hint.',
      rows, addLabel: 'Add endpoint',
      onAdd: () => setDraft(blank()),
      empty: 'No endpoints yet; click "Add endpoint".',
    }),
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit endpoint: ${draft.name}` : 'Add alert endpoint',
      hint: 'The URL and signing secret are written to the server only and never shown again; leave them empty to keep the saved values.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveEndpoint() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
      fieldOf(h, 'Name', h(TextField, { value: draft.name, placeholder: 'On-call Slack', onChange: e => set('name', e.target.value) })),
      fieldOf(h, 'Format',
        h(SelectField, { size: 'md', value: draft.format, 'aria-label': 'Alert format', onChange: e => set('format', e.target.value) },
          h('option', { value: 'slack' }, 'Slack incoming webhook'),
          h('option', { value: 'generic' }, 'Generic JSON webhook'))),
      fieldOf(h, 'Webhook URL (write-only)',
        h('div', { className: ROW },
          h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'Alert webhook URL', value: draft.url, placeholder: draft.urlSet ? (draft.urlHint || 'saved') + '  (leave empty to keep)' : 'https://hooks.slack.com/services/…', onChange: e => set('url', e.target.value) }),
          draft.urlSet ? h(ChipField, { variant: 'gray' }, draft.urlHint || 'URL set') : null,
          draft.urlSet && draft.id ? h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void clearUrl(), 'data-clear-alert-url': '' }, 'Clear') : null,
        )),
      draft.format === 'generic'
        ? fieldOf(h, 'Signing secret (write-only)',
          h('div', { className: ROW },
            h(TextField, { type: 'password', autoComplete: 'new-password', 'aria-label': 'Alert signing secret', value: draft.secret, placeholder: draft.secretSet ? '••••••••  (leave empty to keep)' : 'optional', onChange: e => set('secret', e.target.value) }),
            draft.secretSet ? h(ChipField, { variant: 'gray' }, 'secret set') : null),
          'When set, each request carries an X-Studio-Signature-256 header (sha256 HMAC of the body).')
        : null,
      fieldOf(h, 'Send these alerts',
        h('div', { className: 'flex min-w-0 flex-col gap-2' },
          ALERT_KIND_OPTIONS.map(([kind, text]) => h(CheckField, { key: kind, checked: draft.kinds.includes(kind), onChange: () => toggleKind(kind) }, text))),
        'Notice is opt-in: low-urgency information, off unless you tick it.'),
      h(SwitchToggle, { checked: draft.enabled !== false, label: 'Enabled', onChange: e => set('enabled', e.target.checked) }),
    ),
  )
}

/* ── Regulated projects (PHI) ───────────────────────────────────────────────── */

export function RegulatedPanel({ config, onChanged }) {
  const { h, api, toast, TextField, React } = client()
  const regulated = config.regulated ?? {}
  const [url, setUrl] = React.useState(regulated.presidioUrl ?? 'http://127.0.0.1:5002/screen')
  const [timeoutMs, setTimeoutMs] = React.useState(String(regulated.timeoutMs ?? 4000))
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const flagged = (config.projects ?? []).filter(project => project.project_regulated === true)
  const save = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      await api('/regulated/save', { presidioUrl: url.trim(), timeoutMs: Number(timeoutMs) || 4000 })
      setNote('Saved'); toast('Saved'); await onChanged()
    } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  return h('div', { className: PANE, 'data-panel': 'integrations-regulated' },
    h('div', { className: SECTION, 'data-section': 'regulated' },
      h('div', { className: C1 },
        h('div', { className: SECTION_TITLE }, 'Regulated projects (PHI)'),
        h('div', { className: DESC }, 'PHI screening is OFF by default. It runs only once, at intake, for projects flagged "Regulated project" under Projects & Iterations; ordinary software and marketing work is never screened. If the screen is unreachable for a flagged project, the card is not created.'),
      ),
      fieldOf(h, 'Presidio screen URL (loopback only)',
        h(TextField, { value: url, placeholder: 'http://127.0.0.1:5002/screen', onChange: e => setUrl(e.target.value) }),
        'Only 127.0.0.1, localhost or ::1 is accepted; anything else resets to the default so PHI never leaves this machine.'),
      fieldOf(h, 'Timeout (ms)',
        h(TextField, { style: { width: 120 }, inputMode: 'numeric', value: timeoutMs, onChange: e => setTimeoutMs(e.target.value) }),
        '500 – 15000.'),
      h('div', { className: HINT, 'data-regulated-projects': '' }, flagged.length === 0
        ? 'No project is flagged as regulated.'
        : `Regulated projects: ${flagged.map(project => project.name || project.id).join(', ')}`),
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save(), 'data-regulated-save': '' }, busy ? 'Saving…' : 'Save'),
      ),
      note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
      error !== null ? h('div', { className: ERR, role: 'alert' }, error) : null,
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

  const toggleSkill = async skill => {
    setBusy(true); setError(null); setNote(null)
    try {
      await api('/skills/save', { skill: {
        name: skill.name, description: skill.description, whenToUse: skill.whenToUse, tags: skill.tags ?? [],
        content: skill.content, enabled: skill.enabled === false, projects: skill.projects ?? [],
      } })
      await load(); await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  /* Each skill is a disclosure row: the summary line carries name, enabled switch and project scope; the rest stays folded until asked for. */
  const rows = skills.map(skill => {
    const info = skillSummary(skill)
    const usage = skill.usage
    return h(Disclosure, {
      key: skill.name, id: `skill:${skill.name}`, className: 'border-b border-separator-border py-3 last:border-b-0 last:pb-0', 'data-skill-row': '',
      summary: [
        h('code', { key: 'name', className: 'font-mono text-caption-1-regular text-text-primary' }, skill.name),
        h(ChipField, { key: 'scope', variant: 'gray', title: info.projects.length === 0 ? 'Injected into every dispatch' : 'Injected only into dispatches of these projects' }, info.projects.length === 0 ? 'Global' : `Projects: ${info.projects.join(', ')}`),
        info.enabled ? null : h('span', { key: 'off', className: HINT }, 'Draft / disabled'),
        onDisk.includes(skill.name) ? null : h('span', { key: 'disk', className: ERR }, 'Not on disk'),
      ],
      actions: h(SwitchToggle, { checked: info.enabled, 'aria-label': `Enable skill ${skill.name}`, disabled: busy, onChange: () => void toggleSkill(skill) }),
    },
      h('div', { className: 'flex min-w-0 flex-col gap-1' },
        h('div', { className: HINT }, skill.description),
        skill.whenToUse ? h('div', { className: HINT }, `When to use: ${skill.whenToUse}`) : null,
        (skill.tags ?? []).length > 0 ? h('div', { className: 'flex flex-wrap items-center gap-1' }, h('span', { className: HINT }, 'Tags:'), (skill.tags ?? []).map(tag => h(ChipField, { variant: 'gray', key: tag }, tag))) : null,
        h('div', { className: HINT }, (() => {
          if (usage === null || usage === undefined || usage.cards === 0) return 'Not used yet (Experts with it have not picked up a card)'
          return `Used on ${usage.cards} cards (${usage.done} done)${usage.rework > 0 ? `, ${usage.rework} of them sent back (${usage.reworkRate}%)` : ', no rework'}`
        })()),
        users(skill.name).length > 0
          ? h('div', { className: HINT }, `Experts using it: ${users(skill.name).map(expert => `${expert.name}`).join(', ')}`)
          : h('div', { className: DESC }, 'No Expert has this Skill yet')),
      h('div', { className: LISTROW_ACTIONS },
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => { setNote(null); setDraft({ ...skill, editing: true, tags: (skill.tags ?? []).join(', '), projects: (skill.projects ?? []).join(', ') }) } }, 'Edit'),
        h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(skill), 'data-danger': '1' }, 'Delete'),
      ))
  })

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
              placeholder: 'github-pr-review',
              onChange: e => set('name', e.target.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-')),
            }),
          ),
          h('div', { className: C1, style: { flex: 2 } },
            h('div', { className: LABEL }, 'When to use (one line; the model decides from this whether to load it)'),
            h(TextField, { value: draft.description, placeholder: 'When reviewing a GitHub pull request: how to read the diff and how to leave comments', onChange: e => set('description', e.target.value) }),
          ),
        ),
        h('div', { className: 'flex min-w-0 items-start gap-2' },
          h('div', { className: C1, style: { flex: 2 } },
            h('div', { className: LABEL }, 'Extra trigger conditions (optional)'),
            h(TextField, { value: draft.whenToUse, placeholder: 'When @Dev is mentioned with a pull request link', onChange: e => set('whenToUse', e.target.value) }),
          ),
          h('div', { className: C1, style: { flex: 1 } },
            h('div', { className: LABEL }, 'Tags (comma separated)'),
            h(TextField, { value: draft.tags, placeholder: 'github, review', onChange: e => set('tags', e.target.value) }),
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
