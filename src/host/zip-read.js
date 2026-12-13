// Minimal ZIP reader (stored + deflate) for the Spec Importer. Pure Node, no dependency, bounded.
// Reads the central directory, so archives written by any tool work. Encrypted / zip64 / other methods are refused.

import { inflateRawSync } from 'node:zlib'

export const ZIP_LIMITS = { maxEntries: 200, maxEntryBytes: 1_500_000, maxTotalBytes: 6_000_000 }

/** Entry names are untrusted: drop absolute paths and any traversal. Returns '' for unusable names. */
export function safeEntryName(raw) {
  const name = String(raw ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (name === '' || name.split('/').some(part => part === '..') || /^[A-Za-z]:/.test(name)) return ''
  return name
}

/** @returns {{ ok: true, files: {name:string, text:string}[], skipped: string[] } | { ok: false, error: string }} */
export function readZipTextFiles(buffer, { match = /\.md$/i, limits = ZIP_LIMITS } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return { ok: false, error: 'This is not a ZIP archive (too small).' }
  // End of central directory record: scan backwards (a comment may follow it).
  let eocd = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65_535); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return { ok: false, error: 'This is not a ZIP archive (no central directory).' }
  const total = buffer.readUInt16LE(eocd + 10)
  const dirOffset = buffer.readUInt32LE(eocd + 16)
  if (total === 0xffff || dirOffset === 0xffffffff) return { ok: false, error: 'ZIP64 archives are not supported.' }
  if (total > limits.maxEntries) return { ok: false, error: `The archive has ${total} entries; the limit is ${limits.maxEntries}.` }
  const files = []
  const skipped = []
  let used = 0
  let pos = dirOffset
  for (let n = 0; n < total; n += 1) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) return { ok: false, error: 'The ZIP central directory is damaged.' }
    const flags = buffer.readUInt16LE(pos + 8)
    const method = buffer.readUInt16LE(pos + 10)
    const compressed = buffer.readUInt32LE(pos + 20)
    const size = buffer.readUInt32LE(pos + 24)
    const nameLen = buffer.readUInt16LE(pos + 28)
    const extraLen = buffer.readUInt16LE(pos + 30)
    const commentLen = buffer.readUInt16LE(pos + 32)
    const localOffset = buffer.readUInt32LE(pos + 42)
    const rawName = buffer.toString('utf8', pos + 46, pos + 46 + nameLen)
    pos += 46 + nameLen + extraLen + commentLen
    if (rawName.endsWith('/')) continue
    const name = safeEntryName(rawName)
    if (name === '' ) { skipped.push(`${rawName} (unsafe path)`); continue }
    if (/(^|\/)(__MACOSX|\.git|node_modules)\//.test(name) || /(^|\/)\._/.test(name)) continue
    if (!match.test(name)) continue
    if ((flags & 1) !== 0) { skipped.push(`${name} (encrypted)`); continue }
    if (size > limits.maxEntryBytes) { skipped.push(`${name} (larger than ${limits.maxEntryBytes} bytes)`); continue }
    used += size
    if (used > limits.maxTotalBytes) return { ok: false, error: `The archive expands to more than ${limits.maxTotalBytes} bytes.` }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) return { ok: false, error: `Entry ${name} is damaged.` }
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    const data = buffer.subarray(dataStart, dataStart + compressed)
    let raw
    try {
      if (method === 0) raw = data
      else if (method === 8) raw = inflateRawSync(data, { maxOutputLength: limits.maxEntryBytes })
      else { skipped.push(`${name} (compression method ${method})`); continue }
    } catch {
      skipped.push(`${name} (could not be unpacked)`)
      continue
    }
    files.push({ name, text: raw.toString('utf8').replace(/^\uFEFF/, '') })
  }
  files.sort((a, b) => a.name.localeCompare(b.name))
  return { ok: true, files, skipped }
}
