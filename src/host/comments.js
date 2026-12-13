// Editing and deleting comments.
//
// Why needed: comments are the agent's main input when reading a card (progress, review conclusions, handoff notes are all written there).
// Previously they could only be added, not changed - a mis-written sentence, a duplicate, or an outdated conclusion could only stay and mislead the next person (issue #19).
//
// Two rules:
//   1. Edit/delete both keep history (who, when, what it was before), so the ledger does not look like it "always said this";
//   2. Report an error if it does not exist; no silent success.
import { text } from './domain.js'

const clip = (value, max = 30) => {
  const raw = String(value ?? '')
  return raw.length > max ? `${raw.slice(0, max)}…` : raw
}

/** Edit a comment (body only). */
export async function updateTaskComment(store, taskId, commentId, body, by = 'User') {
  const content = text(body, 20000)
  if (content === undefined) throw new Error('body is required (give the new body to edit a comment)')
  const wanted = String(commentId ?? '').trim()
  if (wanted === '') throw new Error('commentId is required')
  let result
  await store.mutate(state => {
    const task = state.tasks.find(item => item.id === String(taskId ?? ''))
    if (task === undefined) throw new Error(`no task ${taskId}`)
    const target = (task.comments ?? []).find(item => item.id === wanted)
    if (target === undefined) throw new Error(`no comment ${wanted}`)
    const before = String(target.body ?? '')
    if (before === content) throw new Error('The new body is the same as the original: either change the content, or delete it with action=remove')
    target.body = content
    target.editedAt = Date.now()
    target.editedBy = String(by ?? 'User').slice(0, 60)
    task.history = [...(task.history ?? []), {
      at: Date.now(), by: String(by ?? 'User').slice(0, 60), status: task.status,
      note: `Edited comment ${target.id} (${clip(before, 20)} → ${clip(content, 20)})`,
    }]
    task.updatedAt = Date.now()
    result = task
  })
  return { task: result }
}

/** Delete a comment. */
export async function removeTaskComment(store, taskId, commentId, by = 'User') {
  const wanted = String(commentId ?? '').trim()
  if (wanted === '') throw new Error('commentId is required')
  let result
  await store.mutate(state => {
    const task = state.tasks.find(item => item.id === String(taskId ?? ''))
    if (task === undefined) throw new Error(`no task ${taskId}`)
    const target = (task.comments ?? []).find(item => item.id === wanted)
    if (target === undefined) throw new Error(`no comment ${wanted}`)
    task.comments = task.comments.filter(item => item.id !== wanted)
    task.history = [...(task.history ?? []), {
      at: Date.now(), by: String(by ?? 'User').slice(0, 60), status: task.status,
      note: `Deleted comment ${wanted} (${String(target.author ?? '')}: ${clip(target.body)})`,
    }]
    task.updatedAt = Date.now()
    result = task
  })
  return { task: result }
}
