/* Cross-card case library: one table over every case that lives on a card, so
   "what cases do we have and what did they do last time" is answerable without
   opening twenty drawers. Read-only for now; the regression runner is next.

   表现层是 BoardUI：表格用 components/base/table（真 <table>），动作按钮用
   boardui/index 的 Button，筛选用 SearchInput / Select，空态用 boardui/empty-state。 */

import { uiIcon } from '../icons.js'
import { client } from '../context.js'
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from '../../components/base/table/table'
import { CASE_RESULTS, CASE_RESULT_LABEL } from '../labels.js'
import { Button, SearchInput, Select, Chip } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { fmtTime } from '../format.js'
import { PAGE, PANEL, PANEL_HEAD, PANEL_BODY } from './layout.js'

/* [&>*]:shrink-0 —— 纵向 flex 默认会压缩子项：内容高于视口时每个分区被压扁，
   而分区自己 overflow-hidden，里面的内容就被裁掉（工作台出现「空条」的根因）。 */
const HINT = 'text-caption-1-regular text-text-tertiary'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'

export function CasesPage({ state, onOpenTask, onOpenBoard, initialTask = '', onShowAllCases }) {
  const { h, React, api, toast, confirmDialog, promptDialog, currentUser } = client()
  const [rows, setRows] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [requirement, setRequirement] = React.useState('__all__')
  const [result, setResult] = React.useState('__all__')
  /* 可跑 / 无断言：41 条用例里有一批只有标题，跑不了也不计入覆盖率。
     以前它们混在列表里、类型列还显示成「手工」，看起来像是有人故意做的人工用例。 */
  const [kind, setKind] = React.useState('__all__')
  const [selected, setSelected] = React.useState(() => new Set())
  const [running, setRunning] = React.useState(false)
  const [suites, setSuites] = React.useState([])
  const [suiteCounts, setSuiteCounts] = React.useState({})
  const [suiteKeys, setSuiteKeys] = React.useState({})
  const [suiteFilter, setSuiteFilter] = React.useState(null)
  const [note, setNote] = React.useState('')
  const [regressions, setRegressions] = React.useState([])
  const [openDetail, setOpenDetail] = React.useState(null)
  /* A deep link from a card or a Project (?workItem=<card id>) narrows the library to that card's own cases; the chip below says so and clears it. */
  const taskOnly = String(initialTask ?? '')
  /* 用例库不分页时一次渲染全部行，上千条会卡；排序也只在「最近执行」之外补两种。 */
  const [sortBy, setSortBy] = React.useState('recent')
  const [page, setPage] = React.useState(1)
  const PAGE_SIZE = 50

  const refresh = React.useCallback(async () => {
    try {
      const out = await api('/cases', {})
      setRows(Array.isArray(out.cases) ? out.cases : [])
      setRegressions(Array.isArray(out.regressions) ? out.regressions : [])
      setSuites(Array.isArray(out.suites) ? out.suites : [])
      setSuiteCounts(Object.fromEntries((out.counts ?? []).map(item => [item.id, item.count])))
      setSuiteKeys(Object.fromEntries((out.counts ?? []).map(item => [item.id, item.keys ?? []])))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setRows([])
    }
  }, [])

  // 卡片上的用例计数一变（跑了一条、加了一条、生成了一批）就重新拉一次。
  const fingerprint = (state.tasks ?? []).reduce((sum, task) => {
    const one = task.caseSummary ?? { total: 0, pass: 0, fail: 0 }
    return sum + one.total * 7 + one.pass * 13 + one.fail * 17
  }, 0)
  React.useEffect(() => { void refresh() }, [refresh, fingerprint])

  const list = React.useMemo(() => {
    const text = query.trim().toLowerCase()
    const only = suiteFilter === null ? null : new Set(suiteKeys[suiteFilter] ?? [])
    return (rows ?? []).filter(row => {
      if (taskOnly !== '' && row.taskId !== taskOnly) return false
      if (only !== null && !only.has(row.key)) return false
      if (requirement !== '__all__' && row.requirementId !== requirement) return false
      if (result !== '__all__' && row.result !== result) return false
      if (kind === 'runnable' && row.runnable !== true) return false
      if (kind === 'bare' && row.runnable === true) return false
      if (text === '') return true
      return `${row.id} ${row.title} ${row.taskTitle} ${row.requirementTitle} ${row.pointId}`.toLowerCase().includes(text)
    })
  }, [rows, query, requirement, result, kind, suiteFilter, suiteKeys, taskOnly])

  const counts = React.useMemo(() => {
    const pass = list.filter(row => row.result === 'pass').length
    const fail = list.filter(row => row.result === 'fail').length
    const skip = list.filter(row => row.result === 'skip').length
    return { pass, fail, skip, rest: list.length - pass - fail - skip }
  }, [list])

  const sorted = React.useMemo(() => {
    const copy = [...list]
    if (sortBy === 'title') copy.sort((left, right) => String(left.title ?? '').localeCompare(String(right.title ?? ''), 'zh'))
    else if (sortBy === 'result') {
      const rank = { fail: 0, pending: 1, skip: 2, pass: 3 }
      copy.sort((left, right) => (rank[left.result] ?? 9) - (rank[right.result] ?? 9))
    } else copy.sort((left, right) => (Number(right.lastRunAt) || 0) - (Number(left.lastRunAt) || 0))
    return copy
  }, [list, sortBy])
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const currentPage = Math.min(Math.max(1, page), totalPages)
  const pageRows = sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  React.useEffect(() => { setPage(1) }, [query, requirement, result, kind, suiteFilter, sortBy])

  const requirements = state.requirements ?? []
  const runnable = list.filter(row => row.runnable === true)
  const bareCount = list.filter(row => row.runnable !== true).length
  const picked = runnable.filter(row => selected.has(row.key))

  const toggle = key => setSelected(previous => {
    const next = new Set(previous)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const selectAllRunnable = () => setSelected(new Set(runnable.map(row => row.key)))
  const clearSelection = () => setSelected(new Set())
  const runRows = async (rowsToRun) => {
    if (rowsToRun.length === 0) { setNote('Select some test cases with an API definition first (manual cases have no http and cannot run)'); return }
    setRunning(true)
    setNote('')
    try {
      const out = await api('/cases/run', { keys: rowsToRun.map(row => row.key), by: 'Regression' })
      const results = out?.results ?? []
      const sum = key => results.reduce((n, item) => n + (Number(item[key]) || 0), 0)
      const broke = results.filter(item => item.ok === false)
      const parts = [`Ran ${results.length} cards / ${sum('total')} cases: ${sum('passed')} passed, ${sum('failed')} failed`]
      if (sum('bugs') > 0) parts.push(`${sum('bugs')} bugs auto-created`)
      if (broke.length > 0) parts.push(`${broke.length} cards errored: ${broke[0].error ?? ''}`)
      setNote(parts.join(', '))
      setSelected(new Set())
      await refresh()
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRunning(false)
    }
  }
  const noteFor = out => {
    const results = out?.results ?? []
    const sum = key => results.reduce((n, item) => n + (Number(item[key]) || 0), 0)
    const broke = results.filter(item => item.ok === false)
    const parts = [`Ran ${results.length} cards / ${sum('total')} cases: ${sum('passed')} passed, ${sum('failed')} failed`]
    if (sum('bugs') > 0) parts.push(`${sum('bugs')} bugs auto-created`)
    if (broke.length > 0) parts.push(`${broke.length} cards errored: ${broke[0].error ?? ''}`)
    if (out?.truncated !== undefined) parts.push(`The suite has ${out.truncated.total} cases; this run only covered the first ${out.truncated.ran}`)
    return parts.join(', ')
  }
  const runSuite = async suite => {
    setRunning(true)
    setNote('')
    try {
      const out = await api('/suite/run', { id: suite.id })
      setNote(noteFor(out))
      await refresh()
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRunning(false)
    }
  }
  const saveSuite = async () => {
    const name = await promptDialog('Suite name (filtered by the current requirement; API / shell / database / browser cases are all included, drafts excluded)', { title: 'New regression suite', defaultValue: 'Default regression' })
    if (name === null || String(name).trim() === '') return
    try {
      await api('/suite/save', {
        suite: {
          name: String(name).trim().slice(0, 40),
          /* httpOnly:false = 四种能跑的用例都进套件。以前写死 true，
             抽屉里建的 shell / 数据库 / 浏览器用例永远进不了回归（AGENTS §4 的同类坑）。 */
          rules: { requirementIds: requirement === '__all__' ? [] : [requirement], httpOnly: false },
          keys: [],
          isDefault: suites.length === 0,
        },
        by: currentUser(),
      })
      toast('Suite saved')
      await refresh()
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), 'error')
    }
  }
  const makeDefault = async suite => {
    try {
      await api('/suite/save', { suite: { ...suite, isDefault: true }, by: currentUser() })
      toast(`Nightly regression now runs "${suite.name}"`)
      await refresh()
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), 'error')
    }
  }
  const removeSuite = async suite => {
    if (!(await confirmDialog(`Delete suite "${suite.name}"? The test cases themselves are not affected.`, { title: 'Delete suite', danger: true, okText: 'Delete' }))) return
    try {
      await api('/suite/delete', { id: suite.id })
      await refresh()
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), 'error')
    }
  }
  const failedRunnable = list.filter(row => row.runnable === true && row.result === 'fail')
  const runSelected = () => runRows(picked)
  // 回归最常用的动作：只补跑上次失败的那几条。
  const runFailed = () => runRows(failedRunnable)

  const requirementOptions = [
    { value: '__all__', label: 'All requirements' },
    ...requirements.map(item => ({ value: item.id, label: `${item.code || item.id} ${item.title}` })),
  ]
  const resultOptions = [
    { value: '__all__', label: 'All results' },
    ...CASE_RESULTS.map(value => ({ value, label: CASE_RESULT_LABEL[value] })),
  ]
  const kindOptions = [
    { value: '__all__', label: 'All test cases' },
    { value: 'runnable', label: 'Runnable only' },
    { value: 'bare', label: `No-assertion only ${bareCount}` },
  ]
  const sortOptions = [
    { value: 'recent', label: 'Last run' },
    { value: 'title', label: 'Title' },
    { value: 'result', label: 'Result (failures first)' },
  ]

  return h('div', { className: PAGE, 'data-cases-page': '' },
    h('div', { className: PANEL },
      h('div', { className: PANEL_HEAD },
        h('span', null, 'Test Case Overview'),
        h('span', { className: HINT }, 'Test cases across the company, grouped by card: click a row to jump back to that card; the cases themselves are still maintained under the "Test" tab of each card'),
        h('span', { className: 'ms-auto flex items-center gap-2' },
          h('span', { className: HINT }, `${list.length} cases · ${counts.pass} passed${counts.skip > 0 ? ` · ${counts.skip} skipped` : ''}${counts.rest > 0 ? ` · ${counts.rest} not run` : ''}`),
          /* 「不通过 N」是这页最该点得动的数字：点一下就把结果筛成失败。 */
          h('button', {
            className: 'rounded-md border border-separator-border px-2 py-0.5 text-caption-1-medium text-text-primary hover:bg-background-primary-hover',
            'data-cases-fail-link': String(counts.fail),
            onClick: () => setResult(result === 'fail' ? '__all__' : 'fail'),
          }, `${counts.fail} failed`),
        ),
        h(Button, { variant: 'ghost', size: 'sm', onClick: () => void refresh() }, 'Refresh'),
      ),
      h('div', { className: PANEL_BODY },
        taskOnly === '' ? null : h('div', { className: ROW, 'data-cases-task-filter': taskOnly, role: 'status' },
          h(Chip, { color: 'gray' }, `Only the cases of ${taskOnly}`),
          typeof onShowAllCases === 'function' ? h(Button, { variant: 'secondary', size: 'sm', 'data-cases-show-all': '', onClick: onShowAllCases }, 'Show all cases') : null),
        h('div', { className: ROW },
          h(SearchInput, {
            className: 'w-60', value: query,
            placeholder: 'Search cases / cards / requirements / feature points',
            onChange: event => setQuery(event.target.value),
          }),
          h(Select, {
            className: 'w-56', value: requirement, options: requirementOptions,
            'aria-label': 'Filter by requirement',
            onChange: event => setRequirement(event.target.value),
          }),
          h(Select, {
            className: 'w-36', value: result, options: resultOptions,
            'aria-label': 'Filter by result',
            onChange: event => setResult(event.target.value),
          }),
          h(Select, {
            className: 'w-40', value: kind, options: kindOptions,
            'aria-label': 'Filter by case type',
            onChange: event => setKind(event.target.value),
          }),
        ),
        h('div', { className: ROW },
          h(Button, { variant: 'secondary', size: 'sm', disabled: running || runnable.length === 0, onClick: selectAllRunnable }, `Select all ${runnable.length} runnable`),
          h(Button, { variant: 'secondary', size: 'sm', disabled: running || selected.size === 0, onClick: clearSelection }, 'Clear selection'),
          h(Button, { variant: 'primary', size: 'sm', disabled: running || picked.length === 0, onClick: () => void runSelected() }, running ? 'Running…' : [uiIcon(h, 'run'), ` Run ${picked.length} selected`]),
          h(Button, { variant: 'secondary', size: 'sm', disabled: running || failedRunnable.length === 0, title: 'Only re-run cases that failed last time and have an API definition', onClick: () => void runFailed() }, [uiIcon(h, 'retry'), ` Run ${failedRunnable.length} last-failed`]),
          h('span', { className: HINT }, `Runs card by card, one round per card; failures still auto-create bugs (up to 60 per run). ${bareCount > 0 ? `${bareCount} more cases have no executable assertions; they cannot run and do not count toward coverage.` : ''}`),
        ),
        h('div', { className: ROW },
          h('span', { className: HINT }, 'Regression suites:'),
          suites.length === 0
            ? h('span', { className: HINT }, 'No suites yet. Save the current filter as a suite and it will run automatically overnight.')
            : suites.map(suite => h('span', {
              key: suite.id,
              className: 'inline-flex min-w-0 items-center gap-1 rounded-lg border border-separator-border bg-background-secondary-default px-2 py-1',
              'data-suite': suite.id,
              'data-default': suite.isDefault ? '1' : '0',
            },
              h('span', {
                className: 'cursor-pointer text-caption-1-medium text-text-secondary',
                title: 'Click to show only the cases in this suite; click again to cancel',
                onClick: () => setSuiteFilter(current => (current === suite.id ? null : suite.id)),
              }, `${suite.name}${suite.isDefault ? ' · Default' : ''} · ${suiteCounts[suite.id] ?? 0} cases${suiteFilter === suite.id ? ' (filtered)' : ''}`),
              h(Button, { variant: 'ghost', size: 'xs', disabled: running || (suiteCounts[suite.id] ?? 0) === 0, onClick: () => void runSuite(suite) }, uiIcon(h, 'run'), ' Run'),
              suite.isDefault ? null : h(Button, { variant: 'ghost', size: 'xs', onClick: () => void makeDefault(suite) }, 'Set as default'),
              h(Button, { variant: 'ghost', size: 'xs', onClick: () => void removeSuite(suite) }, 'Delete'),
            )),
          h(Button, { variant: 'ghost', size: 'sm', onClick: () => void saveSuite() }, '+ Save as suite'),
        ),
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
          h('span', { className: HINT }, `${sorted.length} total · page ${currentPage}/${totalPages}`),
          h(Select, {
            className: 'w-32', value: sortBy, options: sortOptions,
            'aria-label': 'Sort by',
            onChange: event => setSortBy(event.target.value),
          }),
          h(Button, { variant: 'ghost', size: 'sm', disabled: currentPage <= 1, onClick: () => setPage(currentPage - 1) }, 'Previous'),
          h(Button, { variant: 'ghost', size: 'sm', disabled: currentPage >= totalPages, onClick: () => setPage(currentPage + 1) }, 'Next'),
        ),
        note === '' ? null : h('div', { className: HINT }, note),
        regressions.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-regression-list': '' },
          h('span', { className: HINT }, 'Recent regressions:'),
          regressions.slice(0, 4).map(item => h('span', {
            key: String(item.at),
            className: (Number(item.failed) || 0) + (Number(item.failedCards) || 0) > 0
              ? 'rounded-md bg-background-tertiary-error px-2 py-1 text-caption-1-regular text-text-error-primary'
              : 'rounded-md bg-background-secondary-default px-2 py-1 text-caption-1-regular text-text-secondary',
            'data-bad': (Number(item.failed) || 0) + (Number(item.failedCards) || 0) > 0 ? '1' : '0',
            title: `${new Date(item.at).toLocaleString('en-US')} · ${item.by || 'User'}`,
          }, `${fmtTime(item.at)} ${item.by || ''} · ${item.cards} cards / ${item.total} cases · ${item.passed} passed · ${item.failed} failed${item.bugs > 0 ? ` · ${item.bugs} bugs` : ''}`)),
        ),
        error !== null ? h('div', { className: 'text-caption-1-regular text-text-error-primary' }, error) : null,
        rows === null
          ? h('div', { className: `${HINT} py-3` }, 'Loading test cases…')
          : list.length === 0
            ? h(EmptyState, {
              title: 'No matching test cases. Cases are registered under the "Test" tab in card details.',
              action: typeof onOpenBoard === 'function'
                ? h(Button, { variant: 'secondary', size: 'sm', onClick: () => onOpenBoard() }, 'Go to Board and create a card')
                : null,
            })
            : h('div', { className: 'flex min-w-0 flex-col', 'data-cases-table': '' },
              /* 官方 Table：react-aria 的 Table + Column/Row/Cell，产出真 <table>/<th>/<td>，
                 行选择与键盘导航由组件负责。原来是一串 div 拼的 8 列网格。
                 RAC 的 collection 组件不能被自定义组件包住（官方 table.tsx 注释也写了），
                 所以这里直接用它的再导出。 */
              h(Table, {
                size: 'sm',
                'aria-label': 'Test case library',
                selectionMode: 'multiple',
                selectedKeys: selected,
                onSelectionChange: keys => setSelected(new Set(keys)),
                onRowAction: key => {
                  const target = sorted.find(item => item.key === key)
                  if (target !== undefined) onOpenTask(target.taskId)
                },
              },
                h(TableHeader, null,
                  h(TableColumn, { id: 'result', isRowHeader: true }, 'Result'),
                  h(TableColumn, { id: 'title' }, 'Test case'),
                  h(TableColumn, { id: 'meta' }, 'Card / Requirement'),
                  h(TableColumn, { id: 'kind' }, 'Type'),
                  h(TableColumn, { id: 'priority' }, 'Priority'),
                  h(TableColumn, { id: 'at', width: 112, minWidth: 100 }, 'Last run'),
                  h(TableColumn, { id: 'more' }, 'Details'),
                ),
                h(TableBody, null,
                  /* 不能用 isDisabled 表达"不可跑"：它同时禁掉行激活，手工用例就点不开所属卡片了。
               选择按 row.runnable 在 selection 层控制（见 selectedKeys 的计算）。 */
              pageRows.map(row => h(TableRow, { key: row.key, id: row.key, isDisabled: running === true, 'data-case-row': row.key },
                    h(TableCell, null, CASE_RESULT_LABEL[row.result] ?? row.result),
                    h(TableCell, null, row.title),
                    h(TableCell, null, `${row.taskCode || row.taskId} · ${row.requirementTitle || 'No requirement'}${row.pointId ? ' · ' + row.pointId : ''}`),
                    h(TableCell, null, row.http
                      ? 'API'
                      : row.shell
                        ? 'shell'
                        : row.db
                          ? 'Database'
                          : row.browser
                            ? 'Browser'
                            : h('span', { className: HINT, title: 'No executable assertions: cannot run and does not count toward executable coverage' }, row.draft ? 'Draft' : 'No assertions')),
                    h(TableCell, null, row.priority),
                    h(TableCell, null, row.lastRunAt > 0 ? fmtTime(row.lastRunAt) : 'Never run'),
                    h(TableCell, null,
                      h(Button, {
                        variant: 'ghost',
                        size: 'sm',
                        onClick: () => setOpenDetail(openDetail === row.key ? null : row.key),
                      }, openDetail === row.key ? 'Collapse' : 'Details'),
                    ),
                  )),
                ),
              ),
              // 明细面板放在表格下面：RAC 的行不支持内联展开，展开内容挪到表外，行为与原来一致。
              openDetail === null
                ? null
                : (() => {
                  const row = sorted.find(item => item.key === openDetail)
                  if (row === undefined) return null
                  return h('div', { className: 'mt-3 flex min-w-0 flex-col gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-3', 'data-case-detail': row.key },
                    h('div', { className: 'text-body-2-regular text-text-primary' }, `Expected: ${row.expected || '—'}`),
                    h('div', { className: 'text-body-2-regular text-text-secondary' }, `Latest run: ${row.note || (row.lastRunAt > 0 ? 'Result only, no record' : 'Not run yet')}`),
                    row.lastError === '' ? null : h('div', { className: 'text-caption-1-regular text-text-error-primary' }, `Error: ${row.lastError}`),
                    row.lastPreview === '' ? null : h('pre', { className: 'overflow-x-auto rounded-lg border border-separator-border bg-background-primary-default p-3 font-mono text-caption-1-regular text-text-secondary' }, row.lastPreview),
                    h('div', { className: HINT }, `Case ID ${row.id} · Card ${row.taskCode || row.taskId}`),
                  )
                })(),
            ),
      ),
    ),
  )
}
