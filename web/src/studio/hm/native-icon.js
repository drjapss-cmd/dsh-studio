/* Row icons for the HeyMogul host panels. The host gives a `sidebar.panellist` row an icon component and nothing else (no badge, no tooltip, no disabled state), so the
   Inbox / Chat counts are drawn INSIDE the icon, the only place a plugin can put them (INFERRED from the host's row markup and checked in a real host, see
   docs/HOST-NATIVE-COMPOSITION.md). Hook-free and dependency-free (plain SVG, like Studio's own row icon) so whichever React copy the host renders with can draw it.

   `createNativeIcon(h, panel, count)` returns a component taking the host's `{ size, active }`. Pure apart from `h`. */

/** 16x16 stroke glyphs, one per core destination (same visual weight as the host's own row icons: 1.3px stroke, round caps). */
const PATHS = Object.freeze({
  Inbox: ['M2 9.5 4 3.5h8l2 6', 'M2 9.5h3.2l.8 1.8h4l.8-1.8H14v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z'],
  MessageSquare: ['M3 3h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5V11H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z'],
  Folder: ['M1.8 4.2A1.2 1.2 0 0 1 3 3h3l1.4 1.6H13a1.2 1.2 0 0 1 1.2 1.2v6A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2z'],
  Workflow: ['M2.5 2.5h4v3.5h-4z', 'M9.5 10h4v3.5h-4z', 'M6.5 4.2h2a1.5 1.5 0 0 1 1.5 1.5V10'],
  Users: ['M6 7.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z', 'M1.8 13.4a4.2 4.2 0 0 1 8.4 0', 'M10.4 3a2.2 2.2 0 0 1 0 4.2', 'M11.4 9.2a4 4 0 0 1 2.8 4.2'],
  LayoutGrid: ['M2 2h5v5H2z', 'M9 2h5v5H9z', 'M2 9h5v5H2z', 'M9 9h5v5H9z'],
})

export const glyphKeys = () => Object.keys(PATHS)

/** The text a screen reader / tooltip gets: the label plus the count in words (a colour or a number alone is not an accessible name). */
export function rowLabel(panel, count) {
  const n = Number(count)
  if (!Number.isFinite(n) || n <= 0) return panel.label
  return `${panel.label}, ${n} ${panel.rail === 'chat' ? 'unread' : 'need you'}`
}

/** '9+' beyond 9 so the badge always fits the 16-18px glyph cell. */
export const badgeText = count => (Number(count) > 9 ? '9+' : String(Math.max(0, Math.trunc(Number(count) || 0))))

export function createNativeIcon(h, panel, count = 0) {
  const paths = PATHS[panel.iconKey] ?? PATHS.LayoutGrid
  const n = Number(count)
  function NativePanelIcon(props) {
    const size = typeof props?.size === 'number' ? props.size : 16
    const glyph = h('svg', {
      width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, ...paths.map((d, index) => h('path', { key: index, d })))
    if (!Number.isFinite(n) || n <= 0) return h('span', { 'data-hm-row-icon': panel.id, style: { display: 'inline-flex' } }, glyph)
    return h('span', { 'data-hm-row-icon': panel.id, 'data-hm-row-badge': String(n), style: { position: 'relative', display: 'inline-flex' }, title: rowLabel(panel, n) },
      glyph,
      h('span', {
        'aria-hidden': true,
        style: {
          position: 'absolute', top: -5, right: -4, minWidth: 12, height: 12, padding: '0 2px', boxSizing: 'border-box', borderRadius: 6, background: '#be123c', color: '#fff',
          font: '700 8px/12px system-ui, sans-serif', textAlign: 'center', pointerEvents: 'none',
        },
      }, badgeText(n)),
      h('span', { style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } }, rowLabel(panel, n)))
  }
  NativePanelIcon.displayName = `NativePanelIcon(${panel.id})`
  return NativePanelIcon
}
