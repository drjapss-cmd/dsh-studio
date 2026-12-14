/* The right workbench's tab store: a faithful, PURE port of the HeyMogul website's `workspace-shell/store.ts` (branch feat/team-dm-panel).
   `useSyncExternalStore`-compatible (getState is stable until something really changes; subscribe returns an unsubscribe) and INJECTABLE: workbenchCreateStore()
   makes an independent instance for tests, `workbenchStore` is the one a browser tab shares. No React, no window.

   It holds only what the address cannot: the open tabs and their order, the active tab id, and the memory of the tab (and chat thread) last shown. Whether the
   panel is OPEN is never stored here: it is read from the `#hm:` query (`wb=open`, workbench-route.js). Closing the panel keeps the tabs. */

import { DEFAULT_WORKBENCH_TAB, workbenchIsOpenIn } from './workbench-route.js'

/** The tabs a fresh workbench starts with: exactly the website's three (so the header badge starts at 3). */
const initialTabs = () => [
  { id: 'tab-inspector', type: 'inspector', title: 'Inspector' },
  { id: 'tab-side-chat', type: 'side_chat', title: 'Side chat' },
  { id: 'tab-start', type: DEFAULT_WORKBENCH_TAB, title: 'Start here' },
]

/** A fresh, independent store. */
export function workbenchCreateStore() {
  let seq = 3 // ids of tabs added later never repeat, even after a close (the website's `tabs.length + 1` could)
  let state = { tabs: initialTabs(), activeTabId: 'tab-inspector' }
  let lastTab = null
  let lastThread = null
  const listeners = new Set()

  const emit = next => {
    state = next
    for (const listener of Array.from(listeners)) listener()
  }

  const store = {
    /** Stable snapshot: the SAME object until a transition really changes it. */
    getState: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** Add a tab and make it the active one. `chat` is present only on chat tabs. */
    openTab({ type, title, chat }) {
      seq += 1
      const record = { id: `tab-${type}-${seq}`, type, title, ...(chat === undefined ? {} : { chat: { threadId: chat.threadId, participantId: chat.participantId, participantKind: chat.participantKind } }) }
      emit({ tabs: [...state.tabs, record], activeTabId: record.id })
      return record
    },
    /**
     * Open (or focus) a chat tab for one person / agent. Reusing the existing tab is what makes a second click on another row SWITCH the thread instead of
     * piling up duplicate tabs for the same person.
     */
    openChatTab(target) {
      const existing = state.tabs.find(tab => tab.chat?.participantKind === target.participantKind && tab.chat?.participantId === target.participantId)
      if (existing !== undefined) {
        store.setActive(existing.id)
        return existing
      }
      return store.openTab({ type: 'side_chat', title: target.title, chat: { threadId: target.threadId, participantId: target.participantId, participantKind: target.participantKind } })
    },
    setActive(id) {
      if (id === state.activeTabId) return
      emit({ ...state, activeTabId: id })
    },
    /** Remove a tab; closing the active one activates the first remaining (or none). */
    closeTab(id) {
      if (!state.tabs.some(tab => tab.id === id)) return
      const tabs = state.tabs.filter(tab => tab.id !== id)
      emit({ tabs, activeTabId: state.activeTabId === id ? (tabs[0]?.id ?? null) : state.activeTabId })
    },
    /** The tab (and chat thread) the panel last SHOWN. Closing removes `wbTab` from the address, so a closed panel cannot answer "where was I?": this does. */
    remember(tab, chatThreadId = null) {
      lastTab = tab
      lastThread = chatThreadId
    },
    lastTab: () => lastTab,
    /** The thread belonging to lastTab, when that was a chat tab. */
    lastChatThread: () => lastThread,
    /** The number on the header toggle: how many tabs are open. */
    tabCount: () => state.tabs.length,
    /** Test seam: back to the initial state (the remembered tab is session memory too). */
    reset() {
      seq = 3
      lastTab = null
      lastThread = null
      emit({ tabs: initialTabs(), activeTabId: 'tab-inspector' })
    },
  }
  return store
}

/** The store a browser tab shares (the shell mounts once; a component never keeps a second copy). */
export const workbenchStore = workbenchCreateStore()

/** For later openers (the Team roster, Chat, Inbox): open or focus the chat tab of one person / agent in the shared store. Pair it with a navigate to
 *  `wb=open&wbTab=side_chat&wbThread=<id>` (workbench-views.js workbenchOpenChat does both). */
export function openWorkbenchChatTab(target) {
  return workbenchStore.openChatTab(target)
}

/** Is the panel open in this `#hm:` route (or query)? Derived from `?wb=open`, never stored. */
export function workbenchIsOpen(routeOrQuery) {
  return workbenchIsOpenIn(routeOrQuery?.query ?? routeOrQuery)
}
