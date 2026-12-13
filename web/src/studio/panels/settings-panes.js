/* 设置页里仍内联在 client.src.js 的两块面板：看板外观 / 自动派单。
 *
 * 迁出来只换表现层（BoardUI token + 4px 档位），表单值、保存流程、字段顺序与选项都不变：
 *   · 分区 = 卡片（rounded-xl + border-separator-border + bg-background-primary-default + p-4）；
 *   · 字段 = 标签（caption）+ 控件，控件仍走共享的 TextField / SelectField / CheckField；
 *   · 动作走 BoardUI Button；保存结果用 token 色的小字。
 *
 * 这两块原先挂在旧 panel 的「壳 / 头 / 体」三层类上，是设置页外壳迁完后的最后一批。
 */
import { Button } from '../../boardui/index'
import { client } from '../context.js'

const PANE = 'flex min-w-0 flex-col gap-4'
const SECTION = 'flex min-w-0 flex-col gap-4 rounded-xl border border-separator-border bg-background-primary-default p-4'
/* 区块标题以前和页面标题同为 20px —— 两级标题一样大，读者分不出层级。
   现在与其它页的 PANEL_HEAD 同一档（13/18/500）。 */
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const FIELD = 'flex min-w-0 flex-col gap-1'
const LABEL = 'text-caption-2-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const OK = 'text-caption-1-regular text-state-success-text'
const ROW = 'flex min-w-0 flex-wrap items-center gap-3'
const CHECK_ROW = 'flex cursor-pointer items-center gap-2 text-body-2-regular text-text-primary'
const CHECK_GROUP = 'flex flex-wrap items-center gap-4'

/** 一个字段行：标签 + 控件。`fieldKey` 对应 form 里的键。 */
export function SettingsField({ form, setForm, fieldKey, label, hint, type }) {
  const { h, TextField } = client()
  return h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    h(TextField, {
      'aria-label': label,
      type: type ?? 'text',
      value: form[fieldKey],
      placeholder: hint ?? '',
      onChange: e => setForm({ ...form, [fieldKey]: e.target.value }),
    }),
  )
}

/** 保存条：主按钮 + 结果/错误小字。粘在面板底部，滚到哪都能直接保存。 */
export function SettingsSaveBar({ busy, status, error, dirty, onSave }) {
  const { h } = client()
  return h('div', {
    className: 'sticky bottom-0 z-10 flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-separator-border bg-background-primary-default px-4 py-3 shadow-sm',
    'data-settings-savebar': '',
    'data-dirty': dirty === true ? '1' : '0',
  },
    h(Button, { variant: 'primary', size: 'sm', 'data-action': 'save', disabled: busy, onClick: () => void onSave() }, busy ? 'Saving…' : 'Save'),
    dirty === true ? h('span', { className: 'text-caption-1-medium text-text-secondary', 'data-savebar-dirty': '1' }, 'Unsaved') : null,
    status !== null ? h('span', { className: OK }, status) : null,
    error !== null ? h('span', { className: ERR }, error) : null,
  )
}

/** 看板外观：只有标题一个字段。 */
export function BoardAppearancePane({ form, setForm, saveBar }) {
  const { h } = client()
  return h('div', { className: PANE, 'data-settings-pane': 'board' },
    h('div', { className: SECTION },
      h('div', { className: SECTION_TITLE }, 'Board'),
      h(SettingsField, { form, setForm, fieldKey: 'boardTitle', label: 'Board title', hint: 'Requirements & tasks workspace' }),
    ),
    saveBar,
  )
}

/** 自动派单：总开关、逐列开关、并发与沙箱/隔离选项。 */
export function AutoDispatchPane({ form, setForm, saveBar }) {
  const { h, CheckField, SelectField, TextField } = client()
  const field = (key, label, hint, type) => h(SettingsField, { key, form, setForm, fieldKey: key, label, hint, type })
  /* 数字用带 inputMode 的文本框：面板里没有独立的 Number 控件，而 `type=number` 在
     BoardUI 的 Input 上会吃掉小键盘输入的某些按键，这里统一用 text + inputMode。 */
  const numberField = (key, label) => h('div', { className: FIELD, style: { flex: '0 1 170px' } },
    h('label', { className: LABEL }, label),
    h(TextField, {
      'aria-label': label,
      type: 'number',
      value: form[key],
      onChange: e => setForm({ ...form, [key]: e.target.value }),
    }),
  )
  const selectOf = (label, key, options) => h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    h(SelectField, { size: 'md', 'aria-label': label, value: form[key], onChange: e => setForm({ ...form, [key]: e.target.value }) },
      options.map(([id, text]) => h('option', { key: id, value: id }, text))),
  )
  return h('div', { className: PANE, 'data-settings-pane': 'agents' },
    h('div', { className: SECTION },
      h('div', { className: SECTION_TITLE }, 'Auto-dispatch (Expert agents)'),
      h('div', { className: FIELD },
        h('label', { className: CHECK_ROW },
          h(CheckField, { checked: form.agentsEnabled, onChange: e => setForm({ ...form, agentsEnabled: e.target.checked }) }),
          h('span', {}, 'When a card enters a checked column, auto-dispatch it to that column owner'),
        ),
        h('div', { className: HINT }, 'When off, you can still dispatch manually from the card drawer with "Process now"; dispatch results are written back as comments and advance the card.'),
      ),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, 'Columns that auto-dispatch'),
        h('div', { className: CHECK_GROUP },
          [['clarify', 'Pending Clarification'], ['design', 'Pending Design'], ['dev_ready', 'Pending Development'], ['dev', 'In Development'], ['review', 'Pending Review'], ['test', 'Pending Testing'], ['accept', 'Pending Acceptance']].map(([id, label]) =>
            h('label', { className: CHECK_ROW, key: id },
              h(CheckField, { checked: form.agentsAuto.includes(id),
                onChange: e => setForm({
                  ...form,
                  agentsAuto: e.target.checked
                    ? [...form.agentsAuto, id]
                    : form.agentsAuto.filter(entry => entry !== id),
                }),
              }),
              h('span', {}, label),
            )),
        ),
        h('div', { className: HINT }, 'Checked columns auto-dispatch a card to that column owner when it enters; columns with no owner are skipped (e.g. "Clarify" has none by default). All columns except "Done" are checked by default. A card that finishes a run without advancing is auto-dispatched once more after a cooldown; when retries run out it is marked Blocked, so cards do not "finish and stay in place".'),
      ),
      field('agentsMaxConcurrent', 'Max concurrent agents', '2'),
      field('agentsPreset', 'Agent preset', 'standard'),
      h('div', { className: HINT }, 'The preset decides which tools an agent gets: standard includes shell and file read/write; minimal has basic tools only.'),
      field('agentsWorkspace', 'Fallback working directory', '~/dsh-workspace'),
      h('div', { className: HINT }, 'When a card belongs to a project with a "local code directory" configured, the dispatch session runs in that repository, so it shows up under the project workspace in the sidebar; this fallback directory is used only when the project has no code directory.'),
      selectOf('Sandbox level (where this session can write and what it can run)', 'agentsSandbox', [
        ['read-only', 'Read-only: can view, cannot modify'],
        ['workspace-write', 'Workspace write (recommended): can modify its own directory, nothing else on the system'],
        ['danger-full-access', 'No sandbox: can write anywhere (dangerous)'],
      ]),
      h('div', { className: HINT }, 'Enforced by the DSH permission preset: read-only / workspace-write are isolated via bwrap or Landlock. An individual Expert can override this under "Experts".'),
      selectOf('Escalation approval for dispatch sessions', 'agentsEscalation', [
        ['deny', 'Auto-deny (default, recommended): only do what the sandbox allows; denied actions are written to the card comments'],
        ['allow', 'Auto-approve (opt-in, DANGEROUS): the session runs with full permissions (no sandbox, no per-request approval). Only inside an isolated container / VM'],
      ]),
      h('div', { className: HINT, 'data-escalation-warning': form.agentsEscalation === 'allow' ? '1' : '0' }, form.agentsEscalation === 'allow' ? 'Full access is ON: dispatched agents can write anywhere on this machine and run any command. Use only inside an isolated container / VM with no production credentials.' : 'Hardened default: dispatched agents stay inside the sandbox. Worktree isolation cannot commit to the main repository .git under this setting.'),
      h('div', { className: HINT }, 'Choosing "Auto-approve" gives the session full permissions from the start (DSH danger-full-access) and out-of-bounds writes are no longer prompted; choosing "Auto-deny" treats the sandbox level as the boundary, so out-of-bounds actions are always denied and written to the card comments. An Expert whose own sandbox is "Read-only" stays read-only.'),
      selectOf('Where to write the run feed', 'agentsBroadcast', [
        ['feed', 'The "run feed" on the card (recommended): the discussion area keeps only human and Expert messages'],
        ['comment', 'Write as comments (old behavior; floods the discussion area)'],
        ['off', 'Do not broadcast'],
      ]),
      selectOf('Code isolation', 'agentsIsolation', [
        ['none', 'No isolation: all cards share one workspace'],
        ['worktree', 'One git worktree per card (recommended for parallel cards)'],
      ]),
      h('div', { className: HINT }, 'When enabled, dispatch cuts a task/<number> branch for the card: the "local code directory" configured on the project/service is preferred; if none, it falls back to the fallback workspace directory below (as long as it is a local git repository). **Only local git is needed; no remote repository required**.'),
      selectOf('Workspace grouping', 'agentsGrouping', [
        ['card', 'One folder per card: each card has its own worktree (default)'],
        ['requirement', 'One folder per requirement: Product/Architect/QA share the requirement worktree; multiple Dev cards of the same requirement running concurrently still get isolated worktrees'],
      ]),
      h('div', { className: HINT }, 'DSH workspaces are attributed by exact session cwd: a folder can only hold sessions with the same cwd. With "per requirement", the Product/Architect/QA sessions of one requirement land in the same sidebar folder.'),
      field('agentsWorktreeRoot', 'Worktree root directory', 'Empty = .agents/worktrees inside the repo'),
      h('div', { className: HINT }, 'When empty, worktrees are created under the repo .agents/worktrees and appear under the project workspace in the sidebar; if the project has no code directory, they fall back to dsh-worktrees next to the workspace.'),
      selectOf('When a card completes', 'agentsCleanup', [
        ['manual', 'Keep the worktree and branch for a human to review the diff'],
        ['on_done', 'Automatically delete the worktree and branch'],
      ]),
      /* 自动重试：跑完没推进的卡会冷却后自动再派。这三个值以前只能 curl /config 改。 */
      h('div', { className: 'flex min-w-0 flex-wrap items-end gap-3', 'data-draft-scope': 'agents-retry' },
        numberField('agentsRetryMax', 'Max auto-retries'),
        numberField('agentsRetryBase', 'First cooldown (seconds)'),
        numberField('agentsRetryFactor', 'Backoff multiplier'),
      ),
      h('div', { className: 'text-caption-1-regular text-text-tertiary' }, 'When a run finishes but the card has not changed column: auto-dispatch again after a cooldown, at most N times; when used up the card is marked Blocked until a human adds an instruction. Enter 0 to disable auto-retry.'),
    ),
    saveBar,
  )
}
