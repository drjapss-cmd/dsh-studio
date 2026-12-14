/* The side chat's message store: a faithful, PURE port of the website's `chat/chatStore.ts` (messages per thread, optimistic human send, an agent replies ONLY
   when @mentioned and then exactly once). Injectable and useSyncExternalStore-compatible like workbench-store.js. SAMPLE ONLY: nothing leaves the tab, nothing
   is saved, and the agent's reply is the website's own simulated line, kept so the sample never looks like a real answer.

   Unread counts are NOT kept here: the header pill shows the rail's Chat count (the same number, so the two can never disagree, as on the website). */

import { WORKBENCH_SAMPLE_MESSAGES } from './workbench-sample.js'

/** The simulated reply's suffix, verbatim from the website. It says, in the message itself, that no backend answered. */
export const WORKBENCH_SIMULATED_REPLY_NOTE = '(Sample reply — no backend yet.)'

/** The agent whose `@Name` appears in the body (case-insensitive), or null. */
export function workbenchMentionedAgent(body, agents) {
  const lower = String(body ?? '').toLowerCase()
  return (agents ?? []).find(agent => lower.includes(`@${String(agent.name).toLowerCase()}`)) ?? null
}

const seedMessages = () => {
  const byThread = {}
  for (const entry of WORKBENCH_SAMPLE_MESSAGES) byThread[entry.threadId] = [...(byThread[entry.threadId] ?? []), entry]
  return byThread
}

/** A fresh chat store. `now` and `nextId` are injectable so tests are deterministic. */
export function workbenchCreateChat({ now = () => 'now' } = {}) {
  let counter = 0
  let state = { messages: seedMessages() }
  const listeners = new Set()
  const emit = next => {
    state = next
    for (const listener of Array.from(listeners)) listener()
  }
  return {
    getState: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** The messages of ONE thread (a thread never shows another thread's messages). */
    messagesFor: threadId => state.messages[threadId] ?? [],
    /** Append a human message; when it @mentions an agent, the simulated reply follows, once. A blank body sends nothing. */
    send({ threadId, body, agents = [] }) {
      const text = String(body ?? '').trim()
      if (text === '') return { human: null, agentReply: null }
      counter += 1
      const at = now()
      const human = { id: `msg-local-${counter}`, threadId, senderId: 'me', senderType: 'human', body: text, createdAt: at, seenBy: [] }
      const agent = workbenchMentionedAgent(text, agents)
      const agentReply = agent === null ? null : { id: `msg-agent-${counter}`, threadId, senderId: agent.id, senderType: 'agent', body: `${agent.name} is on it. ${WORKBENCH_SIMULATED_REPLY_NOTE}`, createdAt: at, seenBy: [] }
      emit({ messages: { ...state.messages, [threadId]: [...(state.messages[threadId] ?? []), human, ...(agentReply === null ? [] : [agentReply])] } })
      return { human, agentReply }
    },
    reset() {
      counter = 0
      emit({ messages: seedMessages() })
    },
  }
}

/** The chat store a browser tab shares. */
export const workbenchChat = workbenchCreateChat({ now: () => 'now' })
