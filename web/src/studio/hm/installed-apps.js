/* APPS → INSTALLED (P03A): the unified installed-app inventory, as a PROJECTION of the DSH host's own registry. Pure: no React, no window, no storage, no network.

   Where the facts come from (nothing is stored here):
     inventory  `remote.pluginInventory.list()`  the live Loader entries: entry id, module specifier, effective enablement, live Fiber phase, diagnostic
     bundles    `remote.pluginManager.listBundles()`  every installed bundle: name, version, source, official / optional / removable, selection (`enabled`), load `error`, the rows it declares
     panels     the host slot registry ('sidebar.panellist')  the panels the host is showing right now (Plugins, Automation tasks, and every plugin's panel)
     registry   app-registry.js  the SAME registration + pin contract the rail uses (core, app-like and plugin-panel apps; pin / unpin is its navigation preference)

   What it guarantees (tests/p03a-installed-apps.test.mjs pins each):
     - every installed built-in and third-party app is listed EXACTLY ONCE under one stable id; a duplicate the host reports is collapsed and said so;
     - the state is what the host reports: a disabled / failed / not-running app is never shown active, and an app the host did not confirm is "unknown", never "active";
     - a field the host does not report (a version, a source) says "not reported", never an invented value;
     - Open / Configure / Pin carry a specific disabled reason; install, enable, disable, update and remove stay in the host's Plugins page (a handoff, never a call from here);
     - an uninstalled marketplace entry is never in the installed list, and an installed app is never offered for reinstall;
     - a source that is loading / unavailable / denied / failed / stale says so and is never read as "nothing installed". */

import { STUDIO_PACKAGE, HOST_PANELS } from './host-capabilities.js'
import { appTarget } from './app-registry.js'
import { buildPath } from './routes.js'
import { scopeLabels } from './scope.js'

/** A successful read older than this is shown as stale (the registry changes outside this page, and there is no change subscription for it). */
export const INSTALLED_STALE_MS = 60000

/** Registry states. `tone` is for the dot colour only: the label is always text, never colour alone. `blocksOpen` says Open must explain instead of navigating. */
export const INSTALLED_STATES = Object.freeze({
  active: Object.freeze({ id: 'active', label: 'Active', tone: 'ok', blocksOpen: '' }),
  disabled: Object.freeze({ id: 'disabled', label: 'Disabled', tone: 'off', blocksOpen: 'It is disabled in the host. Enable it in Plugins first.' }),
  failed: Object.freeze({ id: 'failed', label: 'Failed to start', tone: 'bad', blocksOpen: 'The host reports that it failed to start. Review it in Plugins.' }),
  starting: Object.freeze({ id: 'starting', label: 'Starting', tone: 'wait', blocksOpen: 'It is still starting in the host.' }),
  stopping: Object.freeze({ id: 'stopping', label: 'Stopping', tone: 'wait', blocksOpen: 'It is being stopped by the host.' }),
  'not-running': Object.freeze({ id: 'not-running', label: 'Not running', tone: 'off', blocksOpen: 'The host reports no running instance of it.' }),
  'not-registered': Object.freeze({ id: 'not-registered', label: 'Not registered in the host', tone: 'bad', blocksOpen: 'The host panel registry does not list it.' }),
  unknown: Object.freeze({ id: 'unknown', label: 'Unknown (not confirmed by the host)', tone: 'unknown', blocksOpen: '' }),
})

const NOT_REPORTED = 'Not reported by the host'
const clip = (value, max = 160) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text }
const array = value => (Array.isArray(value) ? value : [])
const objectOf = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {})

/** Host display text is a string or `{ en, ... }`; the empty string when neither. */
export function installedText(value) {
  if (typeof value === 'string') return clip(value, 200)
  if (value !== null && typeof value === 'object') return clip(typeof value.en === 'string' ? value.en : Object.values(value).find(entry => typeof entry === 'string') ?? '', 200)
  return ''
}

const stateOf = (id, detail) => ({ ...INSTALLED_STATES[id], detail })

/* ── one source's honest status ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `source` = { status: idle|loading|ready|unavailable|denied|error, value?, at?, error?, reason? }. `usable` = there is a host answer to project (possibly stale). */
export function installedSourceView(source, now = 0) {
  const own = objectOf(source)
  const usable = own.value !== undefined
  const age = typeof own.at === 'number' ? Math.max(0, now - own.at) : 0
  const why = clip(own.error?.message ?? own.reason ?? '')
  if (own.status === 'ready') return age > INSTALLED_STALE_MS ? { id: 'stale', usable, label: 'Stale', detail: `Last read ${Math.round(age / 1000)} s ago; refresh to confirm.` } : { id: 'live', usable, label: 'Live', detail: '' }
  if (own.status === 'loading') return usable ? { id: 'stale', usable, label: 'Refreshing', detail: 'Showing the previous answer while the host is read again.' } : { id: 'loading', usable, label: 'Loading', detail: 'Reading the host registry…' }
  if (own.status === 'denied') return usable ? { id: 'stale', usable, label: 'Stale', detail: `The host refused the last read${why === '' ? '' : `: ${why}`}.` } : { id: 'denied', usable, label: 'Denied', detail: `The host did not allow this read${why === '' ? '' : `: ${why}`}.` }
  if (own.status === 'error') return usable ? { id: 'stale', usable, label: 'Stale', detail: `The last read failed${why === '' ? '' : `: ${why}`}.` } : { id: 'error', usable, label: 'Error', detail: `The host registry could not be read${why === '' ? '' : `: ${why}`}.` }
  if (own.status === 'unavailable') return { id: 'unavailable', usable, label: 'Unavailable', detail: why === '' ? 'The host service is not available in this runtime.' : why }
  return { id: 'idle', usable, label: 'Not read yet', detail: '' }
}

/* ── states ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The Loader entries that belong to a bundle: by the entry ids its rows carry (the host's own correlation), then by module specifier. */
export function installedBundleEntries(bundle, entries) {
  const list = array(entries)
  if (bundle === undefined || bundle === null) return []
  const rowIds = new Set(array(bundle.rows).map(row => row?.entryId).filter(id => typeof id === 'string' && id !== ''))
  const modules = new Set([bundle.name, ...array(bundle.rows).map(row => row?.moduleName)].filter(name => typeof name === 'string' && name !== ''))
  return list.filter(entry => rowIds.has(entry.entryId) || modules.has(entry.moduleName) || [...modules].some(name => String(entry.moduleName).startsWith(`${name}/`)))
}

/** A bundle's truthful state from the host's selection + load error + live phases. `entries` = null when the live inventory could not be read. */
export function installedBundleState(bundle, entries) {
  const live = entries !== null && entries !== undefined
  if (bundle !== undefined && bundle !== null) {
    if (bundle.error !== undefined && bundle.error !== null) return stateOf('failed', clip(bundle.error.message ?? bundle.error.code ?? 'The host could not load this bundle.'))
    if (bundle.enabled !== true) return stateOf('disabled', 'Switched off in the host profile; it stays installed.')
    if (bundle.availability === 'missing') return stateOf('failed', 'Selected in the host profile, but its files are missing.')
  }
  const own = bundle === undefined || bundle === null ? array(entries) : installedBundleEntries(bundle, entries)
  if (!live) return stateOf('unknown', 'The live host inventory is not available, so whether it is running is not confirmed.')
  if (own.length === 0) return stateOf('unknown', 'The host reports no Loader entry for it, so whether it is running is not confirmed.')
  const enabled = own.filter(entry => entry.enabled === true)
  if (enabled.length === 0) return stateOf('disabled', 'Every entry it contributes is disabled in the host.')
  const failed = enabled.find(entry => entry.fiberPhase === 'failed')
  if (failed !== undefined) return stateOf('failed', clip(failed.diagnostic ?? 'An entry failed to start.'))
  if (enabled.some(entry => entry.fiberPhase === 'pending' || entry.fiberPhase === 'loading')) return stateOf('starting', 'The host is loading it.')
  if (enabled.some(entry => entry.fiberPhase === 'unloading')) return stateOf('stopping', 'The host is unloading it.')
  if (enabled.every(entry => entry.fiberPhase === 'active')) return stateOf('active', `Running in the host (${enabled.length} ${enabled.length === 1 ? 'entry' : 'entries'}).`)
  return stateOf('not-running', 'The host reports no live instance.')
}

/* ── identity / correlation ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const baseName = name => String(name).split('/').pop()

/** The ONE bundle whose own identifiers equal this panel id (bundle name, its unscoped name, a row id or a Loader entry id), or undefined. The host does not report which bundle contributes a panel, so no fuzzier match is made. */
export function installedPanelOwner(panelId, bundles) {
  const wanted = String(panelId)
  const owners = array(bundles).filter(bundle => bundle.name === wanted || baseName(bundle.name) === wanted
    || array(bundle.rows).some(row => row?.rowId === wanted || row?.entryId === wanted))
  return owners.length === 1 ? owners[0] : undefined
}

const bundleKey = bundle => `plugin:${bundle.name}`
const initialOf = label => (String(label).match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase()

/** A bundle the page lists: the host has it (files readable, declared or selected), and the host does not hide it by default (an unsupported platform) unless it is installed or selected. */
export const installedBundleListed = bundle => (bundle.availability !== 'missing' || bundle.installed === true || bundle.enabled === true)
  && !(bundle.listedByDefault === false && bundle.installed !== true && bundle.enabled !== true)

/** Built into the DSH installation (supplied by it), versus an add-on someone installed into the profile. */
export const installedBundleBuiltIn = bundle => bundle.availability === 'installation'

/* ── actions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const off = reason => ({ disabled: true, reason, run: null })
const on = run => ({ disabled: false, reason: '', run })

/** Open: a route app navigates, a panel app selects its host panel, a host row opens its host page. A state that is not usable explains instead. */
function openAction(app, state, bridge, scope) {
  const blocked = INSTALLED_STATES[state.id].blocksOpen
  if (blocked !== '') return { id: 'open', label: 'Open', ...off(blocked) }
  if (app.surface !== undefined) {
    const target = appTarget(app, scope)
    return { id: 'open', label: 'Open', ...on({ kind: 'route', appId: app.id, path: target.path, panelId: target.panelId }) }
  }
  if (app.panelId !== undefined) {
    const availability = bridge.callAvailability('layout', 'selectPanel')
    return { id: 'open', label: 'Open', ...(availability.available ? on({ kind: 'call', service: 'layout', method: 'selectPanel', args: [app.panelId] }) : off(availability.reason)) }
  }
  const entryId = { plugins: 'plugins-installed', 'automation-tasks': 'automation-tasks' }[app.host]
  const availability = entryId === undefined ? { available: false, reason: 'This host row has no bridge.' } : bridge.availability(entryId)
  return { id: 'open', label: 'Open', ...(availability.available ? on({ kind: 'entry', entryId }) : off(availability.reason)) }
}

/** Configure: the REAL settings destination. A built-in Studio app → Studio's settings; an installed bundle → its page in the host Plugins; a host row says where it is configured. */
function configureAction(row, bridge, scope) {
  if (row.owner === 'studio') return { id: 'configure', label: 'Configure', ...on({ kind: 'route', path: buildPath({ ...scope, surfaceId: 'workspace-settings' }), panelId: '' }) }
  if (row.owner === 'host') {
    return { id: 'configure', label: 'Configure', ...off(row.registryId === 'plugins'
      ? 'Plugins is the host\'s management page. Open it and choose a plugin to configure.'
      : 'Automation tasks are created and edited on the host Automation tasks page. Use Open.') }
  }
  if (row.bundleName === null) return { id: 'configure', label: 'Configure', ...off('The host does not report which plugin contributes this panel, so its settings page cannot be located. Open Plugins and find it there.') }
  const availability = bridge.callAvailability('pluginNavigation', 'openBundle')
  return { id: 'configure', label: 'Configure', ...(availability.available ? on({ kind: 'call', service: 'pluginNavigation', method: 'openBundle', args: [row.bundleName] }) : off(availability.reason)) }
}

/** Lifecycle handoff: install / enable / disable / update / remove are the HOST's, with its permissions and confirmations. This only opens the host page. */
function manageAction(row, bridge) {
  const name = row.owner === 'studio' ? STUDIO_PACKAGE : row.bundleName
  if (row.owner === 'host' || name === null || name === undefined) return null
  if (row.owner !== 'studio' && row.state.id === 'active') return null
  const label = { disabled: 'Enable in Plugins', failed: 'Review in Plugins', 'not-running': 'Review in Plugins' }[row.state.id] ?? 'Manage in Plugins'
  const availability = bridge.callAvailability('pluginNavigation', 'openBundle')
  return { id: 'manage', label, ...(availability.available ? on({ kind: 'call', service: 'pluginNavigation', method: 'openBundle', args: [name] }) : off(availability.reason)) }
}

/** Pin / Unpin: the registry's navigation preference. It installs, enables and authorises nothing. */
function pinAction(row, registry) {
  const label = row.pinned ? 'Unpin' : 'Pin to rail'
  const id = row.pinned ? 'unpin' : 'pin'
  if (row.registryId === null) return { id: 'pin', label: 'Pin to rail', ...off(row.state.id === 'disabled' ? 'Its panel is not registered while it is disabled. Enable it in Plugins to pin it.' : 'This plugin contributes no panel or route the host reports, so there is nothing to pin.') }
  const app = registry.find(entry => entry.id === row.registryId)
  if (app === undefined) return { id, label, ...off('The app is not registered right now.') }
  if (app.pinnable !== true) return { id, label, ...off(`${app.label} is a host entry and stays in More.`) }
  return { id, label, ...on({ kind: 'pin', appId: app.id, pin: !row.pinned }) }
}

/* ── the projection ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * @param apps       the registry snapshot's apps (app-registry.js getSnapshot().apps)
 * @param isPinned   id => boolean (registry.isPinned)
 * @param host       { inventory, bundles, panels } source records (installed-store.js getSnapshot())
 * @param bridge     host-bridge.js (callAvailability / availability)
 * @param scope      { workspaceId, locationId }
 */
export function installedProject({ apps, isPinned, host, bridge, scope, now = 0 }) {
  const sources = { inventory: installedSourceView(host?.inventory, now), bundles: installedSourceView(host?.bundles, now), panels: installedSourceView(host?.panels, now) }
  const entries = sources.inventory.usable ? array(host.inventory.value?.entries) : null
  const rawBundles = sources.bundles.usable ? array(host.bundles.value) : null
  const panelList = sources.panels.usable ? array(host.panels.value) : null
  const notices = []

  /* The host reports each bundle once; if it ever repeats one, keep the first and say so (never list an app twice). */
  const seen = new Map()
  let duplicates = 0
  for (const bundle of array(rawBundles)) { if (seen.has(bundle.name)) duplicates += 1; else seen.set(bundle.name, bundle) }
  const bundles = rawBundles === null ? null : [...seen.values()]
  if (duplicates > 0) notices.push({ id: 'duplicate-report', tone: 'warn', text: `The host listed ${duplicates} bundle${duplicates === 1 ? '' : 's'} more than once. Each app is shown once.` })

  const studioBundle = bundles?.find(bundle => bundle.name === STUDIO_PACKAGE)
  const studioState = installedBundleState(studioBundle ?? (entries === null ? undefined : { name: STUDIO_PACKAGE, enabled: true, rows: [] }), entries)
  const installSource = bundle => {
    if (bundle === undefined) return NOT_REPORTED
    if (typeof bundle.source === 'string' && bundle.source !== '') return bundle.source
    return { installation: 'Shipped with the DSH installation', profile: 'Profile package (location not reported)', missing: 'Package files missing' }[bundle.availability] ?? NOT_REPORTED
  }
  const versionOf = bundle => (typeof bundle?.version === 'string' && bundle.version !== '' ? { text: bundle.version, reported: true } : { text: NOT_REPORTED, reported: false })

  const rows = []
  const used = new Set()
  const pushRow = partial => {
    if (rows.some(row => row.id === partial.id)) return
    const base = { installed: true, ...partial }
    const row = { ...base, pinned: base.registryId === null ? false : isPinned(base.registryId) === true }
    const registryApp = base.registryId === null ? undefined : array(apps).find(app => app.id === base.registryId)
    row.placement = base.registryId === null ? 'No rail entry' : registryApp?.pinnable !== true ? 'In More (fixed)' : row.pinned ? 'Pinned to rail' : 'In More'
    row.actions = {
      open: row.openOverride ?? openAction(row.app ?? { surface: undefined, panelId: undefined }, row.state, bridge, scope),
      configure: configureAction(row, bridge, scope),
      manage: manageAction(row, bridge),
      pin: pinAction(row, array(apps)),
    }
    delete row.app
    delete row.openOverride
    rows.push(row)
  }

  /* 1. The registered apps: Studio's built-in apps, the host's own rows, and the plugin panels the host shows. */
  for (const app of array(apps)) {
    if (app.owner === 'studio') {
      pushRow({
        id: app.id, registryId: app.id, label: app.label, description: app.hint ?? '', owner: 'studio', classification: 'built-in', classificationLabel: 'Built-in', origin: 'Studio',
        version: versionOf(studioBundle), source: { text: `Studio plugin ${STUDIO_PACKAGE} · ${installSource(studioBundle)}`, reported: studioBundle !== undefined }, bundleName: STUDIO_PACKAGE,
        state: studioState, scaffold: app.stub === true, removal: 'Built-in app: it cannot be removed. The Studio plugin that provides it is managed in host Plugins.', app,
      })
    } else if (app.owner === 'host') {
      const panelId = { plugins: HOST_PANELS.plugins, 'automation-tasks': HOST_PANELS.schedules }[app.host]
      const state = panelList === null ? stateOf('unknown', 'The host panel registry could not be read, so whether this host page is registered is not confirmed.')
        : panelList.some(panel => panel.id === panelId) ? stateOf('active', 'Registered in the host sidebar.') : stateOf('not-registered', 'The host panel registry does not list it.')
      pushRow({
        id: app.id, registryId: app.id, label: app.label, description: app.hint ?? '', owner: 'host', classification: 'built-in', classificationLabel: 'Built-in', origin: 'DSH host',
        version: { text: NOT_REPORTED, reported: false }, source: { text: 'The DSH host (built in)', reported: true }, bundleName: null,
        state, scaffold: false, removal: 'Part of the DSH host: it cannot be removed.', app,
      })
    } else if (app.panelId !== undefined) {
      const owner = bundles === null ? undefined : installedPanelOwner(app.panelId, bundles)
      if (owner !== undefined) used.add(owner.name)
      const bundleState = owner === undefined ? undefined : installedBundleState(owner, entries)
      /* The panel registry is the only witness that a plugin panel is registered: if it could not be read, the panel app is UNKNOWN, never active. */
      const panelState = panelList === null
        ? stateOf('unknown', 'The host panel registry could not be read, so whether this panel is registered is not confirmed.')
        : bundleState !== undefined && !['active', 'unknown'].includes(bundleState.id) ? bundleState
        : stateOf('active', owner === undefined ? 'Its panel is registered in the host; the plugin that contributes it is not reported.' : 'Its panel is registered in the host.')
      const state = panelState
      pushRow({
        id: owner === undefined ? app.id : bundleKey(owner), registryId: app.id, label: owner === undefined ? app.label : installedText(owner.meta?.title) || app.label, description: owner === undefined ? 'A plugin panel in the host sidebar.' : installedText(owner.meta?.description) || owner.description || 'A plugin panel in the host sidebar.',
        owner: 'plugin', classification: owner !== undefined && installedBundleBuiltIn(owner) ? 'built-in' : 'third-party', classificationLabel: owner !== undefined && installedBundleBuiltIn(owner) ? 'Built-in' : 'Third-party', origin: owner === undefined ? 'Plugin (not reported)' : owner.official === true ? 'DSH official add-on' : 'Plugin',
        version: owner === undefined ? { text: NOT_REPORTED, reported: false } : versionOf(owner), source: { text: owner === undefined ? NOT_REPORTED : installSource(owner), reported: owner !== undefined && typeof owner.source === 'string' }, bundleName: owner?.name ?? null,
        state, scaffold: false, removal: owner === undefined ? 'Removed by uninstalling the plugin that contributes it, in host Plugins.' : removalOf(owner), app,
      })
    }
  }

  /* 2. Every other installed bundle (a plugin with no panel of its own, or one whose panel is not up): each once, from the host's bundle list. */
  let hidden = 0
  for (const bundle of array(bundles)) {
    if (bundle.name === STUDIO_PACKAGE || used.has(bundle.name)) continue
    if (!installedBundleListed(bundle)) { if (bundle.listedByDefault === false) hidden += 1; continue } // an uninstalled catalog entry is the Marketplace's, not a hidden one
    const builtIn = installedBundleBuiltIn(bundle)
    const label = installedText(bundle.meta?.title) || bundle.name
    const state = installedBundleState(bundle, entries)
    /* A disabled bundle contributes no panel: its row carries the same id as when it was enabled and its pin preference returns with the panel. */
    pushRow({
      id: bundleKey(bundle), registryId: null, label, description: installedText(bundle.meta?.description) || clip(bundle.description ?? '', 200), owner: 'plugin', classification: builtIn ? 'built-in' : 'third-party',
      classificationLabel: builtIn ? 'Built-in' : 'Third-party', origin: builtIn ? 'DSH installation' : bundle.official === true ? 'DSH official add-on' : 'Plugin',
      version: versionOf(bundle), source: { text: installSource(bundle), reported: typeof bundle.source === 'string' || bundle.availability !== undefined }, bundleName: bundle.name,
      state, scaffold: false, removal: removalOf(bundle), app: undefined,
      openOverride: { id: 'open', label: 'Open', ...off(INSTALLED_STATES[state.id].blocksOpen !== '' ? INSTALLED_STATES[state.id].blocksOpen : 'This plugin contributes no panel or route the host reports, so there is nothing to open here. Use Configure for its page in Plugins.') },
    })
  }
  if (hidden > 0) notices.push({ id: 'hidden-by-host', tone: 'info', text: `${hidden} bundle${hidden === 1 ? ' is' : 's are'} not listed by the host by default (for example an unsupported platform) and ${hidden === 1 ? 'is' : 'are'} not shown here.` })

  /* What the sources let us say about the rest. */
  if (bundles === null) notices.push({ id: 'bundles-missing', tone: sources.bundles.id === 'loading' ? 'info' : 'warn', text: `${sources.bundles.id === 'loading' ? 'Reading the host plugin list…' : `Installed plugins cannot be listed: ${sources.bundles.detail}`} Plugins other than the built-in apps are not shown, which does not mean none is installed.` })
  if (entries === null && sources.inventory.id !== 'loading') notices.push({ id: 'inventory-missing', tone: 'warn', text: `The live host inventory is not available: ${sources.inventory.detail} States the host did not confirm are shown as unknown, never as active.` })
  if (panelList === null && sources.panels.id !== 'loading') notices.push({ id: 'panels-missing', tone: 'warn', text: `The host panel registry could not be read: ${sources.panels.detail}` })
  for (const source of ['bundles', 'inventory']) if (sources[source].id === 'stale') notices.push({ id: `${source}-stale`, tone: 'warn', text: `The host ${source === 'bundles' ? 'plugin list' : 'inventory'} is stale: ${sources[source].detail}` })

  const count = predicate => rows.filter(predicate).length
  const summary = {
    total: rows.length, builtIn: count(row => row.classification === 'built-in'), thirdParty: count(row => row.classification === 'third-party'),
    active: count(row => row.state.id === 'active'), disabled: count(row => row.state.id === 'disabled'), failed: count(row => row.state.id === 'failed' || row.state.id === 'not-registered'),
    unknown: count(row => row.state.id === 'unknown'), other: count(row => ['starting', 'stopping', 'not-running'].includes(row.state.id)),
  }
  return {
    scope: scopeLabels(scope?.workspaceId, scope?.locationId), sources, rows, summary, notices,
    thirdPartyKnown: bundles !== null, thirdPartyEmpty: bundles !== null && count(row => row.classification === 'third-party') === 0,
    marketplace: installedMarketplace({ host, installedRows: rows, bridge, now }),
  }
}

function removalOf(bundle) {
  if (bundle.removable === true) return 'Removable in host Plugins (the host asks for confirmation).'
  if (bundle.removable === false) return bundle.optional === true ? 'Shipped with DSH: it can be switched off but not removed.' : 'The host does not allow removing it.'
  return `Removal: ${NOT_REPORTED.toLowerCase()}.`
}

/* ── marketplace ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Discoverable bundles the host knows that are NOT installed. An installed bundle never appears here (no duplicate reinstall), and nothing here is in the installed list. */
export function installedMarketplace({ host, installedRows, bridge, now = 0 }) {
  const view = installedSourceView(host?.bundles, now)
  const installedNames = new Set(installedRows.map(row => row.bundleName).filter(Boolean))
  const bundles = view.usable ? array(host.bundles.value) : null
  const availability = bridge.callAvailability('pluginNavigation', 'openList')
  const entries = array(bundles).filter(bundle => !installedNames.has(bundle.name) && bundle.installed !== true && bundle.enabled !== true && bundle.availability === 'missing' && bundle.listedByDefault !== false)
  const unique = [...new Map(entries.map(bundle => [bundle.name, bundle])).values()]
  return {
    source: view,
    known: bundles !== null,
    installedCount: installedRows.length,
    entries: unique.map(bundle => ({
      id: `market:${bundle.name}`, bundleName: bundle.name, label: installedText(bundle.meta?.title) || bundle.name, description: installedText(bundle.meta?.description) || clip(bundle.description ?? '', 200),
      version: typeof bundle.installTarget?.version === 'string' ? { text: bundle.installTarget.version, reported: true } : { text: NOT_REPORTED, reported: false },
      source: bundle.official === true ? 'DSH official catalog (no registry is contacted to list it)' : NOT_REPORTED, installed: false, stateLabel: 'Not installed',
      install: { id: 'install', label: 'Open Plugins to install', ...(availability.available ? on({ kind: 'call', service: 'pluginNavigation', method: 'openList', args: [] }) : off(availability.reason)) },
    })),
  }
}

/* ── running an action ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Run one action of one row, FAIL CLOSED. `project()` returns the CURRENT projection, so a click on a stale card, or a direct call, re-checks the state now: a disabled / unknown-id action is refused and nothing is called.
 * deps: { navigate(path), bridge, registry }. Returns { ok, message }.
 */
export function installedInvoke({ project, rowId, actionId, deps }) {
  const projection = project()
  const row = [...projection.rows, ...(projection.marketplace?.entries ?? [])].find(entry => entry.id === rowId)
  if (row === undefined) return { ok: false, message: 'That app is not in the host registry right now.' }
  /* Pin / Unpin are two named intents: repeating one that already holds is a harmless no-op (a double click, a stale card), never a toggle back. */
  if ((actionId === 'pin' || actionId === 'unpin') && row.actions?.pin !== undefined && row.actions.pin.id !== actionId && row.actions.pin.disabled !== true) return { ok: true, message: actionId === 'pin' ? 'Already pinned: nothing changed.' : 'Already unpinned: nothing changed.' }
  const action = actionId === 'unpin' ? row.actions?.pin : row.actions?.[actionId] ?? (actionId === 'install' ? row.install : undefined)
  if (action === undefined || action === null) return { ok: false, message: 'That action does not exist for this app.' }
  if (action.disabled === true || action.run === null) return { ok: false, message: action.reason || 'That action is not available.' }
  const run = action.run
  if (run.kind === 'pin') {
    const outcome = run.pin ? deps.registry.pin(run.appId) : deps.registry.unpin(run.appId)
    return { ok: outcome.ok === true, message: outcome.reason ?? '' }
  }
  if (run.kind === 'route') {
    if (run.appId === 'chat') deps.bridge.call('layout', 'selectPanel', null)
    deps.navigate(run.path)
    if (run.panelId !== '' && run.appId !== 'chat') deps.bridge.call('layout', 'selectPanel', run.panelId)
    return { ok: true, message: '' }
  }
  if (run.kind === 'call') { const outcome = deps.bridge.call(run.service, run.method, ...run.args); return { ok: outcome.ok === true, message: outcome.message ?? '' } }
  if (run.kind === 'entry') { const outcome = deps.bridge.run(run.entryId); return { ok: outcome.ok === true, message: outcome.message ?? '' } }
  return { ok: false, message: 'Unknown action.' }
}
