/* RAIL composition: hiding the host sidebar's own "Plugins", "Automation tasks" and "More" rows (owner change, 2026-12-13): the rail's More menu offers them instead.
   AND, same day: hiding the redundant Session title from the HOST Conversation header (owner change 2): the shell's own header already carries the brand and the
   scope (workspace / location), so the host's Session title next to them says the same thing twice.

   The host owns those rows and exposes no API to hide them; we must not mutate or unregister host registrations. So the Wrapper that draws the host column (rail-runtime.js) injects ONE scoped
   <style> next to it, selecting the rows by STABLE attributes (the host's class names are CSS-module hashes that change per build; the accessible names and ARIA attributes do not).

   What the real host DOM looks like (inspected read-only in the preview, host `dsh` 0.2.2-rc.5; see the test for the exact shape this is checked against):
     nav[aria-label="Global panels"]                                       the panel list (the only `nav` with these rows)
       div(.panelEntry) > button[aria-label="Plugins"]                      a panel row
       div(.panelEntry) > button[aria-label="Automation tasks"]  +  button[aria-label="Unpin Automation tasks from sidebar"]   a row and its unpin affordance (same wrapper)
       span(.moreAnchor) > button[aria-label="More"][aria-haspopup="menu"]  the host's More (its menu: unpinned entries, Browse other plugins, Create your plugin)
   The footer "More" at the very bottom is a different control (`aria-label="Account menu"`, outside this nav) and is never matched.

   The Session title is NOT inside the host column: the host renders it in its Conversation header, next to our own scope dropdowns and the agent preset chip:
     header[data-window-drag] > div[data-slot="conversation.session.header"]   the host's title row
       div[data-slot="conversation.session.header.actions"]                    the agent preset chip ("Standard mode") -- a SIBLING of the title, never hidden
       nav[aria-label="Session hierarchy"] (in the title cluster)               the Session title (the current crumb)
   The title nav exists only while an ACTIVE Session is shown (`data-phase="active"` on the Conversation root); on the host's Chat home / a blank Session it is
   not rendered at all. Its rule is therefore prepared while it is absent (it then matches nothing) and rooted at `body:has([data-hm-rail])`, so it can never
   apply outside the rail composition even if the <style> ever leaked; see railHostSessionTitlePlan for the full matrix (found / not found / drawer / other).

   FEATURE DETECTION (this module is PURE: DOM facts come in as plain descriptors, a result with a REASON comes out, never a throw): a row is hidden only when
     (1) it was found, as a button inside a `nav`, with exactly one wrapper between it and the nav (so the wrapper, which also carries the row's unpin button, can be hidden whole), and
     (2) the browser supports `:has()` (otherwise only the button could be hidden and an empty wrapper would be left behind), and
     (3) the rail's More menu can really offer what that row did (its bridge service is present): never hide a row we cannot also offer.
   Anything else hides nothing for that row, and the More menu keeps listing it (so the host row and ours may both be visible: a duplicate is better than a lost capability).
   The labels are the host's ENGLISH accessible names: in another host language nothing matches and nothing is hidden. */

import { RAIL_HOST_ACCOUNT_HIDE, railHostAccountFacts } from './rail-host-account.js'

export const RAIL_HOST_ROW_LABELS = Object.freeze({ plugins: 'Plugins', automation: 'Automation tasks', more: 'More' })
/** The attribute the Wrapper puts on the element that holds the host column; every ROW selector is scoped under it. */
export const RAIL_HOST_ATTR = 'data-hm-host-sidebar'

/** Owner (2026-12-14): the host sidebar's footer toolbar — the seat of the account launcher ("⋯ More" while signed out) — is light purple. Selected through the host's stable slot anchor (its CSS-module class names are hashes), scoped under the wrapper like the row rules. */
export const RAIL_HOST_FOOTER_CSS = `[${RAIL_HOST_ATTR}] div:has(> div > [data-slot="sidebar.settings"]) { background-color: #ede9fe; }`

/** Owner (2026-12-14, follow-up): the WHOLE host sidebar ("the left sidebar") is light purple, not only its footer toolbar. Painted on the host column wrapper AND through the sidebar fill token: the sidebar root uses the token on non-darwin platforms and is transparent on darwin, where the wrapper's own background shows through. */
export const RAIL_HOST_SIDEBAR_CSS = `[${RAIL_HOST_ATTR}] { --dsw-specific-sidebar-fill: #ede9fe; background-color: #ede9fe; }`
/* DARK appearance of the same paint (independent review B3, 2026-12-14: in the dark theme the host's LIGHT text sat on the pale lavender and was nearly invisible). The paint must follow the HOST's own
   colour regime, because the host's text colours do: light text in a dark host, dark text in a light one. The dark violet keeps the host's own colours legible: its body text rgb(249, 250, 251) is
   about 15:1 on it and its secondary text rgb(173, 178, 184) about 7:1 (measured in the preview, tests pin the ratios). Selected through the same stable anchors as the light rules. */
export const RAIL_HOST_PAINT = Object.freeze({ light: '#ede9fe', dark: '#2a2347' })
const paintOf = scheme => (scheme === 'dark' ? RAIL_HOST_PAINT.dark : RAIL_HOST_PAINT.light)
/** The footer toolbar rule for a scheme ('dark' | anything else = light). RAIL_HOST_FOOTER_CSS is the light one. */
export const railHostFooterCss = scheme => `[${RAIL_HOST_ATTR}] div:has(> div > [data-slot="sidebar.settings"]) { background-color: ${paintOf(scheme)}; }`
/** The whole-sidebar rule for a scheme. RAIL_HOST_SIDEBAR_CSS is the light one. */
export const railHostSidebarCss = scheme => `[${RAIL_HOST_ATTR}] { --dsw-specific-sidebar-fill: ${paintOf(scheme)}; background-color: ${paintOf(scheme)}; }`
const NONE = Object.freeze({ plugins: false, automation: false, more: false, account: false })

/* ── the host Conversation header's Session title (owner change 2) ─────────────────────────────────────────────────────────────────────────────────────────── */

/** The title element: the host's Session-hierarchy nav, inside the `conversation.session.header` slot (both are stable HOST API names, not CSS-module hashes). */
export const RAIL_SESSION_TITLE_SELECTOR = '[data-slot="conversation.session.header"] nav[aria-label="Session hierarchy"]'
/** The rule is rooted here: the rail nav is drawn ONLY in rail composition, and :has() is already required for the row rules. */
export const RAIL_SESSION_TITLE_ROOT = 'body:has([data-hm-rail])'
/** The host's Conversation root marks an ACTIVE Session; the title is rendered only then. The composer's own data-phase uses another vocabulary (plain / …). */
export const RAIL_SESSION_TITLE_ACTIVE = '[data-phase="active"]'
/** The one warning this module may print (at most once per page) when an active Session shows no title. */
export const RAIL_SESSION_TITLE_WARNING = '[dsh-studio] session title not found'

const sessionTitleRule = () => `${RAIL_SESSION_TITLE_ROOT} ${RAIL_SESSION_TITLE_SELECTOR} { display: none !important; }`

/**
 * Pure. The Session-title decision. `known` = a DOM was really inspected; `found` = how many title elements it held; `active` = an active Session is on screen (the
 * title MUST be there then); `composition` = 'rail' (the layout the Wrapper draws) | 'drawer' (the host's phone drawer) | anything else ('shell' / 'native' / 'session').
 * Returns { hide, css, reason, warn }. Only the rail composition ever hides anything, and only with `:has()`:
 *   - one title found                          -> hide it (the rule is precise: slot + the nav's accessible name, never the preset chip / the corner toggle);
 *   - no title while no active Session shows   -> the rule is still emitted, but it matches nothing until a Session opens. The host mounts the title only WITH an
 *                                                 active Session, so at the moment the Wrapper first scans (the host column appears) the element cannot exist yet;
 *                                                 demanding it there would mean the title is never hidden in practice;
 *   - no title while an ACTIVE Session shows   -> hide NOTHING and warn once (the host changed or speaks another language: never guess at another element);
 *   - more than one title                      -> hide nothing and warn once (ambiguous);
 *   - drawer / any other composition           -> hide nothing, no warning (not ours to judge there).
 */
export function railHostSessionTitlePlan({ known = false, found = 0, active = false, composition = 'rail', hasSupport = false } = {}) {
  const count = Number(found)
  if (composition !== 'rail') return { hide: false, css: '', reason: `the ${String(composition)} layout is outside the rail's desktop composition`, warn: false }
  if (known !== true) return { hide: false, css: '', reason: 'the host title was not inspected in this DOM', warn: false }
  if (!Number.isFinite(count) || count < 0) return { hide: false, css: '', reason: 'the host title count is unreadable', warn: false }
  if (count > 1) return { hide: false, css: '', reason: `more than one host Session title was found (${count})`, warn: true }
  if (hasSupport !== true) return { hide: false, css: '', reason: 'this browser has no :has(), so the title rule could not be rooted in the rail composition', warn: false }
  if (count === 1) return { hide: true, css: sessionTitleRule(), reason: '', warn: false }
  if (active === true) return { hide: false, css: '', reason: 'an active Session is on screen but its title was not found', warn: true }
  return { hide: true, css: sessionTitleRule(), reason: '', warn: false }
}

const quote = text => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/**
 * Pure. `navs` describes what was found in the host column: [{ label, buttons: [{ label, haspopup, depth }] }], `depth` = the number of elements BETWEEN the button and its nav (0: the button is a
 * direct child of the nav; 1: it sits in one wrapper that is the nav's child). `can` says which rows the More menu can offer; `hasSupport` is `CSS.supports('selector(:has(*))')`.
 * The array may also carry `.sessionTitle` (railHostRowsDescribe): the Conversation-header title facts. Without it (a plain array, a DOM without a document) the title
 * was NOT inspected and its rule is not emitted (no guessing).
 * Returns { hide: { plugins, automation, more }, css, scope, reasons: { plugins, automation, more }, sessionTitle: { hide, css, reason, warn } }: `css` is '' when nothing is hidden.
 */
export function railHostRowsPlan({ navs = [], can = NONE, hasSupport = false, pluginLabels = [] } = {}) {
  const list = Array.isArray(navs) ? navs : []
  /* The host's footer ACCOUNT LAUNCHER (its own "More": Settings / Feedback / Sign in): taken off the screen, never removed, only when exactly one was found, :has() exists and the account menu
     can drive it (rail-host-account.js). Otherwise it stays, and the reason says why. It is NOT one of the panel-list rows above: it sits outside every `nav`. */
  const accountFacts = Array.isArray(navs) ? navs.account : undefined
  let accountHidden = false
  let accountReason = 'the host account launcher was not inspected'
  if (accountFacts !== undefined && accountFacts !== null) {
    if (accountFacts.found !== 1) accountReason = accountFacts.found === 0 ? 'no host account launcher was found' : `more than one host account launcher was found (${accountFacts.found})`
    else if (hasSupport !== true) accountReason = 'this browser has no :has(), so the launcher could not be hidden cleanly'
    else if (can?.account !== true) accountReason = 'the account menu cannot drive the host launcher here, so it is kept'
    else { accountHidden = true; accountReason = '' }
  }
  const accountRules = accountHidden ? [`[${RAIL_HOST_ATTR}] [data-slot="settings.launcher"] :has(> button[aria-haspopup="menu"]) { ${RAIL_HOST_ACCOUNT_HIDE} }`] : []
  const facts = Array.isArray(navs) ? navs.sessionTitle : undefined
  const sessionTitle = railHostSessionTitlePlan({
    known: facts !== undefined && facts !== null, found: facts?.found ?? 0, active: facts?.active === true, composition: 'rail', hasSupport,
  })
  const titleRules = [...accountRules, ...(sessionTitle.hide ? [sessionTitle.css] : [])]
  const reasons = { plugins: '', automation: '', more: '', account: accountReason }
  const hide = { plugins: false, automation: false, more: false, account: accountHidden }
  const wanted = [['plugins', RAIL_HOST_ROW_LABELS.plugins, false], ['automation', RAIL_HOST_ROW_LABELS.automation, false], ['more', RAIL_HOST_ROW_LABELS.more, true]]
  // Rows are matched inside ONE nav: the one that holds the most of them (the host's panel list), never across landmarks.
  const score = nav => wanted.filter(([, label, popup]) => (nav.buttons ?? []).some(button => button.label === label && (!popup || button.haspopup === 'menu'))).length
  const nav = list.filter(entry => entry !== null && typeof entry === 'object').sort((a, b) => score(b) - score(a))[0]
  if (nav === undefined || score(nav) === 0) {
    for (const key of ['plugins', 'automation', 'more']) reasons[key] = 'the host navigation list was not found'
    return { hide, css: titleRules.join('\n'), scope: '', reasons, sessionTitle }
  }
  const scope = typeof nav.label === 'string' && nav.label !== '' ? `nav[aria-label=${quote(nav.label)}]` : 'nav'
  const rules = []
  for (const [key, label, popup] of wanted) {
    const found = (nav.buttons ?? []).filter(button => button.label === label && (!popup || button.haspopup === 'menu'))
    if (found.length === 0) { reasons[key] = `no "${label}" row was found in the host navigation`; continue }
    if (found.length > 1) { reasons[key] = `more than one "${label}" row was found`; continue }
    if (found[0].depth !== 1) { reasons[key] = `the "${label}" row has an unexpected structure (depth ${String(found[0].depth)})`; continue }
    if (hasSupport !== true) { reasons[key] = 'this browser has no :has(), so the row\'s wrapper could not be hidden cleanly'; continue }
    if (can?.[key] !== true) { reasons[key] = `the rail's More menu cannot offer "${label}" in this runtime, so the host row is kept`; continue }
    hide[key] = true
    rules.push(`[${RAIL_HOST_ATTR}] ${scope} > :has(> button[aria-label=${quote(label)}]${popup ? '[aria-haspopup="menu"]' : ''}) { display: none !important; }`)
  }
  /* Plugin-added host sidebar panels ("Plugin Market" and any other plugin row) move under the rail's More menu (owner, 2026-12-14): their host sidebar
     row is hidden the same way as the host rows above — its wrapper (the unpin button goes with it), matched by the row's accessible label. Only when
     the More menu can really offer them (can.panels: the host layout.selectPanel service is there) and :has() exists. */
  const hiddenPanels = []
  if (can?.panels === true && hasSupport === true) {
    for (const label of Array.isArray(pluginLabels) ? pluginLabels : []) {
      if (typeof label !== 'string' || label === '' || hiddenPanels.includes(label)) continue
      const found = (nav.buttons ?? []).filter(button => button.label === label)
      if (found.length !== 1 || found[0].depth !== 1) continue
      hiddenPanels.push(label)
      rules.push(`[${RAIL_HOST_ATTR}] ${scope} > :has(> button[aria-label=${quote(label)}]) { display: none !important; }`)
    }
  }
  return { hide, css: [...rules, ...titleRules].join('\n'), scope, reasons, sessionTitle, hiddenPanels }
}

/** Do two plans hide the same things the same way? (the Wrapper stores a new plan only when this is false, so a re-scan never re-renders in a loop.) */
export const railHostRowsSame = (a, b) => (a?.css ?? '') === (b?.css ?? '')

/** At most ONE title warning per page: the host column is re-scanned on every mutation, and a missing title is not news after the first time. */
let titleNoticeShown = false

/**
 * Impure but tiny: the Conversation-header title facts as plain data for railHostSessionTitlePlan - `{ found, active }` - never throwing. `found` counts
 * RAIL_SESSION_TITLE_SELECTOR; `active` says whether an ACTIVE Session is on screen (the host mounts the title only with one). When an active Session shows no
 * title (host changed / another host language) it calls `warn(RAIL_SESSION_TITLE_WARNING)` at most ONCE per page; the plan then hides nothing.
 */
export function railHostSessionTitleDescribe(doc, { warn } = {}) {
  if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return { found: 0, active: false }
  let found = 0
  let active = false
  try {
    const titles = doc.querySelectorAll(RAIL_SESSION_TITLE_SELECTOR)
    found = titles !== null && titles !== undefined && Number.isFinite(Number(titles.length)) ? Math.max(0, Math.trunc(Number(titles.length))) : 0
    active = Number(doc.querySelectorAll(RAIL_SESSION_TITLE_ACTIVE).length) > 0
  } catch { return { found: 0, active: false } }
  // `:has()` is irrelevant to the WARNING (it is about the DOM): pass hasSupport true so the decision is only about the title being there.
  if (titleNoticeShown === false && railHostSessionTitlePlan({ known: true, found, active, hasSupport: true }).warn === true) {
    titleNoticeShown = true
    const notice = typeof warn === 'function' ? warn : text => console.warn(text)
    try { notice(RAIL_SESSION_TITLE_WARNING) } catch { /* a mute console must not break the scan */ }
  }
  return { found, active }
}

/**
 * Impure but tiny: describe the navs of a DOM subtree as plain data for railHostRowsPlan. `root` needs querySelectorAll; each element needs getAttribute / parentElement.
 * When the root belongs to a document, the returned array ALSO carries `.sessionTitle` (the Conversation-header facts): the title lives OUTSIDE the host column, so
 * its probe reads `root.ownerDocument`. Without a document (a plain Node fake) there are no facts and the title rule is not emitted. Never throws.
 */
export function railHostRowsDescribe(root, { warn } = {}) {
  try {
    const navs = []
    for (const nav of root.querySelectorAll('nav')) {
      const buttons = []
      for (const button of nav.querySelectorAll('button')) {
        let depth = 0
        for (let node = button.parentElement; node !== null && node !== undefined && node !== nav; node = node.parentElement) depth += 1
        buttons.push({ label: button.getAttribute('aria-label') ?? '', haspopup: button.getAttribute('aria-haspopup') ?? '', depth })
      }
      navs.push({ label: nav.getAttribute('aria-label') ?? '', buttons })
    }
    navs.account = railHostAccountFacts(root)
    const doc = root.ownerDocument
    if (doc !== null && doc !== undefined) {
      try { navs.sessionTitle = railHostSessionTitleDescribe(doc, { warn }) } catch { /* the title is optional: its probe never breaks the rows */ }
    }
    return navs
  } catch { return [] }
}
