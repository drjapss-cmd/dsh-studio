/* Pure decisions of the HeyMogul shell (no React, no DOM, no BoardUI), so Node tests cover them and shell.js only renders.

   Everything the shell has to DECIDE lives here: which layout a width gives, what the synthetic-data badge says, which path a scope switch /
   account entry opens, and which rows the account menu has. */

import { ACCOUNT_MENU, STUDIO_GROUP_RETIRED, STUDIO_MENU, activeRailId, CORE_RAIL, OVERFLOW_MODULES } from './nav.js'
import { buildPath, surfaceById, withScope } from './routes.js'
import { findLocation, findWorkspace, firstLocationOf } from './scope.js'

/* Widths are the SHELL'S OWN width (the panel sits inside the dsh page, so the window width says nothing about it). */
export const MOBILE_MAX_WIDTH = 640 // below this the shell uses the mobile layout (compact header, scope sheet)
export const WIDE_MIN_WIDTH = 1100 // at/above this: full synthetic sentence, wordmark, route path pill, workspace tier chip
export const WIDE_WITH_EXTRAS_MIN_WIDTH = 1360 // with `headerExtras` the full sentence needs more room before it would crowd the Create button
export const PHONE_FRAME_WIDTH = 390 // the Phone preview frame
export const MIN_TARGET = 44 // px: the minimum touch target on the mobile layout

export const SYNTHETIC_FULL = 'Prototype — synthetic data — no real external effects'
export const SYNTHETIC_SHORT = 'Synthetic prototype'

export const VIEWPORTS = Object.freeze(['desktop', 'phone'])

const finiteWidth = width => (Number.isFinite(Number(width)) && width !== null && width !== '' ? Number(width) : undefined)

/** 'desktop' | 'mobile'. A narrow shell is always mobile; the Phone preview forces mobile in a wide one. An unmeasured width is desktop. */
export function layoutFor(width, viewportPreview = 'desktop') {
  const measured = finiteWidth(width)
  if (measured !== undefined && measured < MOBILE_MAX_WIDTH) return 'mobile'
  return viewportPreview === 'phone' ? 'mobile' : 'desktop'
}

/** The Desktop | Phone toggle only means something while the panel is wide enough for both; below that it would do nothing, so it is hidden. */
export function viewportToggleVisible(width) {
  const measured = finiteWidth(width)
  return measured === undefined || measured >= MOBILE_MAX_WIDTH
}

/** Width from which the full synthetic sentence fits. Optional header extras (theme switch, session chip…) take room, so the sentence waits for more of it. */
export const fullBadgeMinWidth = (hasExtras = false) => (hasExtras === true ? WIDE_WITH_EXTRAS_MIN_WIDTH : WIDE_MIN_WIDTH)

/** What the header may show at this width / layout. */
export function headerModel(width, layout, { hasExtras = false } = {}) {
  const measured = finiteWidth(width)
  const wide = layout === 'desktop' && (measured === undefined || measured >= WIDE_MIN_WIDTH)
  return {
    wordmark: wide,
    workspaceTier: wide,
    paletteLabel: layout === 'desktop' && (measured === undefined || measured >= 900),
    badgeFull: syntheticBadgeText(width, layout, { hasExtras }).full === true,
  }
}

/** The synthetic-data badge: `text` is what is drawn, `sentence` is the full sentence (aria-label / title), `full` says whether text is the sentence. */
export function syntheticBadgeText(width, layout, { hasExtras = false } = {}) {
  const measured = finiteWidth(width)
  const full = layout === 'desktop' && (measured === undefined || measured >= fullBadgeMinWidth(hasExtras))
  return { text: full ? SYNTHETIC_FULL : SYNTHETIC_SHORT, sentence: SYNTHETIC_FULL, full }
}

/** The number drawn in a badge bubble. Only positive counts draw one. */
export function badgeText(count) {
  const n = Math.floor(Number(count))
  if (!Number.isFinite(n) || n <= 0) return ''
  return n > 99 ? '99+' : String(n)
}

/** Canonical path for a destination inside the route's CURRENT scope. */
export function railPath(route, surfaceId, query = {}, params = {}) {
  return buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId, params, query })
}

/**
 * Path for choosing a workspace (and optionally a location) in the pickers; the current surface is kept. Single selection only: a canonical route names
 * exactly one workspace and one location. A workspace switch lands on that workspace's FIRST location (never another workspace's location).
 * Returns null for an unknown workspace or a location that does not belong to it, so the caller never navigates to an invalid scope.
 */
export function scopeSwitchPath(route, workspaceId, locationId) {
  if (findWorkspace(workspaceId) === undefined) return null
  const location = locationId === undefined || locationId === null || locationId === ''
    ? firstLocationOf(workspaceId)
    : findLocation(workspaceId, locationId)
  if (location === undefined) return null
  return withScope(route, workspaceId, location.id)
}

/** Which rail entry is highlighted: { activeId: core id | 'more' | '', moreActive }. (No pin preferences since D22: a More module is never a rail item.) */
export function railActiveState(route) {
  const railId = route?.surface?.rail ?? surfaceById(route?.surfaceId)?.rail ?? ''
  const activeId = activeRailId(railId)
  return { activeId, moreActive: activeId === 'more' }
}

/** The declared account rows { id, label, result: 'disabled'|'navigate', reason, hint, surface?, query? }. A 'navigate' row opens its surface with its query; a 'disabled' row (generic support) carries its reason. */
export function accountMenuModel() {
  return ACCOUNT_MENU.map(entry => ({
    id: entry.id, label: entry.label, result: entry.result, reason: entry.reason ?? '', hint: entry.hint ?? '',
    ...(entry.surface === undefined ? {} : { surface: entry.surface }),
    ...(entry.query === undefined ? {} : { query: { ...entry.query } }),
  }))
}

/** The path an account row opens inside the route's current scope, or '' for a row that does not navigate. */
export function accountRowPath(route, row) {
  return row?.result === 'navigate' && typeof row.surface === 'string' ? railPath(route, row.surface, row.query ?? {}, row.params ?? {}) : ''
}

const text = value => (typeof value === 'string' ? value.trim() : '')

/** Only links the shell may render as <a href>: same-origin paths, http(s), blob: and in-page hashes. Never javascript:, data: or protocol-relative. */
export function safeHref(href) {
  const value = text(href)
  if (value === '' || /[\u0000-\u001f\s]/.test(value)) return ''
  if (value.startsWith('//')) return ''
  return /^(\/|\.\/|#|https?:|blob:)/i.test(value) ? value : ''
}

/** Entries with an id and a label; `href` (when given) must be safe, otherwise the entry becomes a plain button. Anything else is dropped. */
export function sanitizeActions(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const entry of list) {
    const id = text(entry?.id)
    const label = text(entry?.label)
    if (id === '' || label === '' || seen.has(id)) continue
    seen.add(id)
    const href = safeHref(entry?.href)
    out.push({ id, label, hint: text(entry?.hint), ...(href === '' ? {} : { href }), ...(entry?.download ? { download: entry.download === true ? '' : text(entry.download) } : {}), onSelect: typeof entry?.onSelect === 'function' ? entry.onSelect : undefined })
  }
  return out
}

/** The DSH session identity line: { label, title, tone: 'admin'|'user', toneLabel } or null. */
export function identityModel(identity) {
  const label = text(identity?.label)
  if (label === '') return null
  const tone = identity?.tone === 'admin' ? 'admin' : 'user'
  return { label, title: text(identity?.title), tone, toneLabel: tone === 'admin' ? 'Admin' : 'User' }
}

/** Appearance radiogroup: a roving tabindex (the checked option, else the first, is the one tab stop). Needs options and a change handler, otherwise null. */
export function appearanceModel(appearance) {
  const options = (Array.isArray(appearance?.options) ? appearance.options : []).map(option => ({ id: text(option?.id), label: text(option?.label) })).filter(option => option.id !== '' && option.label !== '')
  if (options.length === 0 || typeof appearance?.onChange !== 'function') return null
  const value = text(appearance.value)
  const checkedIndex = options.findIndex(option => option.id === value)
  const tabIndex = checkedIndex >= 0 ? checkedIndex : 0
  return { value, options: options.map((option, index) => ({ ...option, checked: index === checkedIndex, tabbable: index === tabIndex })), onChange: appearance.onChange }
}

/** Arrow-key movement in a radiogroup: Right / Down next, Left / Up previous (both wrap), Home / End the ends. null = not a movement key. */
export function radioKeyTarget(count, index, key) {
  if (!(count > 0)) return null
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/** Everything the account menu / mobile sheet adds beyond the demo persona, normalised. Absent props yield empty groups; `groups` is the render order. */
export function accountModel({ identity, authActions, workspaceActions, appearance, studio = !STUDIO_GROUP_RETIRED } = {}) {
  const model = {
    identity: identityModel(identity),
    authActions: sanitizeActions(authActions),
    workspaceActions: sanitizeActions(workspaceActions),
    appearance: appearanceModel(appearance),
    /* the STUDIO rows ride after the four DSH rows (`group: 'studio'`): the phone account menu draws every row here; the rail menu splits them into its own Studio group */
    rows: [...accountMenuModel(), ...(studio === true ? STUDIO_MENU.map(entry => ({ ...entry, params: { ...entry.params } })) : [])],
  }
  model.groups = ['persona', model.identity ? 'identity' : '', model.authActions.length > 0 ? 'auth' : '', 'settings', model.workspaceActions.length > 0 ? 'workspace' : '', model.appearance ? 'appearance' : ''].filter(Boolean)
  return model
}

/** `color-scheme` for the shell root from the resolved Studio theme. Anything but 'dark' is light. */
export const colorSchemeFor = theme => (theme === 'dark' ? 'dark' : 'light')

/** Escape closes an open menu / sheet and returns focus to its trigger. */
export const closesMenu = key => key === 'Escape' || key === 'Esc'

/** A menu also closes when focus leaves it for another element (never when it just moved inside, never on a null relatedTarget: that is a pointer click handled elsewhere). */
export function closesOnFocusOut({ relatedTargetInside, hasRelatedTarget }) {
  return hasRelatedTarget === true && relatedTargetInside !== true
}

/** Destinations the rail + More + account menu + pickers can reach, for tests: every surface id a control in the shell opens. */
export function shellSurfaceIds() {
  const ids = new Set(CORE_RAIL.map(entry => entry.surface))
  for (const entry of OVERFLOW_MODULES) ids.add(entry.surface)
  for (const row of ACCOUNT_MENU) if (row.surface !== undefined) ids.add(row.surface)
  return [...ids]
}

/**
 * The key that says "this is another PAGE" (independent review M11: "Open project" after scrolling opened the project mid-page, header and tabs off screen). It changes with the destination, a project, a
 * project tab, an Apps / Settings tab or section, and NOT with a card opening (`workItem`, `issue`), the workbench keys or the preview filters: those must keep the scroll position they have.
 */
export function pageScrollKey(route) {
  if (route === null || route === undefined || route.ok === false) return ''
  const q = route.query ?? {}
  return [route.workspaceId, route.locationId, route.surfaceId, JSON.stringify(route.params ?? {}), q.view ?? '', q.tab ?? '', q.section ?? '', q.group ?? '', q.mode ?? '', q.thread ?? '', q.process ?? '', q.run ?? ''].join('|')
}
