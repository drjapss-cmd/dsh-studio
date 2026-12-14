/* The React half of the Session composition (?hmNav=session). Every component here is rendered by the HOST's React (the `conversation.view`, `sidebar.right.pane.tab`
   and `main` seats are rendered by the host), so they are built from the `hostReact` the plugin factory is given, never from the bundled copy. The page itself is
   still the bundled Studio page, mounted through the existing bridge (bridge.jsx): ALL of its behaviour, routing, scope dropdowns, badges and tests are reused.

   Plain inline styles only: these components sit OUTSIDE the Studio scope ([data-dsh-studio]), so Studio's Tailwind classes do not apply to them. */

import {
  HM_PLACEHOLDER_NOTE, hmInspectorModel, hmPlaceholderModel, hmStudioHeaders, hmViewIdForPanel, hmWorkItemFromHash,
} from './session-mode.js'

const BOX = { padding: 16, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.5 }
const MUTED = { opacity: 0.7, fontSize: 12 }
const BUTTON = { padding: '4px 10px', borderRadius: 8, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' }

/**
 * The conversation view of ONE destination. `Bridge` mounts the Studio page for that destination (createBridge(..., { pageProps: { nativePanel, switchPanel, workbench } })).
 * The host unmounts a view when another tab is selected, so page state lives in the address (`#hm:`) and in the route memory the page already has.
 * Selecting another destination from inside the page (a link from Chat to a project) goes through the host's own `openView`, held in `holder` for the bridge's `switchPanel`.
 */
export function createSessionView({ hostReact, Bridge, view, runtime, requests, holder }) {
  const h = hostReact.createElement
  function HmSessionView(props) {
    const sessionId = props?.sessionId
    holder.openView = typeof props?.openView === 'function' ? props.openView : null
    const ours = runtime.isDedicated(sessionId)
    hostReact.useEffect(() => {
      if (!ours) return undefined
      const take = () => {
        const wanted = requests.peek()
        if (wanted === '') return
        if (wanted === view.id) { requests.clear(); return }
        if (holder.openView !== null) { requests.clear(); holder.openView(wanted, '') }
      }
      take()
      return requests.subscribe(take)
    }, [ours, sessionId])
    hostReact.useEffect(() => {
      // the host leaves a one-shot focus request for the view it opened; this page has no focus target, so acknowledge it
      if (props?.viewRequest?.view === view.id && typeof props?.completeViewRequest === 'function') props.completeViewRequest()
    }, [props?.viewRequest])
    if (!ours) {
      return h('div', { 'data-hm-session-view': view.id, 'data-hm-session-foreign': 'true', style: BOX },
        h('strong', null, `${view.label} is part of the HeyMogul session`),
        h('div', { style: MUTED }, 'HeyMogul pages open only inside the one dedicated HeyMogul session, not in this conversation.'),
        h('div', null, h('button', { type: 'button', className: 'rounded-lg', style: BUTTON, onClick: () => { void runtime.openDestination(view.panelId).catch(() => {}) } }, `Open ${view.label} in the HeyMogul session`)))
    }
    return h('div', { 'data-hm-session-view': view.id, style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, flex: '1 1 auto' } }, h(Bridge))
  }
  HmSessionView.displayName = `HmSessionView(${view.id})`
  return HmSessionView
}

/** The `main` panel behind a left row: it never shows a page, it only sends the person to the dedicated Session and its view, then shows a one-line status. */
export function createSessionRowPanel({ hostReact, panel, runtime }) {
  const h = hostReact.createElement
  function HmSessionRowPanel() {
    const [attempt, setAttempt] = hostReact.useState(0)
    const [failure, setFailure] = hostReact.useState('')
    hostReact.useEffect(() => {
      let alive = true
      setFailure('')
      runtime.openDestination(panel.id).catch(error => { if (alive) setFailure(error instanceof Error ? error.message : String(error)) })
      return () => { alive = false }
    }, [attempt])
    if (failure !== '') {
      return h('div', { 'data-hm-session-row': panel.id, 'data-hm-session-row-state': 'error', role: 'alert', style: BOX },
        h('strong', null, `${panel.label} could not be opened`),
        h('div', { style: MUTED }, failure),
        h('div', null, h('button', { type: 'button', className: 'rounded-lg', style: BUTTON, onClick: () => setAttempt(value => value + 1) }, 'Try again')))
    }
    return h('div', { 'data-hm-session-row': panel.id, 'data-hm-session-row-state': 'opening', role: 'status', style: BOX }, `Opening ${panel.label} in the HeyMogul session…`)
  }
  HmSessionRowPanel.displayName = `HmSessionRowPanel(${panel.id})`
  return HmSessionRowPanel
}

/** The `switchPanel` the page calls when its own route moved to another destination. Returns true when a view was asked for. */
export function hmSwitchPanelFor(holder) {
  return panelId => {
    const viewId = hmViewIdForPanel(panelId)
    if (viewId === '' || typeof holder.openView !== 'function') return false
    holder.openView(viewId, '')
    return true
  }
}

/** Right-drawer body: the card that is open in the page. Reads the address and /studio-api/state; says plainly when it cannot. */
export function createInspectorTab({ hostReact, env }) {
  const h = hostReact.createElement
  function HmInspectorTab() {
    const [hash, setHash] = hostReact.useState(() => env.getHash())
    const [load, setLoad] = hostReact.useState({ tasks: null, failed: '' })
    const [reload, setReload] = hostReact.useState(0)
    hostReact.useEffect(() => env.onHash(() => setHash(env.getHash())), [])
    const workItem = hmWorkItemFromHash(hash)
    hostReact.useEffect(() => {
      if (workItem === '') return undefined
      let alive = true
      setLoad({ tasks: null, failed: '' })
      env.fetchTasks(hmStudioHeaders(env.storage)).then(
        tasks => { if (alive) setLoad({ tasks, failed: '' }) },
        error => { if (alive) setLoad({ tasks: null, failed: error instanceof Error ? error.message : String(error) }) })
      return () => { alive = false }
    }, [workItem, reload])
    const model = hmInspectorModel({ workItem, tasks: load.tasks, failed: load.failed })
    return h('div', { 'data-hm-inspector': model.state, style: BOX },
      h('strong', null, 'Inspector'),
      h('div', { 'data-hm-inspector-title': '' }, model.title),
      model.state === 'found'
        ? h('div', { style: MUTED }, [model.code !== '' ? model.code : '', model.id, model.status].filter(value => value !== '').join(' · '))
        : (model.id !== undefined ? h('div', { style: MUTED }, model.id) : null),
      model.detail !== '' ? h('div', { style: MUTED }, model.detail) : null,
      workItem !== '' ? h('div', null, h('button', { type: 'button', className: 'rounded-lg', style: BUTTON, onClick: () => setReload(value => value + 1) }, 'Refresh')) : null)
  }
  HmInspectorTab.displayName = 'HmInspectorTab'
  return HmInspectorTab
}

/** Right-drawer body for Side chat and Start here: a labelled placeholder. Nothing here talks to a model. */
export function createPlaceholderTab({ hostReact, kind }) {
  const h = hostReact.createElement
  const model = hmPlaceholderModel(kind)
  function HmPlaceholderTab() {
    return h('div', { 'data-hm-placeholder': kind, style: BOX }, h('strong', null, model.title), h('div', { style: MUTED }, HM_PLACEHOLDER_NOTE))
  }
  HmPlaceholderTab.displayName = `HmPlaceholderTab(${kind})`
  return HmPlaceholderTab
}
