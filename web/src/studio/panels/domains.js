/* Settings → Domains: the registry of business domains.
 *
 * Domains feed every Domain dropdown (New task, New requirement, card drawer) and expert routing (a card is dispatched to an expert
 * of the same domain; a domain can also name a default job and default experts). Archiving never deletes: existing cards keep their
 * value, the domain just stops being offered. Reads state.config.domains (usage counts come from GET /domains); writes go through
 * POST /domains/save and POST /domains/archive (admin only: the server refuses anyone else and its message is shown here).
 */

import { client } from '../context.js'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { Disclosure } from '../disclosure.js'
import { ROLE_LABEL } from '../labels.js'
import { domainPayload, domainExpertLabel, splitDomains, usageText, validateDomainDraft } from '../relations-summary.js'

const PANE = 'flex min-w-0 flex-col gap-3'
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const C1 = 'flex min-w-0 flex-col gap-1'
const DESC = 'text-caption-1-regular text-text-tertiary'
const LABEL = 'text-caption-1-medium text-text-secondary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const LISTROW = 'flex min-w-0 items-start justify-between gap-3 border-b border-separator-border py-3 last:border-b-0 last:pb-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'
const LISTROW_TITLE = 'flex flex-wrap items-center gap-2 text-body-2-medium text-text-primary'
const LISTROW_ACTIONS = 'flex shrink-0 flex-wrap items-center gap-2'

const errorText = cause => (cause instanceof Error ? cause.message : String(cause))

function fieldOf(h, label, control, hint) {
  return h('div', { className: C1 }, h('div', { className: LABEL }, label), control, hint === undefined || hint === null ? null : h('div', { className: DESC }, hint))
}

export function DomainsPanel({ state, config, onChanged }) {
  const { h, React, api, toast, confirmDialog, tipOf, TextField, TextAreaField, ChipField, CheckField, SelectField, SideDrawer } = client()
  const domains = Array.isArray(config.domains) ? config.domains : []
  const jobs = config.v8?.jobs ?? []
  const experts = config.experts ?? []
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [usage, setUsage] = React.useState({})

  /* usage counts (cards / requirements) come from GET /domains; reload whenever the registry or the card list changes */
  const cardCount = (state?.tasks ?? []).length
  React.useEffect(() => {
    let alive = true
    void api('/domains').then(out => {
      if (alive) setUsage(Object.fromEntries((out?.domains ?? []).map(entry => [entry.id, { cards: entry.cards, requirements: entry.requirements }])))
    }).catch(() => {})
    return () => { alive = false }
  }, [config.domains, cardCount])

  const withUsage = entry => ({ ...entry, ...(usage[entry.id] ?? {}) })
  const { active, archived } = splitDomains(domains)
  const jobName = id => (jobs.find(job => job.id === id)?.name ?? '')
  const expertName = id => { const found = experts.find(expert => expert.id === id); return found === undefined ? id : domainExpertLabel(found, ROLE_LABEL) }

  const save = async () => {
    if (draft === null) return
    const problem = validateDomainDraft(draft, domains)
    if (problem !== '') { setError(problem); return }
    setBusy(true); setError(null)
    try {
      await api('/domains/save', { domain: domainPayload(draft) })
      toast(draft.id ? `Saved domain "${draft.name}"` : `Added domain "${draft.name}"`)
      setDraft(null)
      await onChanged()
    } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  const archive = async (domain, archiving) => {
    if (archiving && !(await confirmDialog(`Archive the domain "${domain.name}"? Existing cards keep it; it is no longer offered in the Domain dropdowns.`, { title: 'Archive domain', okText: 'Archive' }))) return
    setBusy(true); setError(null)
    try {
      await api('/domains/archive', { id: domain.id, archived: archiving })
      toast(archiving ? `Archived "${domain.name}"` : `Restored "${domain.name}"`)
      await onChanged()
    } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })
  const toggleExpert = (id, on) => set('defaultExperts', on ? [...(draft.defaultExperts ?? []), id] : (draft.defaultExperts ?? []).filter(item => item !== id))
  const openEdit = domain => { setError(null); setDraft({ id: domain.id, name: domain.name, description: domain.description ?? '', defaultJob: domain.defaultJob ?? '', defaultExperts: [...(domain.defaultExperts ?? [])] }) }

  const row = (domain, muted) => {
    const entry = withUsage(domain)
    return h('div', { className: `${LISTROW}${muted ? ' opacity-70' : ''}`, key: domain.id, 'data-domain-row': domain.id, 'data-domain-status': domain.status === 'archived' ? 'archived' : 'active' },
      h('div', { className: LISTROW_MAIN },
        h('div', { className: LISTROW_TITLE }, domain.name,
          h(ChipField, { variant: muted ? 'gray' : 'lime', 'data-domain-chip': '' }, muted ? 'Archived' : 'Active'),
          domain.legacy === true ? h(ChipField, { variant: 'gray', title: 'Created from a value already used on existing cards' }, 'Imported') : null),
        domain.description ? h('div', { className: DESC }, domain.description) : null,
        h('div', { className: DESC, 'data-domain-usage': '' }, usageText(entry)),
        h('div', { className: DESC, 'data-domain-defaults': '' },
          `Default job: ${domain.defaultJob ? `${domain.defaultJob}${jobName(domain.defaultJob) ? ` · ${jobName(domain.defaultJob)}` : ''}` : 'None'}`,
          ` · Default experts: ${(domain.defaultExperts ?? []).length === 0 ? 'None' : domain.defaultExperts.map(expertName).join(', ')}`)),
      h('div', { className: LISTROW_ACTIONS },
        tipOf('Edit name, description and defaults', h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => openEdit(domain), 'data-domain-edit': domain.id }, 'Edit')),
        muted
          ? tipOf('Offer this domain in the dropdowns again', h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void archive(domain, false), 'data-domain-restore': domain.id }, 'Restore'))
          : tipOf('Stop offering this domain; existing cards keep it', h(Button, { variant: 'ghost', size: 'sm', disabled: busy || active.length <= 1, onClick: () => void archive(domain, true), 'data-domain-archive': domain.id }, 'Archive'))))
  }

  return h('div', { className: PANE, 'data-panel': 'domains' },
    h('div', { className: SECTION, 'data-section': 'domains' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Business domains'),
          h('div', { className: DESC, 'data-domains-hint': '' }, 'Domains feed the Domain dropdowns and expert routing (a card goes to an expert of the same domain). Archiving never deletes: existing cards keep their value, the domain just stops being offered.')),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => { setError(null); setDraft({ id: '', name: '', description: '', defaultJob: '', defaultExperts: [] }) }, 'data-domain-add': '' }, 'Add domain')),
      active.length === 0 ? h(EmptyState, { title: 'No active domains yet.' }) : h('div', { className: 'flex min-w-0 flex-col' }, active.map(domain => row(domain, false))),
      active.length === 1 ? h('div', { className: DESC }, 'The last active domain cannot be archived.') : null,
      error !== null && draft === null ? h('div', { className: ERR, role: 'alert', 'data-domains-error': '' }, error) : null,
      archived.length === 0 ? null : h(Disclosure, { id: 'domains-archived', defaultOpen: false, 'data-domains-archived': '', summary: h('span', { className: SECTION_TITLE }, `Archived (${archived.length})`) },
        h('div', { className: 'flex min-w-0 flex-col' }, archived.map(domain => row(domain, true))))),

    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit domain: ${draft.name || draft.id}` : 'Add domain',
      hint: 'Names are unique (case-insensitive). Defaults are used when a card of this domain is dispatched.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save(), 'data-domain-save': '' }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR, role: 'alert' }, error) : null,
      ],
    },
      fieldOf(h, 'Name', h(TextField, { value: draft.name, placeholder: 'Payments', 'aria-label': 'Domain name', onChange: e => set('name', e.target.value) })),
      fieldOf(h, 'Description', h(TextAreaField, { rows: 3, value: draft.description, placeholder: 'What this domain covers', 'aria-label': 'Domain description', onChange: e => set('description', e.target.value) })),
      fieldOf(h, 'Default job',
        h(SelectField, { size: 'md', value: draft.defaultJob ?? '', 'aria-label': 'Default job', onChange: e => set('defaultJob', e.target.value) },
          h('option', { value: '' }, 'None'),
          jobs.map(job => h('option', { key: job.id, value: job.id }, `${job.id} · ${job.name}${job.enabled === false ? ' (disabled)' : ''}`))),
        'Pre-selected as the current job for new cards of this domain (from Settings → Jobs & Agents).'),
      h('div', { className: C1 },
        h('div', { className: LABEL }, 'Default experts'),
        experts.length === 0
          ? h('div', { className: DESC }, 'Create some Experts first (Settings → Experts).')
          : h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-domain-experts': '' },
            experts.map(expert => h(CheckField, { key: expert.id, checked: (draft.defaultExperts ?? []).includes(expert.id), onChange: e => toggleExpert(expert.id, e.target.checked) }, domainExpertLabel(expert, ROLE_LABEL)))),
        h('div', { className: DESC }, 'Preferred for cards of this domain.'))),
  )
}
