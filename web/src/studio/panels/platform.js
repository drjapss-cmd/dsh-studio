/* Settings panels lifted out of client.src.js; shared handles come from the studio context.
 *
 * 面板内部已经全部换成 BoardUI（Tailwind v4 token + 4px 档位），不再用手写类：
 *   - 分区 = 卡片：rounded-xl + border-separator-border + bg-background-primary-default + p-4
 *   - 小节标题 text-title-2-semibold、说明 text-caption-1-regular text-text-tertiary
 *   - 行 = 分隔线（1px + 末行去掉），动作用 BoardUI Button，状态用 Chip
 *   - 空态用 boardui/empty-state；列表分区不再走共享 Editor（旧的 panel 那套）
 *
 * 最外层容器是纯 Tailwind（设置页外壳已迁 BoardUI），不再借旧的 panel 类过渡。
 * 免得分区卡片外面再套一层卡片边框。
 */
/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'flex min-w-0 flex-wrap items-start gap-2' // ×4
const C2 = 'flex min-w-0 flex-col gap-1' // ×5

import { PROJECT_STATUS_LABEL, ITERATION_STATUS_LABEL } from '../labels.js'
import { fromDateInput } from '../roster.js'
import { fmtTime } from '../format.js'
import { client } from '../context.js'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'

const PANE = 'flex min-w-0 flex-col gap-3'
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
/* 区块标题以前和页面标题同为 20px：两级一样大，读者分不出层级。现在与其它页的 PANEL_HEAD 同一档。 */
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const DESC = 'text-caption-1-regular text-text-tertiary'
const FIELD = C2
const LABEL = 'text-caption-1-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const OK = 'text-caption-1-regular text-state-success-text'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const ROW_END = 'flex min-w-0 flex-wrap items-center justify-end gap-2'
const GRID2 = 'grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2'
const LISTROW = 'flex min-w-0 items-start justify-between gap-3 border-b border-separator-border py-3 last:border-b-0 last:pb-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'
const LISTROW_TITLE = 'flex flex-wrap items-center gap-2 text-body-2-medium text-text-primary'
const LISTROW_ACTIONS = 'flex shrink-0 flex-wrap items-center gap-2'
const DIVIDER = 'flex min-w-0 flex-col gap-2 border-t border-separator-border pt-3'

function listSection({ h, title, hint, addLabel, onAdd, rows, empty, hook, extra }) {
  return h('div', { className: SECTION, 'data-section': hook },
    h('div', { className: SECTION_HEAD },
      h('div', { className: C2 },
        h('div', { className: SECTION_TITLE }, title),
        hint === undefined || hint === null ? null : h('div', { className: DESC }, hint),
      ),
      extra === undefined || extra === null ? null : extra,
      h(Button, { variant: 'secondary', size: 'sm', onClick: onAdd }, addLabel ?? 'Add'),
    ),
    rows.length === 0
      ? h(EmptyState, { title: empty ?? 'Nothing here yet.' })
      : h('div', { className: 'flex min-w-0 flex-col' }, rows),
  )
}

function fieldOf(h, label, control, hint) {
  return h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    control,
    hint === undefined || hint === null ? null : h('div', { className: HINT }, hint),
  )
}

export function LdapPanel({ config, onChanged }) {
  const { h, api, toast, TextField, CheckField, SwitchToggle, SelectField , React } = client()
  const ldap = config.ldap ?? {}
  const [draft, setDraft] = React.useState({
    enabled: ldap.enabled === true,
    url: ldap.url ?? 'ldap://localhost:389',
    baseDN: ldap.baseDN ?? 'DC=LYF,DC=COM',
    bindDN: ldap.bindDN ?? 'cn=root',
    bindPassword: '',
    userFilter: ldap.userFilter ?? '(|(sAMAccountName={user})(uid={user})(mail={user}))',
    nameAttr: ldap.nameAttr ?? 'displayName',
    mailAttr: ldap.mailAttr ?? 'mail',
    deptAttr: ldap.deptAttr ?? 'department',
    defaultRole: ldap.defaultRole ?? 'member',
    requireLogin: ldap.requireLogin === true,
    timeoutMs: String(ldap.timeoutMs ?? 6000),
  })
  const [busy, setBusy] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [steps, setSteps] = React.useState([])
  const localAuth = config.localAuth ?? {}
  const [oldPw, setOldPw] = React.useState('')
  const [newPw, setNewPw] = React.useState('')
  const [pwBusy, setPwBusy] = React.useState(false)
  const [pwNote, setPwNote] = React.useState(null)
  const [pwError, setPwError] = React.useState(null)
  const changePassword = async () => {
    setPwBusy(true); setPwNote(null); setPwError(null)
    try {
      await api('/auth/password', { username: localAuth.username, currentPassword: oldPw, newPassword: newPw })
      setOldPw(''); setNewPw('')
      setPwNote('Password updated; all old sessions are now invalid, please sign in again if you are signed in')
      onChanged()
    } catch (cause) {
      setPwError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPwBusy(false)
    }
  }
  const patch = next => setDraft(current => ({ ...current, ...next }))

  const test = async () => {
    setTesting(true); setNote(null); setError(null); setSteps([])
    try {
      const payload = await api('/auth/ldap/test', {
        ldap: {
          url: draft.url, baseDN: draft.baseDN, bindDN: draft.bindDN, userFilter: draft.userFilter,
          nameAttr: draft.nameAttr, mailAttr: draft.mailAttr, deptAttr: draft.deptAttr,
          timeoutMs: Number(draft.timeoutMs),
        },
        bindPassword: draft.bindPassword,
      })
      setSteps(payload.steps ?? [])
      setNote(payload.message ?? 'Connection OK'); toast(payload.message ?? 'Connection OK', payload.ok === false ? 'error' : 'success')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message)
    } finally {
      setTesting(false)
    }
  }

  /* 撤销已保存的服务账号密码：密码只能写不能清的话，泄漏时界面撤不掉。
     单独走一次 /config（clearBindPassword），不并进上面的 save —— 免得「点保存」顺手把密码清了。 */
  const clearBindPassword = async () => {
    if (!(await confirmDialog('Clear the saved service account password? LDAP sign-in will fail until you enter a new one.', { title: 'Clear service account password', danger: true, okText: 'Clear' }))) return
    setBusy(true); setNote(null); setError(null)
    try {
      await api('/config', { ldap: { clearBindPassword: true } })
      patch({ bindPassword: '' })
      setNote('Service account password cleared: enter a new one and save to restore')
      await onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      const body = {
        ldap: {
          enabled: draft.enabled,
          url: draft.url.trim(),
          baseDN: draft.baseDN.trim(),
          bindDN: draft.bindDN.trim(),
          userFilter: draft.userFilter.trim(),
          nameAttr: draft.nameAttr.trim(),
          mailAttr: draft.mailAttr.trim(),
          deptAttr: draft.deptAttr.trim(),
          defaultRole: draft.defaultRole,
          requireLogin: draft.requireLogin,
          timeoutMs: Number(draft.timeoutMs) || 6000,
        },
      }
      if (draft.bindPassword.trim() !== '') body.ldap.bindPassword = draft.bindPassword.trim()
      await api('/config', body)
      patch({ bindPassword: '' })
      setNote(draft.bindPassword.trim() === '' ? 'Saved (service account password unchanged)' : 'Saved; the service account password was written to the secrets file')
      await onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: PANE, 'data-panel': 'platform-ldap' },
    h('div', { className: SECTION, 'data-section': 'ldap' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C2 },
          h('div', { className: SECTION_TITLE }, 'Unified sign-in (LDAP)'),
          h('div', { className: DESC }, ldap.bindPasswordSet === true ? 'Service account password saved' : 'Service account password not saved yet'),
        ),
      ),
      h('div', { className: HINT },
        'When enabled, a sign-in box appears in the header: sign in with a directory account, and the username is recorded in config.users (a record is created on first sign-in, afterwards only the last sign-in is updated); write actions and audit logs are attributed to this name.'),
      h(SwitchToggle, {
        checked: draft.enabled,
        label: 'Enable LDAP sign-in',
        onChange: event => patch({ enabled: event.target.checked }),
      }),
      h(CheckField, {
        checked: draft.requireLogin,
        onChange: event => patch({ requireLogin: event.target.checked }),
      }, 'Sign-in required to use (leave unchecked to configure first and enable later)'),
      h('div', { className: C1 },
        h('div', { className: FIELD, style: { flex: 2 } },
          h('div', { className: LABEL }, 'Server URL'),
          h(TextField, { value: draft.url, placeholder: 'ldap://host:389', onChange: event => patch({ url: event.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: '0 0 110px' } },
          h('div', { className: LABEL }, 'Timeout (ms)'),
          h(TextField, { value: draft.timeoutMs, onChange: event => patch({ timeoutMs: event.target.value }) }),
        ),
      ),
      h('div', { className: C1 },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'BASE DN'),
          h(TextField, { value: draft.baseDN, placeholder: 'DC=LYF,DC=COM', onChange: event => patch({ baseDN: event.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Service account DN'),
          h(TextField, { value: draft.bindDN, placeholder: 'cn=root', onChange: event => patch({ bindDN: event.target.value }) }),
        ),
      ),
      h('div', { className: C1 },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, ldap.bindPasswordSet === true ? 'Service account password (empty = unchanged)' : 'Service account password'),
          h(TextField, {
            type: 'password', value: draft.bindPassword,
            placeholder: ldap.bindPasswordSet === true ? 'Saved; leave empty to keep unchanged' : 'Written once to the secrets file',
            onChange: event => patch({ bindPassword: event.target.value }),
          }),
          ldap.bindPasswordSet === true
            ? h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
              h(Button, {
                variant: 'secondary', size: 'sm', 'data-clear-bind-password': '', disabled: busy,
                onClick: () => void clearBindPassword(),
              }, 'Clear saved password'))
            : null,
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'User filter ({user} is replaced)'),
          h(TextField, { value: draft.userFilter, onChange: event => patch({ userFilter: event.target.value }) }),
        ),
      ),
      h('div', { className: C1 },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Display name attribute'),
          h(TextField, { value: draft.nameAttr, onChange: event => patch({ nameAttr: event.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Email attribute'),
          h(TextField, { value: draft.mailAttr, onChange: event => patch({ mailAttr: event.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Department attribute'),
          h(TextField, { value: draft.deptAttr, onChange: event => patch({ deptAttr: event.target.value }) }),
        ),
      ),
      /* 这个值以前只在保存载荷里带着、界面上没有输入框，而且全仓库没人读（2026-12-01 配置扫描）。 */
      h('div', { className: C1, 'data-ldap-default-role': '' },
        h('div', { className: FIELD, style: { flex: '0 0 220px' } },
          h('div', { className: LABEL }, 'Default role (applies when member permissions are on)'),
          h(SelectField, {
            'aria-label': 'Default role for first LDAP sign-in',
            value: draft.defaultRole ?? 'member',
            onChange: event => patch({ defaultRole: event.target.value }),
          }, [['viewer', 'Read-only'], ['member', 'Member'], ['admin', 'Admin']].map(([id, label]) => h('option', { key: id, value: id }, label))),
        ),
        h('div', { className: HINT, style: { flex: 1 } },
          'On first sign-in, an LDAP user is automatically added to the member list under "Settings → Permissions & audit" with this role; users already on the list are not changed.'),
      ),
      h('div', { className: ROW },
        h(Button, { variant: 'secondary', size: 'sm', disabled: testing, onClick: () => void test() }, testing ? 'Testing…' : 'Test connection'),
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save'),
      ),
      steps.length === 0 ? null : h('div', { className: C2 },
        steps.map((step, index) => h('div', { key: `ldap-step-${index}`, className: step.ok === true ? OK : ERR, 'data-ok': step.ok === true ? '1' : '0' },
          `${step.ok === true ? 'Success' : 'Failed'} · ${step.name}: ${step.message}${step.ms > 0 ? ` (${step.ms}ms)` : ''}`)),
      ),
      note === null ? null : h('div', { className: OK, role: 'status' }, note),
      error === null ? null : h('div', { className: ERR, role: 'alert' }, error),
      h('div', { className: HINT },
        'Requires the system ldapsearch (apt-get install ldap-utils). The password is written only to secrets.json (0600) and never to state, exports, or logs.'),
    ),
    h('div', { className: SECTION, 'data-section': 'local-admin' },
      h('div', { className: SECTION_TITLE }, 'Local super admin account'),
      h('div', { className: HINT },
        `Account: ${localAuth.username ?? 'admin'} · ${localAuth.hasPassword === true ? 'own password set' : 'still using the default password admin'}. When LDAP is not enabled the platform runs as this identity by default and no sign-in is needed; once LDAP is enabled it can still be used as a fallback sign-in.`),
      h('div', { className: 'flex min-w-0 flex-wrap items-end gap-2' },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Current password'),
          h(TextField, { type: 'password', value: oldPw, onChange: event => setOldPw(event.target.value) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'New password (at least 8 characters)'),
          h(TextField, { type: 'password', value: newPw, onChange: event => setNewPw(event.target.value) }),
        ),
        h(Button, {
          variant: 'secondary', size: 'sm',
          disabled: pwBusy || oldPw === '' || newPw.length < 8,
          onClick: () => void changePassword(),
        }, pwBusy ? 'Submitting…' : 'Change password'),
      ),
      pwNote === null ? null : h('div', { className: OK, role: 'status' }, pwNote),
      pwError === null ? null : h('div', { className: ERR, role: 'alert' }, pwError),
    ),
    h('div', { className: SECTION, 'data-section': 'logged-in-users' },
      h('div', { className: SECTION_TITLE }, `People who have signed in (${(config.users ?? []).length})`),
      (config.users ?? []).length === 0
        ? h(EmptyState, { title: 'Nobody has signed in with LDAP yet.' })
        : h('div', { className: 'flex min-w-0 flex-col' }, (config.users ?? []).slice(0, 20).map(user => h('div', {
          key: user.id,
          className: 'flex min-w-0 flex-col gap-1 border-b border-separator-border py-2 last:border-b-0 last:pb-0 md:flex-row md:items-baseline md:gap-3',
          'data-user-row': '',
        },
          h('div', { className: 'shrink-0 text-body-2-medium text-text-primary' }, user.name),
          h('div', { className: HINT }, `${user.id} · ${user.dept === '' ? '(no department)' : user.dept} · ${user.loginCount} sign-ins · last ${fmtTime(user.lastLoginAt)}`),
        ))),
    ),
  )
}

export function CostsPanel({ config, onChanged, suggestModels }) {
  const { h, api, TextField , React } = client()
  const costs = config.costs ?? {}
  const [runs, setRuns] = React.useState(String(costs.budgetRuns ?? 500))
  const [hours, setHours] = React.useState(String(costs.budgetHours ?? 80))
  const [warnAt, setWarnAt] = React.useState(String(costs.warnAt ?? 80))
  /* 单价按**字符串草稿**存：以前 onChange 里直接 Number() 回写，输「0.5」时第二个字符打不出来
     （"0." → Number=0 → 值被改写成 "0"）。只在保存时才转数字。 */
  const [prices, setPrices] = React.useState(() => (Array.isArray(costs.prices)
    ? costs.prices.map(item => ({
      model: String(item.model ?? ''),
      input: item.input === undefined || item.input === null ? '' : String(item.input),
      output: item.output === undefined || item.output === null ? '' : String(item.output),
      cacheRead: item.cacheRead === undefined || item.cacheRead === null ? '' : String(item.cacheRead),
      cacheWrite: item.cacheWrite === undefined || item.cacheWrite === null ? '' : String(item.cacheWrite),
    }))
    : []))
  const [suggested, setSuggested] = React.useState(0)
  // 效能页的「补价目」把「算不出钱的模型」带过来：缺哪行补哪行，已有的不重复加。
  // 补进来的行单价是 0，必须人真填了再保存——0 元的价目会让报表看起来「很便宜」，比未知更糟。
  React.useEffect(() => {
    const wanted = (Array.isArray(suggestModels) ? suggestModels : [])
      .map(name => String(name ?? '').trim())
      .filter(name => name !== '')
    if (wanted.length === 0) return
    const have = new Set((Array.isArray(costs.prices) ? costs.prices : []).map(item => String(item.model ?? '').trim()))
    const missing = wanted.filter(name => !have.has(name))
    setSuggested(missing.length)
    if (missing.length === 0) return
    setPrices(list => {
      const current = new Set(list.map(item => String(item.model ?? '').trim()))
      const todo = missing.filter(name => !current.has(name))
      return todo.length === 0 ? list : [...list, ...todo.map(name => ({ model: name, input: '', output: '', cacheRead: '', cacheWrite: '' }))]
    })
  }, [suggestModels])
  const setPrice = (index, key, value) => setPrices(list => list.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  const savePrices = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      /* 只在保存时转数字：写了但不是数字（比如「1.2.3」）要报出来，别静默变成 0（0 元比未知更糟）。 */
      const toPrice = (value, label) => {
        const text = String(value ?? '').trim()
        if (text === '') return 0
        const number = Number(text)
        if (!Number.isFinite(number) || number < 0) throw new Error(`${label} is not a valid unit price: "${text}"`)
        return number
      }
      const cleaned = prices
        .filter(item => String(item.model ?? '').trim() !== '')
        .map((item, index) => ({
          model: String(item.model).trim(),
          input: toPrice(item.input, `Row ${index + 1} input price`),
          output: toPrice(item.output, `Row ${index + 1} output price`),
          cacheRead: toPrice(item.cacheRead, `Row ${index + 1} cache read price`),
          cacheWrite: toPrice(item.cacheWrite, `Row ${index + 1} cache write price`),
        }))
      await api('/config', {
        costs: {
          budgetRuns: Number(costs.budgetRuns ?? 500),
          budgetHours: Number(costs.budgetHours ?? 80),
          warnAt: Number(costs.warnAt ?? 80),
          prices: cleaned,
        },
      })
      setPrices(cleaned)
      setNote('Saved: price list, ' + cleaned.length + ' rows')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const save = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      const runValue = Number(runs)
      const hourValue = Number(hours)
      const warnValue = Number(warnAt)
      if (!Number.isFinite(runValue) || runValue <= 0) throw new Error('Budget run count must be a positive integer')
      if (!Number.isFinite(hourValue) || hourValue <= 0) throw new Error('Budget hours must be a positive integer')
      await api('/config', {
        costs: {
          budgetRuns: Math.round(runValue),
          budgetHours: Math.round(hourValue),
          warnAt: Number.isFinite(warnValue) ? Math.min(100, Math.max(10, Math.round(warnValue))) : 80,
          // 保存预算时必须把价目表带上，否则 sanitizeCosts 会把它当空数组清掉
          prices,
        },
      })
      setNote('Saved: budget')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  return h('div', { className: PANE, 'data-panel': 'platform-costs' },
    h('div', { className: SECTION, 'data-section': 'budget' },
      h('div', { className: SECTION_TITLE }, 'Cost budget'),
      h('div', { className: GRID2 },
        fieldOf(h, 'Monthly dispatch limit',
          h(TextField, { value: runs, onChange: event => setRuns(event.target.value) })),
        fieldOf(h, 'Monthly machine-hours limit (hours)',
          h(TextField, { value: hours, onChange: event => setHours(event.target.value) })),
        fieldOf(h, 'Warning threshold (percent)',
          h(TextField, { value: warnAt, onChange: event => setWarnAt(event.target.value) })),
      ),
      h('div', { className: HINT }, 'The Insights page "AI run cost" reads studio-* logs to count tokens; to show money, configure prices in config.costs.prices (unit: CNY / million tokens, see docs/manual.md for an example); models without a price are recorded as "unknown", not as 0.'),
      h('div', { className: DIVIDER },
        h('div', { className: LABEL }, 'Price list (CNY / million tokens)'),
        /* 四列都有：以前漏了「缓存写」，而且只有 placeholder 没标签，填进去 0 时看着像空行。 */
        prices.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 text-caption-2-medium text-text-tertiary', 'data-price-head': '' },
          h('span', { style: { flex: '2 1 180px' } }, 'Model id'),
          h('span', { style: { flex: '1 1 70px' } }, 'Input'),
          h('span', { style: { flex: '1 1 70px' } }, 'Output'),
          h('span', { style: { flex: '1 1 70px' } }, 'Cache read'),
          h('span', { style: { flex: '1 1 70px' } }, 'Cache write'),
          h('span', { style: { flex: '0 0 44px' } }, '')),
        suggested > 0
          ? h('div', { className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-separator-border bg-background-secondary-default p-2', 'data-suggested': String(suggested) },
            h('div', { className: HINT },
              `${suggested} models without a price were brought over from Insights: fill in the unit prices, then click "Save price list". A price left at 0 still counts as "unknown", not free.`))
          : null,
        prices.length === 0
          ? h(EmptyState, { title: 'Still empty: only tokens are counted, not money. Click "Add row" to enter prices for common models.' })
          : h('div', { className: 'flex min-w-0 flex-col gap-2' },
            prices.map((item, index) => h('div', { key: index, className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-price-row': '' },
              h(TextField, { style: { flex: '2 1 180px' }, placeholder: 'Model id (e.g. deepseek-chat)', 'aria-label': `Row ${index + 1} model id`, value: item.model ?? '', onChange: event => setPrice(index, 'model', event.target.value) }),
              /* 四列一起生成：输入 / 输出 / 缓存读 / 缓存写。值保持字符串，小数点能正常输入。 */
              ...[['input', 'Input'], ['output', 'Output'], ['cacheRead', 'Cache read'], ['cacheWrite', 'Cache write']].map(([key, label]) => h(TextField, {
                key,
                style: { flex: '1 1 70px' },
                placeholder: '0.00',
                inputMode: 'decimal',
                'aria-label': `Row ${index + 1} ${label} price (CNY / million tokens)`,
                value: item[key] ?? '',
                onChange: event => setPrice(index, key, event.target.value),
              })),
              h(Button, { variant: 'ghost', size: 'sm', 'aria-label': `Delete price row ${index + 1}`, onClick: () => setPrices(list => list.filter((_, i) => i !== index)) }, 'Delete'),
            )),
          ),
        h('div', { className: ROW_END },
          h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setPrices(list => [...list, { model: '', input: '', output: '', cacheRead: '', cacheWrite: '' }]) }, 'Add row'),
          h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void savePrices() }, busy ? 'Saving…' : 'Save price list'),
        ),
      ),
      h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save budget'),
      ),
      note === null ? null : h('div', { className: OK, role: 'status' }, note),
      error === null ? null : h('div', { className: ERR, role: 'alert' }, error),
    ),
  )
}

export function BusinessPanel({ config, onChanged }) {
  const { h, api, toast, confirmDialog, tipOf, TextField, SelectField, DateField, ChipField, CheckField, React } = client()
  const projects = config.projects ?? []
  /* GitHub repositories (Settings → GitHub): the multi-select and the per-service link both point here. */
  const repos = config.github?.projects ?? []
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [iter, setIter] = React.useState({ name: '', start: '', due: '', status: 'planned' })

  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null); setNote(null)
    try {
      await api('/projects/save', { project: { ...draft, project_regulated: draft.project_regulated === true, repos: Array.isArray(draft.repos) ? draft.repos : [], iterations: draft.iterations ?? [] } })
      setNote('Saved'); toast('Saved'); await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async project => {
    if (!(await confirmDialog(`Delete project "${project.name}"? Cards are kept but will no longer belong to any project.`, { title: 'Delete project', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/projects/delete', { id: project.id }); setDraft(null); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const addIteration = async project => {
    if (iter.name.trim() === '') return
    setBusy(true); setError(null)
    try {
      await api('/projects/iteration', {
        project: project.id, name: iter.name.trim(),
        start: fromDateInput(iter.start), due: fromDateInput(iter.due), status: iter.status,
      })
      setIter({ name: '', start: '', due: '', status: 'planned' })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const removeIteration = async (project, iteration) => {
    setBusy(true); setError(null)
    try { await api('/projects/iteration', { project: project.id, action: 'remove', iteration: iteration.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })
  const toggleRepo = id => setDraft({ ...draft, repos: (draft.repos ?? []).includes(id) ? draft.repos.filter(item => item !== id) : [...(draft.repos ?? []), id] })
  const setService = (index, key, value) => setDraft({
    ...draft,
    services: (draft.services ?? []).map((item, at) => (at === index ? { ...item, [key]: value } : item)),
  })
  const addService = () => setDraft({
    ...draft,
    services: [...(draft.services ?? []), { id: '', name: '', repoId: '', repoPath: '', baseBranch: draft.baseBranch || 'main', dependsOn: [] }],
  })
  const dropService = index => setDraft({ ...draft, services: (draft.services ?? []).filter((item, at) => at !== index) })
  const services = draft === null ? [] : (draft.services ?? [])
  // 服务依赖：只能选本项目里已经有 id 的其它服务（新建的服务要先保存一次才能被依赖）。
  const toggleDep = (index, depId) => setDraft({
    ...draft,
    services: (draft.services ?? []).map((item, at) => {
      if (at !== index) return item
      const current = Array.isArray(item.dependsOn) ? item.dependsOn : []
      return { ...item, dependsOn: current.includes(depId) ? current.filter(one => one !== depId) : [...current, depId] }
    }),
  })

  const rows = projects.map(project => h('div', { className: LISTROW, key: project.id, 'data-project-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE }, `${project.key ? `[${project.key}] ` : ''}${project.name}`),
      h('div', { className: HINT }, `Status ${PROJECT_STATUS_LABEL[project.status] ?? project.status}${project.lead ? ` · Owner ${project.lead}` : ''} · ${(config.projects ?? []).find(x => x.id === project.id)?.iterations?.length ?? 0} iterations · ${(project.services ?? []).length} services${(() => { const edges = (project.services ?? []).reduce((sum, one) => sum + (one.dependsOn ?? []).length, 0); return edges > 0 ? ` · ${edges} dependencies` : '' })()}${project.project_regulated === true ? ' · Regulated (PHI screen at intake)' : ''}${project.description ? ` · ${project.description}` : ''}`),
    ),
    h('div', { className: LISTROW_ACTIONS },
      tipOf('Edit project info, add iterations', h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...project }) }, 'Edit / Iterations')),
      tipOf('Delete this project (cards are kept)', h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(project), 'data-danger': '1' }, 'Delete')),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'platform-business' },
    listSection({
      h, hook: 'projects',
      title: 'Business projects (a project can hold many cards and many iterations)',
      hint: 'Projects are the top-level grouping of the board: cards belong to a project, iterations are cut within a project, the board can be filtered by project and iteration, and the Projects tab shows health data for each project.',
      rows, addLabel: 'Add project',
      onAdd: () => setDraft({ id: '', name: '', key: '', description: '', lead: '', status: 'active', repos: [], project_regulated: false, services: [], iterations: [] }),
      empty: 'No projects yet. A team running a single product can skip this and work directly on the board.',
    }),
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    draft === null ? null : h('div', { className: SECTION, 'data-section': 'project-form' },
      h('div', { className: SECTION_TITLE }, draft.id ? `Edit project: ${draft.name || draft.id}` : 'Add project'),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-3' },
        h('div', { className: FIELD, style: { flex: '0 0 110px' } },
          h('div', { className: LABEL }, 'Code'),
          h(TextField, { value: draft.key ?? '', placeholder: 'ORD', onChange: e => set('key', e.target.value) }),
        ),
        h('div', { className: FIELD, style: { flex: 2 } },
          h('div', { className: LABEL }, 'Project name'),
          h(TextField, { value: draft.name ?? '', placeholder: 'Order Center', onChange: e => set('name', e.target.value) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Status'),
          h(SelectField, {
            size: 'md',
            value: draft.status ?? 'active',
            'aria-label': 'Project status',
            onChange: e => set('status', e.target.value),
          },
            Object.keys(PROJECT_STATUS_LABEL).map(value => h('option', { key: value, value }, PROJECT_STATUS_LABEL[value]))),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Business owner'),
          h(TextField, { value: draft.lead ?? '', placeholder: 'Jane Smith', onChange: e => set('lead', e.target.value) }),
        ),
      ),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-3' },
        h('div', { className: FIELD, style: { flex: 3 } },
          h('div', { className: LABEL }, 'Default code directory (used when there are no services)'),
          h(TextField, {
            value: draft.repoPath ?? '',
            placeholder: '~/repos/order-center',
            onChange: e => set('repoPath', e.target.value),
          }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Baseline branch'),
          h(TextField, {
            value: draft.baseBranch ?? '',
            placeholder: 'main',
            onChange: e => set('baseBranch', e.target.value),
          }),
        ),
      ),
      fieldOf(h, 'Project check command (used when a service has none)',
        h(TextField, {
          value: draft.qualityCmd ?? '', placeholder: 'npm run check',
          onChange: e => set('qualityCmd', e.target.value),
        })),
      h('div', { className: HINT }, 'Once set, cards with code changes must run this command before closing (the card "Run records" has a "Run once" button). Default timeout 120 seconds.'),
      h('div', { className: HINT }, 'When a code directory is set and "Code isolation" is worktree, each card cuts its own task/<number> branch so cards do not interfere. When a project has several services, configure them separately in the service list below.'),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, `Services (${services.length}) · one git path per service; a card can specify which one to change`),
        services.length === 0
          ? h(EmptyState, { title: 'No services yet. With a single repository, leave this empty and use the default code directory above.' })
          : h('div', { className: 'flex min-w-0 flex-col gap-3' },
            services.map((service, index) => {
              const others = services.filter((one, at) => at !== index && String(one.id ?? '').trim() !== '')
              return h('div', { key: `${service.id}-${index}`, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-separator-border p-3', 'data-service-row': '' },
                h('div', { className: 'flex min-w-0 flex-wrap items-end gap-2' },
                  h('div', { className: FIELD, style: { flex: '0 0 150px' } },
                    h('div', { className: LABEL }, 'Service name'),
                    h(TextField, {
                      value: service.name ?? '', placeholder: 'order-service',
                      onChange: e => setService(index, 'name', e.target.value),
                    }),
                  ),
                  h('div', { className: FIELD, style: { flex: 3 } },
                    h('div', { className: LABEL }, 'Local git path'),
                    h(TextField, {
                      value: service.repoPath ?? '', placeholder: '~/repos/order-service',
                      onChange: e => setService(index, 'repoPath', e.target.value),
                    }),
                  ),
                  h('div', { className: FIELD, style: { flex: '0 0 110px' } },
                    h('div', { className: LABEL }, 'Baseline branch'),
                    h(TextField, {
                      value: service.baseBranch ?? '', placeholder: 'main',
                      onChange: e => setService(index, 'baseBranch', e.target.value),
                    }),
                  ),
                  repos.length === 0
                    ? null
                    : h('div', { className: FIELD, style: { flex: '0 0 150px' } },
                      h('div', { className: LABEL }, 'GitHub repository'),
                      h(SelectField, {
                        size: 'md',
                        value: service.repoId ?? '',
                        'aria-label': `GitHub repository of service ${index + 1}`,
                        onChange: e => setService(index, 'repoId', e.target.value),
                      },
                        h('option', { value: '' }, 'Not linked'),
                        repos.map(repo => h('option', { key: repo.id, value: repo.id }, repo.name || repo.repo || repo.id)),
                      ),
                    ),
                  h(Button, { variant: 'danger', size: 'sm', type: 'button', 'aria-label': `Delete service ${index + 1}`, onClick: () => dropService(index), 'data-danger': '1' }, 'Delete'),
                ),
                /* 服务的检查命令与「依赖」分开渲染：只有一个服务时 others 为空，
                   以前把整行（含检查命令输入框）一起藏了 —— 单服务项目根本配不了服务级命令，
                   和「留空用项目级」的提示自相矛盾。 */
                h('div', { className: ROW },
                  h('span', { className: HINT }, 'Check command'),
                  h(TextField, {
                    value: service.qualityCmd ?? '', placeholder: 'Empty = use project-level',
                    'aria-label': `Check command of service ${index + 1}`,
                    style: { flex: '0 0 220px' },
                    onChange: e => setService(index, 'qualityCmd', e.target.value),
                  }),
                  others.length === 0
                    ? h('span', { className: HINT }, 'No dependencies needed with a single service')
                    : [
                      h('span', { key: 'label', className: HINT }, 'Dependencies (checked services must finish first before cards of this service can close)'),
                      ...others.map(other => h(ChipField, {
                        key: other.id,
                        variant: 'gray',
                        'data-on': (service.dependsOn ?? []).includes(other.id) ? '1' : '0',
                        title: `Depends on ${other.name || other.id}`,
                        style: { cursor: 'pointer' },
                        onClick: () => toggleDep(index, other.id),
                      }, other.name || other.id)),
                    ],
                ),
              )
            }),
          ),
        h('div', { className: ROW },
          h(Button, { variant: 'secondary', size: 'sm', type: 'button', onClick: () => addService() }, 'Add service'),
          h('span', { className: HINT }, 'The service name is written into the task details; the worktree cuts a task/<number> branch from this service git path.'),
        ),
      ),
      fieldOf(h, `GitHub repositories (${(draft.repos ?? []).length} linked)`,
        repos.length === 0
          ? h('div', { className: HINT, 'data-repos-empty': '' }, 'No GitHub repositories configured yet. Add them under Settings → GitHub.')
          : h('div', { className: ROW, 'data-project-repos': '' }, repos.map(repo => h(ChipField, {
            key: repo.id,
            variant: 'gray',
            'data-on': (draft.repos ?? []).includes(repo.id) ? '1' : '0',
            'aria-pressed': (draft.repos ?? []).includes(repo.id) ? 'true' : 'false',
            title: repo.repo,
            style: { cursor: 'pointer' },
            onClick: () => toggleRepo(repo.id),
          }, `${(draft.repos ?? []).includes(repo.id) ? '✓ ' : ''}${repo.name || repo.id} · ${repo.repo}`))),
        'Cards of this project open their branches and pull requests in the linked repositories.'),
      h('div', { className: FIELD, 'data-project-regulated': '' },
        h(CheckField, { checked: draft.project_regulated === true, onChange: e => set('project_regulated', e.target.checked) }, 'Regulated project (screen for PHI once at intake)'),
        h('div', { className: HINT }, 'Leave off for ordinary software / marketing work: no PHI screening runs. Enabling it needs an admin.')),
      fieldOf(h, 'Project description',
        h(TextField, { value: draft.description ?? '', placeholder: 'What this project does and who it is for', onChange: e => set('description', e.target.value) })),
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save project'),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
      ),
      error !== null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    ),
    draft === null || draft.id === '' ? null : h('div', { className: SECTION, 'data-section': 'project-iterations' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C2 },
          h('div', { className: SECTION_TITLE }, 'Iterations'),
          h('div', { className: DESC }, 'Iterations slice requirements by time; the board can be filtered by iteration'),
        ),
      ),
      (draft.iterations ?? []).length === 0
        ? h(EmptyState, { title: 'No iterations yet. You can start by adding "2026-11 Iteration".' })
        : h('div', { className: 'flex min-w-0 flex-col' },
          (draft.iterations ?? []).map(iteration => h('div', { className: LISTROW, key: iteration.id, 'data-iteration-row': '' },
            h('div', { className: LISTROW_MAIN },
              h('div', { className: LISTROW_TITLE }, `${iteration.name} · ${ITERATION_STATUS_LABEL[iteration.status] ?? iteration.status}`),
              h('div', { className: HINT }, `${iteration.start ? new Date(iteration.start).toISOString().slice(0, 10) : 'No start set'} → ${iteration.due ? new Date(iteration.due).toISOString().slice(0, 10) : 'No end set'}`),
            ),
            h('div', { className: LISTROW_ACTIONS },
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, 'aria-label': `Delete iteration ${iteration.name}`, onClick: () => void removeIteration(draft, iteration) }, 'Delete'),
            ),
          ))),
      h('div', { className: 'flex min-w-0 flex-wrap items-end gap-2' },
        h('div', { className: FIELD, style: { flex: 2 } },
          h('div', { className: LABEL }, 'Iteration name'),
          h(TextField, { value: iter.name, placeholder: '2026-11 Iteration', onChange: e => setIter({ ...iter, name: e.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Start'),
          h(DateField, { value: iter.start, onChange: e => setIter({ ...iter, start: e.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'End'),
          h(DateField, { value: iter.due, onChange: e => setIter({ ...iter, due: e.target.value }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Status'),
          h(SelectField, {
            size: 'md',
            value: iter.status,
            'aria-label': 'Iteration status',
            onChange: e => setIter({ ...iter, status: e.target.value }),
          },
            Object.keys(ITERATION_STATUS_LABEL).map(value => h('option', { key: value, value }, ITERATION_STATUS_LABEL[value]))),
        ),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy || iter.name.trim() === '', onClick: () => void addIteration(draft) }, 'Add iteration'),
      ),
      h('div', { className: HINT }, 'Iteration changes show up immediately in the board iteration filter.'),
    ),
  )
}
