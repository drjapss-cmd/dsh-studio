// 飞书文档正文的解析：把 lark-cli docs +fetch 的输出变成 { ok, title, text, error }。
// 纯函数，方便单测；起进程那半在 executor.js 的 pullFeishuDoc。
//
// lark-cli 的形状（1.0.x）：
//   { ok: true, identity: 'user', data: { document: { content: '<title>…</title>\n正文 markdown' } } }
// 失败时：{ ok: false, error: { message: '…' } }

/** 解析 lark-cli 的 fetch 输出。坏 JSON 按「原样当正文」处理，不抛。 */
export function parseFeishuDocFetch(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return { ok: false, text: '', title: '', error: 'Fetched an empty body: the document may be empty, or the app lacks read permission' }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    // 有的版本/包装会直接吐 markdown：那就原样当正文
    return { ok: true, title: '', text: text.slice(0, 60000), error: '' }
  }
  if (parsed?.ok === false) {
    const message = parsed?.error?.message ?? 'Unknown error'
    return { ok: false, text: '', title: '', error: `lark-cli error: ${String(message).slice(0, 260)} (the app may not have been added as a document collaborator yet)` }
  }
  const content = String(parsed?.data?.document?.content ?? '')
  if (content.trim() === '') return { ok: false, text: '', title: '', error: 'Fetched an empty body: the document may be empty, or the app lacks read permission' }
  const title = content.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim() ?? ''
  const body = content.replace(/<title>[\s\S]*?<\/title>\s*/, '')
  return { ok: true, title, text: body.slice(0, 60000), error: '' }
}
