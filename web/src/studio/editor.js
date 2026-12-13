/* Small list editor: a title, a hint, add button and a per-row renderer.
 *
 * Styling uses BoardUI tokens: card surface rounded-xl + border-separator-border + bg-background-primary-default,
 * title row text-body-2-semibold, hint text-caption-1-regular, actions are the Button from boardui/index.
 * The three settings panels (Integrations / People / Platform) all use this shell, so changes here affect all of them.
 */

import { Button } from '../boardui/index'

const SURFACE = 'mb-4 flex min-w-0 flex-col overflow-hidden rounded-xl border border-separator-border bg-background-primary-default shadow-sm'
const HEAD = 'flex items-center justify-between gap-3 border-b border-separator-border px-4 py-3'
const HEAD_TITLE = 'min-w-0 truncate text-body-2-semibold text-text-primary'
const BODY = 'flex min-w-0 flex-col gap-3 px-4 py-4'
const HINT = 'text-caption-1-regular text-text-tertiary'

export function createEditor({ h, React }) {
function Editor({ title, hint, rows, onAdd, addLabel, render, empty }) {
  return h('div', { className: SURFACE, 'data-editor': '' },
    h('div', { className: HEAD },
      h('span', { className: HEAD_TITLE }, title),
      h(Button, { variant: 'secondary', size: 'sm', onClick: onAdd }, addLabel ?? 'Add'),
    ),
    h('div', { className: BODY },
      hint !== undefined ? h('div', { className: HINT }, hint) : null,
      rows.length === 0 ? h('div', { className: HINT }, empty ?? 'Nothing here yet.') : null,
      rows.map(render),
    ),
  )
}

  return Editor
}
