/* RAIL composition: the DSH host's ACCOUNT LAUNCHER (the "More" row at the foot of the host sidebar; its menu is Settings / Feedback / Sign in, or Settings / Feedback / Sign out once signed in),
   reached from OUR account menu (independent review M5 + M7, 2026-12-14).

   WHY. With the rail there were two "More" controls on a desktop screen: the rail's (Plugins, Automation tasks, plugin panels) and the host sidebar's own footer launcher (Settings, Feedback,
   Sign in). And the account menu's Personal Settings / Account Settings rows opened no settings at all (a Studio card said "use the sidebar Settings button"). The host offers no public API to
   open its Settings dialog (HOST-NATIVE-COMPOSITION.md; dsh-client-ui-settings: `openSettings` is handed only to the `settings.launcher` occupant, and the `settings.open` shortcut is a keyboard
   command with no public invoke). What the host DOES expose, publicly and stably, is its own launcher: a `button[aria-haspopup="menu"]` inside its `settings.launcher` slot, opening a
   `role="menu"` whose rows are `role="menuitem"` buttons. This module drives exactly that, the way a person would: click the launcher, click the row, (for a section) click the dialog's section
   button. Nothing is registered in a host seat and nothing of the host is re-implemented.

   HONESTY RULES. The launcher is hidden (visually, `visibility: hidden`, not removed: it keeps its layout and stays the one thing we click) ONLY while this module can drive it, and the account
   menu then offers every action it had (Settings, Feedback, Sign in / Sign out). If a drive FAILS (another host version, another language, a missing row) the failure is reported in the account
   menu in words, the launcher is shown again, and the Studio host pane stays the fallback. Rows are matched by the host's English accessible text: another locale matches nothing and fails visibly.

   Everything outside is INJECTED (document, timers), so the logic runs in plain Node fakes. Pure facts + one small async driver; no React. */

/** The launcher's control: the only `aria-haspopup="menu"` button inside the host's `settings.launcher` slot (a stable HOST slot name, not a CSS-module class). */
export const RAIL_HOST_ACCOUNT_SELECTOR = '[data-slot="settings.launcher"] button[aria-haspopup="menu"]'
/** The host menu's row labels (English). Sign in is shown while signed out, Sign out while signed in. */
export const RAIL_HOST_ACCOUNT_ITEMS = Object.freeze({ settings: 'Settings', feedback: 'Feedback', signIn: 'Sign in', signOut: 'Sign out' })
/** Set on <html> while a drive is running: the host's own menu is invisible then (it flashes beside the hidden launcher for a frame or two otherwise). */
export const RAIL_HOST_DRIVING_ATTR = 'data-hm-host-driving'
export const RAIL_HOST_DRIVING_CSS = `html[${RAIL_HOST_DRIVING_ATTR}] [role="menu"]:not([data-hm-rail-root] [role="menu"]) { opacity: 0 !important; pointer-events: none !important; }`
/** The rule that takes the launcher off the screen without removing it (rail-host-rows.js scopes it under the host column). */
export const RAIL_HOST_ACCOUNT_HIDE = 'visibility: hidden !important; position: absolute !important; width: 1px !important; height: 1px !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important;'

/** Which host menu row a request names, with the candidate labels (in order) the driver looks for. */
export const RAIL_HOST_ACTIONS = Object.freeze({
  settings: Object.freeze({ id: 'settings', labels: Object.freeze([RAIL_HOST_ACCOUNT_ITEMS.settings]) }),
  feedback: Object.freeze({ id: 'feedback', labels: Object.freeze([RAIL_HOST_ACCOUNT_ITEMS.feedback]) }),
  'sign-in': Object.freeze({ id: 'sign-in', labels: Object.freeze([RAIL_HOST_ACCOUNT_ITEMS.signIn]) }),
  'sign-out': Object.freeze({ id: 'sign-out', labels: Object.freeze([RAIL_HOST_ACCOUNT_ITEMS.signOut]) }),
  'sign-in-or-out': Object.freeze({ id: 'sign-in-or-out', labels: Object.freeze([RAIL_HOST_ACCOUNT_ITEMS.signIn, RAIL_HOST_ACCOUNT_ITEMS.signOut]) }),
})

const text = value => String(value ?? '').replace(/\s+/g, ' ').trim()

/**
 * Impure but tiny and never throwing: what the host's launcher looks like right now. `signedOut`: true / false when the host says so (`data-signed-out` on the signed-out launcher), else null.
 * `found` counts matches: exactly one is the contract; more or fewer means the host changed and nothing is hidden or driven.
 */
export function railHostAccountFacts(root) {
  try {
    const list = [...(root?.querySelectorAll?.(RAIL_HOST_ACCOUNT_SELECTOR) ?? [])]
    if (list.length !== 1) return { found: list.length, signedOut: null, depth: -1 }
    const button = list[0]
    const attr = button.getAttribute?.('data-signed-out')
    return { found: 1, signedOut: attr === 'true' ? true : attr === 'false' ? false : null, depth: button.parentElement ? 1 : 0 }
  } catch { return { found: 0, signedOut: null, depth: -1 } }
}

/** Which actions the account menu offers for these facts: Feedback always; the sign-in row says what it will do when the host said, else "Sign in or sign out". */
export function railHostAccountRows(facts) {
  const signedOut = facts?.signedOut
  const sign = signedOut === true
    ? { action: 'sign-in', label: 'Sign in to DSH', hint: 'The DSH host sign-in (DeepSeek account or API key)' }
    : signedOut === false
      ? { action: 'sign-out', label: 'Sign out of DSH', hint: 'The DSH host account; asks for confirmation' }
      : { action: 'sign-in-or-out', label: 'Sign in or out of DSH', hint: 'The DSH host account: signs in while signed out, signs out while signed in' }
  return [
    { action: 'feedback', label: 'Feedback', hint: 'Opens the DSH feedback questionnaire in a new tab' },
    sign,
  ]
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Poll `read()` until it returns something other than null / undefined / false, at most `limit` ms. */
async function until(read, { limit = 1200, step = 40, sleep = defaultSleep } = {}) {
  const started = Date.now()
  for (;;) {
    let value = null
    try { value = read() } catch { value = null }
    if (value !== null && value !== undefined && value !== false) return value
    if (Date.now() - started >= limit) return null
    await sleep(step)
  }
}

/** The host menu row whose label starts with one of `labels` (the row also holds the shortcut keycaps: "Settings⌥⌘,"). */
export function railHostMenuItem(doc, labels) {
  const items = [...(doc?.querySelectorAll?.('[role="menuitem"]') ?? [])]
  for (const label of labels) {
    const found = items.find(item => text(item.textContent).startsWith(label) && !item.closest?.('[data-hm-account-menu], [data-hm-more-menu]'))
    if (found !== undefined) return found
  }
  return null
}

/**
 * Drive the host launcher. `action` is a RAIL_HOST_ACTIONS entry (or its id); `section` (Settings only) the label of the Settings dialog's section button to select after it opens
 * ('Account', 'General', 'Models'); `ensureOpen()` (optional) is called once when the launcher is absent (a COLLAPSED host column draws none) and may expand the column.
 * Returns { ok, message, sectionMissing }. Never throws; always clears the driving flag. A refusal says what was missing, in words.
 */
export async function railHostAccountDrive({ doc, action, section = '', ensureOpen = null, sleep = defaultSleep, limit = 1200 }) {
  const entry = typeof action === 'string' ? RAIL_HOST_ACTIONS[action] : action
  if (entry === undefined || entry === null) return { ok: false, message: 'This row has no host action.', sectionMissing: false }
  const root = doc?.documentElement
  const setDriving = on => { try { if (on) root?.setAttribute?.(RAIL_HOST_DRIVING_ATTR, ''); else root?.removeAttribute?.(RAIL_HOST_DRIVING_ATTR) } catch { /* no attribute to set */ } }
  const closeMenu = () => {
    try { doc.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })) } catch { /* nothing to close */ }
  }
  setDriving(true)
  try {
    let launcher = doc.querySelector(RAIL_HOST_ACCOUNT_SELECTOR)
    if (launcher === null && typeof ensureOpen === 'function') {
      try { ensureOpen() } catch { /* the host refused to expand: reported below */ }
      launcher = await until(() => doc.querySelector(RAIL_HOST_ACCOUNT_SELECTOR), { limit: limit + 800, sleep })
    }
    if (launcher === null) return { ok: false, message: 'The DSH host sidebar is closed or has no account launcher here. Open the host sidebar (the toggle at the top of the rail), then try again.', sectionMissing: false }
    launcher.click()
    const item = await until(() => railHostMenuItem(doc, entry.labels), { limit, sleep })
    if (item === null) {
      closeMenu()
      return { ok: false, message: `The DSH host menu has no "${entry.labels.join('" or "')}" row (another host version or language).`, sectionMissing: false }
    }
    item.click()
    if (entry.id !== 'settings' || section === '') return { ok: true, message: '', sectionMissing: false }
    // the Settings dialog: its navigation lists the sections as buttons; "Account" exists only while signed in
    const button = await until(() => {
      const dialogs = [...doc.querySelectorAll('[role="dialog"]')]
      for (const dialog of dialogs) {
        const hit = [...dialog.querySelectorAll('button')].find(candidate => text(candidate.textContent) === section)
        if (hit !== undefined) return hit
      }
      return null
    }, { limit, sleep })
    if (button === null) return { ok: true, message: `The host Settings opened; it has no "${section}" section${section === 'Account' ? ' (it appears once you are signed in)' : ''}, so it shows its first section.`, sectionMissing: true }
    button.click()
    return { ok: true, message: '', sectionMissing: false }
  } catch (error) {
    return { ok: false, message: `The host refused: ${error instanceof Error ? error.message : String(error)}`, sectionMissing: false }
  } finally {
    setDriving(false)
  }
}
