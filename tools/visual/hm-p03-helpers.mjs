/* Shared helpers of the P03 real-browser checks (C29..C34) and the guided tour. Everything here drives a REAL Chrome page over CDP with real mouse / keyboard
   input where a person would use it; the only synthetic input is documented where it happens. Nothing here is a product assertion by itself. */

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** The fixture ids the checks rely on (src/host/demo-fixture.js). */
export const PROJECT = 'proj-runtime'
export const BUSINESS = 'proj-q4-credentialing'
export const MARKETING = 'proj-community-education'
export const HEX40 = /^[0-9a-f]{40}$/

/** Work counts of one project computed INDEPENDENTLY from the server's cards (not from any client model). */
export function expectedCounts(state, projectId) {
  const cards = state.tasks.filter(task => task.project === projectId)
  const cancelled = cards.filter(task => task.v8?.cancelled)
  const live = cards.filter(task => !task.v8?.cancelled)
  const done = live.filter(task => task.status === 'done').length
  const blocked = live.filter(task => task.status !== 'done' && task.blocked !== null && task.blocked !== undefined && task.blocked !== false).length
  return { active: live.length - done, done, blocked, cancelled: cancelled.length, total: cards.length }
}

/** Uncaught exceptions and console.error (React dev "Warning:" lines are split off by cdp.mjs Page and never counted here). `allow` = RegExp[] of expected lines. */
export function assertClean(rec, page, label, allow = []) {
  const unexpected = page.consoleErrors.filter(line => !allow.some(re => re.test(line)))
  rec.ok(page.exceptions.length === 0, `${label}: zero uncaught page errors`, page.exceptions.join(' | ').slice(0, 400))
  rec.ok(unexpected.length === 0, `${label}: zero console.error (React dev warnings excluded)`, unexpected.join(' | ').slice(0, 400))
  return unexpected
}

/** Press a real Tab from the top of the document and prove the first tab stop shows a focus indicator that is NOT there when it is blurred. */
export async function assertFirstTabStopRing(rec, page, label, { within = '' } = {}) {
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0) })
  if (within !== '') await page.evaluate(sel => { document.querySelector(sel)?.setAttribute('tabindex', document.querySelector(sel)?.getAttribute('tabindex') ?? '-1'); document.querySelector(sel)?.focus?.() }, within)
  await page.press('Tab')
  await sleep(120)
  const result = await page.evaluate(() => {
    const el = document.activeElement
    if (el === null || el === document.body) return { tag: 'body' }
    const style = () => { const cs = getComputedStyle(el); return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor} | ${cs.boxShadow}` }
    const on = style()
    el.blur()
    const off = style()
    el.focus()
    return { tag: el.tagName.toLowerCase(), label: window.__hm.norm(el.getAttribute('aria-label') ?? el.textContent).slice(0, 40), on: on.slice(0, 120), off: off.slice(0, 120), changed: on !== off }
  })
  rec.ok(result.tag !== 'body' && result.changed === true, `${label}: the first Tab stop (${result.tag} "${result.label ?? ''}") shows a visible focus ring (style differs when focused)`, `focused=${result.on} | blurred=${result.off}`)
  return result
}

/** Visible elements matching `selector` smaller than 44x44 CSS px (touch targets). */
export function smallTargets(page, selector, min = 43.9) {
  return page.evaluate((sel, limit) => [...document.querySelectorAll(sel)].filter(el => window.__hm.visible(el)).map(el => {
    const r = el.getBoundingClientRect()
    return { el: `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}] "${window.__hm.norm(el.getAttribute('aria-label') ?? el.textContent).slice(0, 28)}"`, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }
  }).filter(item => item.w < limit || item.h < limit), selector, min)
}

export const overflowOf = page => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, innerWidth, wide: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && window.__hm.visible(el) && el.closest('[data-hm-scrollable],[role="tablist"],[data-hm-kanban="desktop"]') === null && getComputedStyle(el).position !== 'fixed').slice(0, 3).map(el => `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}]`) }))

/** Click a react-aria / BoardUI select (a button[aria-haspopup=listbox] + popover) and choose the option whose text starts with `text`, with real clicks. */
export async function pick(page, trigger, wanted) {
  const text = wanted instanceof RegExp ? wanted.toString() : wanted
  await page.waitFor(() => document.querySelector('[role="listbox"]') === null, { timeoutMs: 3000, describe: 'no listbox left open' }).catch(() => {})
  await page.click(trigger)
  await page.waitFor(() => document.querySelector('[role="listbox"] [role="option"]') !== null, { timeoutMs: 3000, describe: 'a listbox' })
  await sleep(300)
  const found = await page.evaluate(wanted => {
    const test = wanted.startsWith('/') ? (re => text => re.test(text))(new RegExp(wanted.slice(1, wanted.lastIndexOf('/')), wanted.slice(wanted.lastIndexOf('/') + 1))) : text => text.startsWith(wanted)
    const option = [...document.querySelectorAll('[role="listbox"] [role="option"]')].find(node => test(node.textContent.trim()))
    if (option === undefined) return { ok: false, options: [...document.querySelectorAll('[role="listbox"] [role="option"]')].map(node => node.textContent.trim()) }
    option.setAttribute('data-hm-pick', '1')
    return { ok: true }
  }, text)
  if (!found.ok) throw new Error(`pick: no option starting "${text}" in ${JSON.stringify(found.options)}`)
  await page.click('[data-hm-pick="1"]')
  await page.evaluate(() => document.querySelector('[data-hm-pick]')?.removeAttribute('data-hm-pick'))
  await sleep(250)
}

/** The visible option texts of a select, read by really opening it (then Escape). */
export async function optionsOf(page, trigger) {
  await page.click(trigger)
  await page.waitFor(() => document.querySelector('[role="listbox"] [role="option"]') !== null, { timeoutMs: 3000, describe: 'a listbox' })
  const options = await page.evaluate(() => [...document.querySelectorAll('[role="listbox"] [role="option"]')].map(node => node.textContent.trim()))
  await page.press('Escape')
  await page.waitFor(() => document.querySelector('[role="listbox"]') === null, { timeoutMs: 3000, describe: 'listbox to close' }).catch(() => {})
  await sleep(200)
  return options
}

/** A real click on an element chosen by an in-page predicate (text etc.): tags it, clicks, untags. */
export async function clickWhere(page, finder, ...args) {
  const ok = await page.evaluate((source, list) => { const el = (0, eval)(`(${source})`)(...list); if (el === null || el === undefined) return false; el.setAttribute('data-hm-click-target', '1'); return true }, finder.toString(), args)
  if (!ok) throw new Error(`clickWhere: nothing matched ${finder.toString().slice(0, 100)}`)
  try { await page.click('[data-hm-click-target="1"]') } finally { await page.evaluate(() => document.querySelector('[data-hm-click-target]')?.removeAttribute('data-hm-click-target')) }
}

/** Real keyboard typing of printable characters into the focused element. */
export async function typeText(page, text) {
  for (const char of text) await page.press(char)
}

/** Allow the page to read what Copy wrote: grants clipboard permission for the harness origin; returns { read(), supported }. */
export async function clipboardFor(page, origin) {
  let granted = true
  try { await page.conn.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }) } catch { granted = false }
  return {
    granted,
    async read() {
      return await page.evaluate(async () => { try { window.focus(); return { ok: true, text: await navigator.clipboard.readText() } } catch (error) { return { ok: false, error: String(error?.message ?? error) } } })
    },
    async clear() { await page.evaluate(async () => { try { await navigator.clipboard.writeText('') } catch { /* ignore */ } }) },
  }
}

/** Wait until a function in the page returns truthy. */
export const until = (page, fn, args = [], timeoutMs = 6000, describe = 'condition') => page.waitFor(fn, { timeoutMs, args, describe })

/** Snapshot of every card (state, flags, relations, title, owner, updatedAt, cancellation) that a refused action must leave untouched. The store's global `revision` is NOT included: the server's own timers (startup context self-heal) bump it. */
export async function serverFingerprint(env) {
  const state = await env.serverState()
  return JSON.stringify({ tasks: state.tasks.map(task => [task.id, task.status, task.blocked ?? null, task.dependsOn ?? [], task.links ?? [], task.parent ?? '', task.title, task.owner ?? '', task.priority, task.type, task.updatedAt ?? 0, task.v8?.cancelled ?? null]) })
}

/** Heuristic for CLAIMS: every use of approved / merged / deployed / released / approval in `text` that is NOT negated within the preceding 70 characters. */
export function positiveClaims(text) {
  const out = []
  const re = /\b(approved|merged|deployed|released|approval)\b/gi
  for (let match = re.exec(text); match !== null; match = re.exec(text)) {
    const before = text.slice(Math.max(0, match.index - 70), match.index)
    if (!/\b(not|no|never|nor|without|cannot|until|unless|before|neither)\b|not recorded|needs|waiting|outstanding|requires?|only|explicit/i.test(before)) out.push(`${before.slice(-40)}«${match[0]}»${text.slice(match.index + match[0].length, match.index + match[0].length + 30)}`)
  }
  return out
}

/** Assert two fingerprints are identical; on a difference the evidence names the first card that differs instead of dumping both. */
export function sameFingerprint(rec, actual, expected, name) {
  if (actual === expected) return rec.ok(true, name)
  const a = JSON.parse(actual).tasks
  const b = JSON.parse(expected).tasks
  const diff = a.find((row, index) => JSON.stringify(row) !== JSON.stringify(b[index])) ?? ['(count differs)', a.length, b.length]
  return rec.ok(false, name, `first difference: ${JSON.stringify(diff).slice(0, 240)} vs ${JSON.stringify(b.find(row => row[0] === diff[0]) ?? null).slice(0, 240)}`)
}

/** The shell body must not scroll the DOCUMENT (the outlet scrolls inside the shell): scrollHeight <= innerHeight and scrollY = 0. */
export async function assertDocFits(rec, page, label) {
  const doc = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, bsh: document.body.scrollHeight, ih: innerHeight, y: Math.round(scrollY) }))
  rec.ok(doc.sh <= doc.ih + 1 && doc.y === 0, `${label}: the document itself does not scroll (scrollHeight ${doc.sh} <= innerHeight ${doc.ih}, scrollY ${doc.y}); only the shell's outlet scrolls`, JSON.stringify(doc))
}

/** A tablist's ACTIVE tab must be visibly filled: its background differs from every inactive sibling and is not transparent; tab and tablist carry data-hm-tabs. */
export async function assertActiveTabFilled(rec, page, listSelector, label, expectedHook) {
  const result = await page.evaluate(sel => {
    const list = document.querySelector(sel)
    const tabs = [...list.querySelectorAll('[role="tab"]')]
    const bg = el => getComputedStyle(el).backgroundColor
    const active = tabs.filter(tab => tab.getAttribute('aria-selected') === 'true')
    const inactive = tabs.filter(tab => tab.getAttribute('aria-selected') !== 'true')
    const transparent = value => value === 'rgba(0, 0, 0, 0)' || value === 'transparent'
    return { hook: list.getAttribute('data-hm-tabs'), n: tabs.length, active: active.map(bg), inactive: [...new Set(inactive.map(bg))], pad: tabs.map(tab => [parseFloat(getComputedStyle(tab).paddingLeft), parseFloat(getComputedStyle(tab).paddingRight)]), activeTransparent: active.some(tab => transparent(bg(tab))) }
  }, listSelector)
  rec.ok(result.hook === expectedHook, `${label}: the tablist carries data-hm-tabs="${expectedHook}"`, String(result.hook))
  rec.ok(result.active.length === 1 && !result.activeTransparent && !result.inactive.includes(result.active[0]), `${label}: the ACTIVE tab is filled (${result.active[0]}) and differs from the inactive tabs (${result.inactive.join(' / ')})`, JSON.stringify(result))
  rec.ok(result.pad.every(([l, r]) => l >= 7.99 && r >= 7.99), `${label}: every tab has >= 8px side padding`, JSON.stringify(result.pad.slice(0, 3)))
}

/** The long route pill is gone from the header: no [data-hm-route-path], and no header text, aria-label or title carries the raw workspace / location ids. */
export async function assertNoRoutePill(rec, page, label) {
  const result = await page.evaluate(() => {
    const header = document.querySelector('[data-hm-header]')
    const strings = header === null ? [] : [header.innerText, ...[header, ...header.querySelectorAll('[aria-label],[title]')].flatMap(el => [el.getAttribute('aria-label'), el.getAttribute('title')]).filter(Boolean)]
    return { header: header !== null, pill: document.querySelectorAll('[data-hm-route-path]').length, leaks: strings.filter(text => /ws-heymogul|loc-qa-sandbox/.test(text)).map(text => text.slice(0, 80)) }
  })
  rec.ok(result.header && result.pill === 0 && result.leaks.length === 0, `${label}: the header has NO route pill ([data-hm-route-path] x${result.pill}) and no header text / aria-label / title contains ws-heymogul or loc-qa-sandbox`, JSON.stringify(result))
}
