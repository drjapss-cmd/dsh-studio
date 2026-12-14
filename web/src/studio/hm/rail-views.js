/* The rail and the phone bar as presentational components, ported from the website (PillarRail / GlobalRail "workspace" variant, ShellBottomBar, ShellSidebarToggle):
   same structure, class names, sizes, labels, aria attributes and lucide glyphs; react-router <Link> became a real `#hm:` anchor, the shadcn / Radix bits became plain
   elements with the same Tailwind classes, and every lit colour has a `dark:` partner (the website has no dark theme).

   They are rendered by the HOST's React (the `sidebar` seat and a body portal), so they are built from `hostReact` and read NOTHING from this bundle's context. They hold
   no state: props in, markup and callbacks out (rail-runtime.js owns the state). Tailwind in this bundle is scoped to `[data-dsh-studio]`, and these components sit outside
   it, so each root carries `data-dsh-studio` + `data-theme` with `display: contents` (no box of its own, nothing to lay out). */

import { RAIL_BAR_HEIGHT, RAIL_WIDTH } from './rail-mode.js'
import { RAIL_NAV_LABEL, RAIL_MORE_NOTE, railKeyAction, railMoreKeyAction } from './rail-model.js'
import { railGlyph } from './rail-icons.js'
import { radioKeyTarget } from './shell-model.js'

const cx = (...parts) => parts.filter(Boolean).join(' ')
/* A <button> / <a> with a `rounded-*` class keeps the browser's own padding, border and background (Studio's reset skips it), so each one states them. */
const RESET = 'm-0 appearance-none border-0 bg-transparent p-0 [font-family:inherit] cursor-pointer no-underline'
const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:focus-visible:ring-indigo-400'
const MOTION = 'transition-colors motion-reduce:transition-none'

/** Is this a plain primary-button click (not a modified one that should open the link in a new tab)? */
export const railPlainClick = event => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/**
 * Arrow / Home / End move focus between the items of a list, Escape closes a flyout, Space activates (an anchor only reacts to Enter). Reads the DOM, no state.
 * `itemSelector` names the items inside the event's currentTarget.
 */
export function railHandleKey(event, { itemSelector, flyoutOpen = false, onClose = () => {} }) {
  const nav = event.currentTarget
  const items = [...nav.querySelectorAll(itemSelector)]
  const current = event.target?.closest?.(itemSelector)
  const action = railKeyAction(event.key, { index: Math.max(0, items.indexOf(current)), count: items.length, flyoutOpen })
  if (action === null) return
  if (action.type === 'focus') { event.preventDefault(); items[action.index]?.focus() } else if (action.type === 'close') { event.preventDefault(); onClose() } else if (action.type === 'open' && event.key === ' ' && current) { event.preventDefault(); current.click() }
}

export function createRailViews({ hostReact }) {
  const h = hostReact.createElement
  /* These roots wear the Studio scope marker only so Tailwind applies, and are drawn OUTSIDE the page (in the host sidebar / a body portal): they must not become boxes. `data-hm-host-scope` is the
     stylesheet's exemption from the `html body [data-dsh-studio]` 100vh flex rule (index.css); without it the phone bar's portal root became a 100vh box below #root and doubled the document height
     (independent review B2, 2026-12-14: a blank screen above the bottom bar after scrolling to the end of any page at 390 px). */
  const root = (theme, kind, ...children) => h('div', { 'data-dsh-studio': '', 'data-hm-host-scope': 'rail', 'data-theme': theme === 'dark' ? 'dark' : 'light', 'data-hm-rail-root': kind, style: { display: 'contents' } }, ...children)

  /**
   * The website's ShellSidebarToggle, inline at the top of the rail: it drives the HOST's own sidebar. ONE toggle on screen: it is drawn only while the host column is
   * COLLAPSED (then it is the way back in); expanded, the host's own toggle next to its logo is the single one and this row is an empty 44px spacer, so the six items
   * keep their place when the column opens and closes.
   */
  function toggleButton({ toggle, onToggle }) {
    if (toggle.visible === false) return h('div', { 'aria-hidden': 'true', 'data-hm-rail-toggle-spacer': '', className: 'h-[44px] w-full shrink-0' })
    return h('div', { 'data-testid': 'rail-sidebar-toggle', className: 'flex h-[44px] w-full shrink-0 items-center justify-center' },
      h('button', {
        type: 'button', 'data-testid': 'shell-sidebar-toggle', 'data-hm-rail-toggle': toggle.expanded ? 'expanded' : 'collapsed', 'aria-label': toggle.label, 'aria-expanded': toggle.expanded,
        'aria-disabled': toggle.disabled ? 'true' : undefined, title: toggle.disabled ? toggle.reason : toggle.label,
        onClick: () => { if (!toggle.disabled && typeof onToggle === 'function') onToggle() },
        className: cx(RESET, MOTION, 'flex h-[36px] w-[36px] items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400', toggle.disabled && 'cursor-not-allowed opacity-60'),
      }, railGlyph(h, 'PanelLeft', 'h-[22px] w-[22px]')))
  }

  function railItem(item, props) {
    const count = item.countText !== '' ? h('span', {
      'data-testid': `global-rail-${item.rail}-count`, 'data-hm-badge': item.id, 'aria-hidden': 'true',
      className: cx('absolute right-1.5 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-center text-[9px] font-bold leading-none', item.active ? 'bg-white text-indigo-700 dark:bg-slate-900 dark:text-indigo-300' : 'bg-rose-600 text-white'),
    }, item.countText) : null
    return h('a', {
      key: item.id, href: item.href, title: item.label, 'aria-label': item.ariaLabel, 'aria-current': item.active ? 'page' : undefined,
      'data-testid': `global-rail-${item.rail}`, 'data-hm-rail-item': item.rail, 'data-hm-flyout-item': item.flyout ? 'true' : undefined,
      onClick: event => props.onItemClick(item, event),
      onMouseEnter: item.flyout ? () => props.onItemEnter(item) : undefined,
      onMouseLeave: item.flyout ? () => props.onItemLeave(item) : undefined,
      onFocus: item.flyout ? event => props.onItemFocus(item, event) : undefined,
      className: cx(
        'relative flex h-[44px] w-full shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 no-underline', MOTION, RING,
        item.active ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/70 dark:hover:text-slate-100'),
    }, railGlyph(h, item.iconKey, 'h-4 w-4 shrink-0'), h('span', { className: 'w-full whitespace-nowrap text-center text-[10px] font-semibold leading-tight' }, item.label), count)
  }

  /**
   * "Skip to content": the FIRST focusable element of the page (independent review m4: the shell's own link sat about twenty Tabs in, behind the host sidebar and the rail). The rail is drawn in the host
   * sidebar, which precedes the page in the DOM, so this is where a first-Tab link can live. It lands on the HeyMogul outlet when a HeyMogul page is shown, otherwise on the host's own main region
   * (the Conversation). Visually hidden until focused.
   */
  function skipLink() {
    return h('a', {
      key: 'skip', href: '#hm-outlet', 'data-hm-skip-global': '', 'data-testid': 'rail-skip-link',
      onClick: event => {
        event.preventDefault()
        if (typeof document === 'undefined') return
        const target = document.getElementById('hm-outlet') ?? document.querySelector('main, [role="main"]')
        if (target === null) return
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
        target.focus()
      },
      className: cx(RESET, RING, 'sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded-lg focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white'),
    }, 'Skip to content')
  }

  /**
   * The far-left rail. 64px (`w-[64px]`, `max-w-full` so a host column narrower than that, the 56px collapsed one, clips instead of overlapping the page), 44px targets,
   * the sidebar toggle on top, the six destinations below. Hovering a Chat / Apps item calls onItemEnter, leaving onItemLeave, keyboard focus onItemFocus.
   */
  function RailNav(props) {
    return root(props.theme, 'rail', skipLink(), h('nav', {
      'aria-label': RAIL_NAV_LABEL, 'data-testid': 'global-icon-rail', 'data-hm-rail': '', 'data-hm-rail-width': String(RAIL_WIDTH),
      onKeyDown: event => railHandleKey(event, { itemSelector: '[data-hm-rail-item]', flyoutOpen: props.flyoutOpen === true, onClose: props.onEscape }),
      className: 'flex h-full w-[64px] max-w-full shrink-0 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden border-r border-slate-200 bg-slate-50 py-2 dark:border-slate-700 dark:bg-slate-800 [scrollbar-width:none]',
    }, toggleButton(props), ...props.items.map(item => railItem(item, props)), props.more ? moreButton(props.more, 'rail') : null, props.account ? accountBottom(props.account) : null))
  }

  /**
   * The account avatar at the BOTTOM of the rail (the website's GlobalRail: a flex spacer, a separator, then `global-rail-avatar` with a 36px dark circle). It opens the account menu to the right
   * of the rail and upward (rail-account.js, RailAccountMenu). A control: aria-haspopup="menu" / aria-expanded, in the rail's arrow-key walk, never aria-current.
   */
  function accountBottom(account) {
    return [
      h('span', { key: 'spacer', 'aria-hidden': 'true', className: 'min-h-[8px] flex-1' }),
      h('span', { key: 'rule', 'aria-hidden': 'true', className: 'my-1 h-px w-full shrink-0 bg-slate-200 dark:bg-slate-700' }),
      h('div', { key: 'avatar', 'data-testid': 'global-rail-avatar', className: 'flex h-[44px] w-full shrink-0 items-center justify-center' },
        h('button', {
          type: 'button', title: 'Account & settings', 'aria-label': account.label, 'aria-haspopup': 'menu', 'aria-expanded': account.expanded, 'aria-controls': account.expanded ? 'hm-rail-account-menu' : undefined,
          'data-testid': 'global-rail-account', 'data-hm-account-trigger': 'rail', 'data-hm-rail-item': 'account', onClick: event => account.onToggle(event),
          className: cx(RESET, RING, 'flex h-9 w-9 items-center justify-center rounded-full bg-slate-900! text-xs font-bold text-white shadow-sm motion-safe:transition-transform motion-safe:hover:scale-105 dark:bg-slate-100! dark:text-slate-900', account.expanded && 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-indigo-400'),
        }, account.initials)),
    ]
  }

  /**
   * The account menu (rail-account.js model): the shell's nativeAccount content, as a role=menu popover beside the rail. Rows are role=menuitem (appearance: menuitemradio) at 44px; arrows / Home / End /
   * Enter / Space as the More menu (railMoreKeyAction); Escape / Tab / an outside press close it in the container. A disabled row says why as text.
   */
  function RailAccountMenu(props) {
    const model = props.model
    const placement = props.placement ?? { kind: 'rail', left: 72, top: 8 }
    const style = { left: placement.left, top: placement.top, zIndex: 60, ...(placement.maxHeight === null || placement.maxHeight === undefined ? {} : { maxHeight: placement.maxHeight }) }
    const onKeyDown = event => {
      if (event.key === 'Escape' || event.key === 'Esc' || event.key === 'Tab') return // closing is the container's job
      const rows = [...event.currentTarget.querySelectorAll('[data-hm-account-row]')]
      const current = event.target?.closest?.('[data-hm-account-row]')
      const group = current?.getAttribute?.('data-hm-account-radio') === null || current?.getAttribute?.('data-hm-account-radio') === undefined ? null : [...current.parentElement.querySelectorAll('[data-hm-account-row]')]
      // inside the Appearance radios Left / Right move too (the shell's radiogroup rule)
      if (group !== null && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const next = radioKeyTarget(group.length, group.indexOf(current), event.key)
        if (next !== null) { event.preventDefault(); group[next]?.focus(); group[next]?.click(); return }
      }
      const action = railMoreKeyAction(event.key, { index: rows.indexOf(current), count: rows.length })
      if (action === null) return
      if (action.type === 'focus') { event.preventDefault(); rows[action.index]?.focus() } else if (action.type === 'activate') { event.preventDefault(); rows[action.index]?.click() }
    }
    const SECTION = 'text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400'
    const rowClass = (row, extra) => cx(RESET, MOTION, RING, 'flex min-h-[44px] w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium no-underline', extra,
      row.disabled ? 'cursor-not-allowed text-slate-500 dark:text-slate-400' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')
    const rowBody = row => [
      row.iconKey ? railGlyph(h, row.iconKey, 'mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400') : null,
      h('span', { className: 'min-w-0' }, h('span', { className: 'block' }, row.label),
        row.disabled && row.reason ? h('span', { 'data-hm-account-reason': row.id, className: 'block text-[10px] font-normal text-slate-600 dark:text-slate-300' }, row.reason) : null,
        row.hint ? h('span', { className: 'block text-[10px] font-normal text-slate-500 dark:text-slate-400' }, row.hint) : null)]
    const rowEl = row => {
      const common = { key: row.id, role: 'menuitem', tabIndex: -1, 'data-hm-account-row': row.id, 'aria-disabled': row.disabled ? 'true' : undefined, className: rowClass(row, '') }
      if (row.kind === 'link') return h('a', { ...common, href: row.href, download: row.download, onClick: () => props.onPick(row) }, ...rowBody(row))
      return h('button', { ...common, type: 'button', onClick: () => { if (!row.disabled) props.onPick(row) } }, ...rowBody(row))
    }
    const group = (section, children) => h('div', { key: section.id, role: 'group', 'aria-label': section.label || undefined, 'data-hm-account-section': section.id, className: 'space-y-0.5 border-t border-slate-100 p-1.5 dark:border-slate-800' },
      section.label ? h('div', { role: 'presentation', className: cx('px-2.5 py-1', SECTION) }, section.label) : null, ...children)
    const sectionEl = section => {
      if (section.kind === 'persona') {
        return h('div', { key: section.id, 'data-hm-account-section': 'persona', className: 'p-3.5' }, h('div', { className: cx('mb-1', SECTION) }, section.title),
          h('div', { className: 'text-sm font-bold text-slate-900 dark:text-slate-100' }, section.name), h('div', { className: 'text-xs text-slate-600 dark:text-slate-300' }, section.email),
          h('div', { className: 'mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' }, railGlyph(h, 'TriangleAlert', 'h-3.5 w-3.5 shrink-0'), section.note))
      }
      if (section.kind === 'identity') {
        return h('div', { key: section.id, 'data-hm-account-section': 'identity', 'data-hm-identity-tone': section.identity.tone, className: 'border-t border-slate-100 px-3.5 py-2.5 dark:border-slate-800' }, h('div', { className: SECTION }, section.title),
          h('div', { className: 'mt-0.5 flex items-center gap-2' }, h('span', { title: section.identity.title || undefined, className: 'min-w-0 truncate text-xs font-semibold text-slate-900 dark:text-slate-100' }, section.identity.label),
            h('span', { className: cx('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold', section.identity.tone === 'admin' ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300') }, section.identity.toneLabel)),
          section.identity.title ? h('div', { className: 'mt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, section.identity.title) : null)
      }
      if (section.kind === 'rows') return group(section, section.rows.map(rowEl))
      if (section.kind === 'appearance') {
        return group(section, [h('div', { key: 'radios', role: 'group', 'aria-label': 'Appearance', 'data-hm-account-radios': '', className: 'grid grid-cols-3 gap-1' }, ...section.options.map(option => h('button', {
          key: option.id, type: 'button', role: 'menuitemradio', 'aria-checked': option.checked, tabIndex: -1, 'data-hm-account-row': option.id, 'data-hm-account-radio': option.key, onClick: () => props.onPick(option),
          className: cx(RESET, MOTION, RING, 'flex min-h-[44px] items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold', option.checked ? 'border-indigo-600 bg-indigo-50! text-indigo-700 dark:bg-indigo-950! dark:text-indigo-300' : 'border-slate-200 bg-white! text-slate-700 hover:bg-slate-50! dark:border-slate-700 dark:bg-slate-900! dark:text-slate-300 dark:hover:bg-slate-800!'),
        }, option.checked ? railGlyph(h, 'Check', 'h-3 w-3') : null, option.label)))])
      }
      if (section.kind === 'error') return h('p', { key: section.id, role: 'alert', 'data-hm-account-error': '', className: 'm-0 border-t border-amber-200 bg-amber-50 px-3.5 py-2 text-[11px] leading-snug text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' }, section.text)
      if (section.kind === 'help') return h('div', { key: section.id, role: 'region', 'aria-label': 'Help', 'data-hm-account-section': 'help', className: 'space-y-2 border-t border-slate-100 p-3.5 text-xs leading-snug text-slate-700 dark:border-slate-800 dark:text-slate-300' }, h('div', { className: SECTION }, section.title), h('p', { className: 'm-0' }, section.text))
      return h('div', { key: section.id, 'data-hm-account-section': 'footer', 'data-hm-account-footer': '', className: 'space-y-0.5 border-t border-slate-100 px-3.5 py-2 text-[10px] leading-snug text-slate-500 dark:border-slate-800 dark:text-slate-400' }, ...section.lines.map((line, index) => h('div', { key: index }, line)))
    }
    return root(props.theme, 'account', h('div', {
      id: 'hm-rail-account-menu', ref: props.boxRef, role: 'menu', tabIndex: -1, 'aria-label': model.label, 'data-testid': 'global-rail-account-panel', 'data-hm-account-menu': 'rail', onKeyDown, style,
      className: 'fixed max-h-[calc(100svh-16px)] w-72 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
    }, ...model.sections.map(sectionEl)))
  }

  /**
   * The website's `•••` entry (PillarRail: label "More", MoreHorizontal, testId `global-rail-overflow`, `activeTone: "slate"`, aria-expanded): a CONTROL, so it never claims aria-current and its
   * open state is the softer slate highlight, not the indigo page pill. aria-haspopup="menu" because it opens a role=menu popover. In the rail it is the 44px entry right after the
   * destinations (as the website and the owner's screenshot have it) and takes part in the rail's arrow-key walk; on the phone bar it is the seventh item (ShellBottomBar's More toggle).
   */
  function moreButton(more, where) {
    const entry = more.entry
    const bar = where === 'bar'
    return h('button', {
      key: 'more', type: 'button', title: entry.label, 'aria-label': entry.ariaLabel, 'aria-haspopup': entry.haspopup, 'aria-expanded': entry.expanded, 'aria-controls': entry.expanded ? 'hm-rail-more-menu' : undefined,
      'data-testid': bar ? 'shell-bottom-more-toggle' : 'global-rail-overflow', 'data-hm-more-trigger': where,
      [bar ? 'data-hm-bottom-item' : 'data-hm-rail-item']: 'more',
      onClick: event => more.onToggle(event),
      className: bar
        ? cx(RESET, MOTION, RING, 'relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0 py-1 text-[10px] tracking-tight', entry.expanded ? 'font-bold text-indigo-600 dark:text-indigo-400' : 'font-medium text-slate-500 dark:text-slate-400')
        : cx(RESET, MOTION, RING, 'relative flex h-[44px] w-full shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1',
          entry.expanded ? 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100' : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/70 dark:hover:text-slate-100'),
    }, railGlyph(h, entry.iconKey, 'h-4 w-4 shrink-0'), h('span', { className: bar ? 'w-full whitespace-nowrap text-center' : 'w-full whitespace-nowrap text-center text-[10px] font-semibold leading-tight' }, entry.label))
  }

  /**
   * The More menu (a popover, the website's `fixed … z-[60] w-64 rounded-2xl border bg-white p-2 shadow-2xl`, dark partners): role=menu, rows role=menuitem at 44px. "Plugins" is a row WITH a
   * submenu (aria-haspopup="menu", aria-expanded): clicking the row opens the host Plugins page, hovering it, its chevron or ArrowRight opens the submenu, a second role=menu BESIDE this one on a
   * desktop (a sibling, fixed, so the first menu's scroll clip never cuts it) and an indented group INSIDE it on a phone (`placement.kind === 'bar'`, no room beside). A disabled row stays
   * focusable (so a screen reader reaches its reason), says why as text, and does nothing. `placement` / `subPlacement` come from railMorePlacement; the container passes `boxRef` / `subRef` to
   * measure them and closes the menu (Escape closes the submenu first, then the menu; Tab, an outside press, a route change); the keys that only MOVE are handled here.
   */
  function RailMoreMenu(props) {
    const model = props.model
    const placement = props.placement ?? { kind: 'rail', left: 72, top: 8 }
    const inline = placement.kind === 'bar'
    const subOpen = props.submenu === true
    const style = inline
      ? { right: placement.right, bottom: `calc(${RAIL_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px) + ${placement.bottomOffset}px)`, zIndex: 60 }
      : { left: placement.left, top: placement.top, zIndex: 60, ...(placement.maxHeight === null || placement.maxHeight === undefined ? {} : { maxHeight: placement.maxHeight }) }
    const onSubmenu = typeof props.onSubmenu === 'function' ? props.onSubmenu : () => {}
    const onKeyDown = event => {
      if (event.key === 'Escape' || event.key === 'Esc' || event.key === 'Tab') return // closing is the container's (document-level) job
      const rows = [...event.currentTarget.querySelectorAll('[data-hm-more-row]')]
      const current = event.target?.closest?.('[data-hm-more-row]')
      const action = railMoreKeyAction(event.key, {
        index: rows.indexOf(current), count: rows.length, isSub: current?.getAttribute?.('data-hm-more-level') === 'sub',
        hasSubmenu: current?.getAttribute?.('aria-haspopup') === 'menu', submenuOpen: subOpen,
      })
      if (action === null) return
      if (action.type === 'focus') { event.preventDefault(); rows[action.index]?.focus() } else if (action.type === 'activate') { event.preventDefault(); rows[action.index]?.click() } else if (action.type === 'openSub') { event.preventDefault(); onSubmenu(true, 'first') } else if (action.type === 'closeSub') { event.preventDefault(); onSubmenu(false, action.focusParent ? 'parent' : '') }
    }
    const disabledReason = row => (row.disabled ? h('span', { 'data-hm-more-reason': row.id, className: 'block text-[10px] font-normal leading-snug text-amber-800 dark:text-amber-200' }, `Unavailable: ${row.reason}`) : null)
    const rowBody = row => [railGlyph(h, row.iconKey, cx('h-4 w-4 shrink-0', row.disabled ? 'text-slate-400 dark:text-slate-500' : 'text-slate-600 dark:text-slate-300')), h('span', { className: 'min-w-0 flex-1' }, h('span', { className: 'block' }, row.label), row.note ? h('span', { className: 'block text-[10px] font-normal leading-snug text-slate-500 dark:text-slate-400' }, row.note) : null, disabledReason(row))]
    const rowClass = (row, extra) => cx(RESET, MOTION, RING, 'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold', extra,
      row.disabled ? 'cursor-not-allowed text-slate-500 dark:text-slate-400' : 'text-slate-900 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800')
    const rowButton = (row, level, extra = {}) => h('button', {
      type: 'button', role: 'menuitem', tabIndex: -1, 'data-hm-more-row': row.id, 'data-hm-more-level': level, 'data-testid': `rail-more-${row.id}`, 'aria-disabled': row.disabled ? 'true' : undefined, title: row.disabled ? row.reason : undefined,
      onClick: () => { if (!row.disabled) props.onPick(row) }, ...extra.props,
      className: rowClass(row, extra.className),
    }, ...rowBody(row), ...(extra.after ?? []))
    const subRows = row => row.submenu.rows.map(sub => h('div', { key: sub.id, role: 'none' }, rowButton(sub, 'sub', { className: inline ? 'pl-9' : '' })))
    const topRow = row => {
      if (row.group !== null && row.group !== undefined) {
        // "Pin to rail": the row opens / closes its list (aria-expanded); the list is an inline group of menuitemcheckbox rows, one per pinnable app (checked = on the rail).
        const open = row.group.open === true
        return h('div', { key: row.id, role: 'none', 'data-hm-more-group': row.id },
          rowButton(row, 'menu', { props: { 'aria-expanded': open, 'aria-controls': open ? row.group.id : undefined } }),
          open ? h('div', { id: row.group.id, role: 'group', 'aria-label': row.label, 'data-hm-pin-list': '', className: 'ml-3 space-y-1 border-l border-slate-100 pl-1 dark:border-slate-800' },
            h('p', { role: 'presentation', className: 'm-0 px-2.5 py-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, row.group.note),
            ...row.group.rows.map(pin => h('div', { key: pin.id, role: 'none' }, rowButton(pin, 'pin', { props: { role: 'menuitemcheckbox', 'aria-checked': pin.checked } })))) : null)
      }
      if (row.submenu === null) {
        return h('div', { key: row.id, role: 'none' }, rowButton(row, 'menu', { props: inline ? {} : { onMouseEnter: () => { if (subOpen) onSubmenu(false, '') } } }))
      }
      // The parent row: the row itself (opens the host Plugins page) + a chevron that only toggles the submenu (mouse; keyboard users have ArrowRight, so it is out of the tab order and the tree).
      // no hover-open on the phone's inline group: a tap fires mouseenter first, and the bottom-anchored menu would grow upward under the finger (the tap then hit "Create your plugin"); the chevron toggles it there
      return h('div', { key: row.id, role: 'none', 'data-hm-more-group': row.id, onMouseEnter: inline ? undefined : () => { if (!subOpen) onSubmenu(true, '') } },
        h('div', { role: 'none', className: 'flex items-center gap-0.5' },
          rowButton(row, 'menu', { props: { 'aria-haspopup': 'menu', 'aria-expanded': subOpen, 'aria-controls': subOpen ? 'hm-rail-more-submenu' : undefined }, className: 'flex-1' }),
          h('button', {
            type: 'button', tabIndex: -1, 'aria-hidden': 'true', 'data-hm-more-chevron': row.id, 'data-testid': `rail-more-${row.id}-chevron`, onClick: () => onSubmenu(!subOpen, ''),
            className: cx(RESET, MOTION, RING, 'flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800'),
          }, railGlyph(h, inline && subOpen ? 'ChevronDown' : 'ChevronRight', 'h-4 w-4'))),
        inline && subOpen ? h('div', { id: 'hm-rail-more-submenu', role: 'menu', 'aria-label': row.submenu.label, 'data-hm-more-submenu': 'inline', className: 'ml-3 space-y-1 border-l border-slate-100 pl-1 dark:border-slate-800' }, ...subRows(row)) : null)
    }
    const parent = model.rows.find(row => row.submenu !== null)
    const sub = props.subPlacement ?? { left: placement.left + 264, top: placement.top }
    const submenuEl = !inline && subOpen && parent !== undefined ? h('div', {
      id: 'hm-rail-more-submenu', ref: props.subRef, role: 'menu', tabIndex: -1, 'aria-label': parent.submenu.label, 'data-testid': 'global-rail-overflow-submenu', 'data-hm-more-menu': 'sub', onKeyDown,
      style: { left: sub.left, top: sub.top, zIndex: 61 }, className: 'fixed w-64 max-w-[calc(100vw-16px)] space-y-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
    }, ...subRows(parent)) : null
    return root(props.theme, 'more', h('div', {
      id: 'hm-rail-more-menu', ref: props.boxRef, role: 'menu', tabIndex: -1, 'aria-label': model.label, 'data-testid': 'global-rail-overflow-panel', 'data-hm-more-menu': placement.kind, onKeyDown,
      style, className: cx('fixed w-64 max-w-[calc(100vw-16px)] space-y-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', 'max-h-[calc(100svh-16px)]'),
    }, h('div', { role: 'presentation', title: RAIL_MORE_NOTE, className: 'px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400' }, model.label),
    ...model.rows.map(topRow),
    props.error ? h('p', { role: 'alert', 'data-hm-more-error': '', className: 'm-0 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[10px] leading-snug text-amber-900 dark:bg-amber-950 dark:text-amber-200' }, props.error) : null),
    submenuEl)
  }

  /**
   * The phone bar (ShellBottomBar): fixed, 56px (`h-14`) plus the safe-area inset, six items, labels, badges, 44px targets. The container portals it into <body> only on a
   * phone (host drawer mode AND narrower than 768px: railBarVisible); `md:hidden` is the same guard in CSS, so it can never sit over a desktop page.
   */
  function RailBottomBar(props) {
    return root(props.theme, 'bar', h('nav', {
      'aria-label': RAIL_NAV_LABEL, 'data-testid': 'shell-bottom-bar', 'data-hm-bottom-bar': '', style: { paddingBottom: 'env(safe-area-inset-bottom, 0px)', zIndex: 40 },
      onKeyDown: event => railHandleKey(event, { itemSelector: '[data-hm-bottom-item]' }),
      className: 'fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white md:hidden dark:border-slate-700 dark:bg-slate-900',
    }, h('div', { className: 'flex h-14 items-center justify-around px-0', style: { height: RAIL_BAR_HEIGHT } }, ...props.items.map(item => h('a', {
      key: item.id, href: item.href, title: item.label, 'aria-label': item.ariaLabel, 'aria-current': item.active ? 'page' : undefined,
      'data-testid': `shell-bottom-${item.rail}`, 'data-hm-bottom-item': item.rail, onClick: event => props.onItemClick(item, event),
      className: cx('relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0 py-1 text-[10px] tracking-tight no-underline', MOTION, RING, item.active ? 'font-bold text-indigo-600 dark:text-indigo-400' : 'font-medium text-slate-500 dark:text-slate-400'),
    }, railGlyph(h, item.iconKey, 'h-4 w-4'), h('span', { className: 'w-full whitespace-nowrap text-center' }, item.label),
    item.countText !== '' ? h('span', { 'aria-hidden': 'true', 'data-hm-badge': item.id, className: 'absolute right-0.5 top-0 flex h-3.5 min-w-[15px] items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white' }, item.countText) : null)),
    props.more ? moreButton(props.more, 'bar') : null)))
  }

  return { RailNav, RailBottomBar, RailMoreMenu, RailAccountMenu, railRoot: root }
}
