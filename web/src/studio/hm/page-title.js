/* The visible page title (P03A G1). routes.js `routeNav(route)` decides the title and the rail destination of every route as ONE pure state; this draws it:
   a real <h1> for the preserved Studio pages (Dashboard, Requirements, Test Cases, Releases, Insights, Studio Settings, the DSH host's Workspace Settings), so the page a person
   reaches through the rail, the account menu or a deep link says where they are, and the three settings destinations read as three different pages.

   It wraps the original page; it does not rebuild it. Rendering only (h comes from client()), so Node can server-render it. */

import { client } from '../context.js'
import { documentTitle, routeNav } from './routes.js'

const BAR = 'flex min-w-0 flex-none items-center gap-3 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3'
export const PAGE_TITLE_CLASS = 'm-0 min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100'

/** The <h1> alone (the Project frame places it inside its own header). */
export function PageHeading({ title, className = PAGE_TITLE_CLASS }) {
  const { h } = client()
  return h('h1', { id: 'hm-page-title', 'data-hm-page-title': title, tabIndex: -1, className }, title)
}

/** An original Studio page under its title: a column that keeps the page's own scrolling and sizing. */
export function TitledPage({ route, children }) {
  const { h } = client()
  const nav = routeNav(route)
  if (nav.title === '') return children
  return h('div', { className: 'flex min-h-0 min-w-0 flex-1 flex-col', 'data-hm-titled-page': route.surfaceId },
    h('div', { className: BAR }, h(PageHeading, { title: nav.title })),
    h('div', { className: 'flex min-h-0 min-w-0 flex-1 flex-col overflow-auto' }, children))
}

/** The browser tab title follows the page: set on a route change, put back when the Studio unmounts. A host that never shows a title keeps its own. */
export function useDocumentTitle(route, enabled = true) {
  const { React } = client()
  const original = React.useRef(null)
  const next = enabled ? documentTitle(route) : ''
  React.useEffect(() => {
    if (typeof document === 'undefined' || next === '') return undefined
    if (original.current === null) original.current = document.title
    document.title = next
    return undefined
  }, [next])
  React.useEffect(() => () => { if (typeof document !== 'undefined' && original.current !== null) document.title = original.current }, [])
}
