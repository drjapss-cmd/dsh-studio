// Screenshots in deliverables: read-only, images only, only files under the allowlisted directory, read as a data URL for the frontend.
// Disk paths are not exposed directly as static assets: that would open a read-only channel onto the whole filesystem.
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif']
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024

/** Allowed root directory: defaults to ~/.dsh/dsh-studio-artifacts, overridable via environment variable. */
export function artifactsRoot() {
  const fromEnv = String(process.env.STUDIO_ARTIFACTS_ROOT ?? '').trim()
  return fromEnv === '' ? join(homedir(), '.dsh', 'dsh-studio-artifacts') : fromEnv
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

/**
 * Read a deliverable's ref as a data URL.
 * Returns { ok:true, mime, dataUrl, bytes } or { ok:false, error } (the error message is for humans).
 */
export async function readArtifactImage(ref, root = artifactsRoot()) {
  const raw = String(ref ?? '').trim()
  if (raw === '') return { ok: false, error: 'This deliverable has no file path (ref)' }
  const ext = extname(raw).toLowerCase()
  if (!IMAGE_EXTENSIONS.includes(ext)) return { ok: false, error: 'Only png / jpg / webp / gif screenshots are supported; got ' + (ext === '' ? '(no extension)' : ext) }
  const base = resolve(root)
  const target = resolve(raw.startsWith('/') || /^[a-z]:/i.test(raw) ? raw : join(base, raw))
  let real = ''
  try { real = await realpath(target) } catch { return { ok: false, error: 'File not found: ' + target } }
  if (real !== base && !real.startsWith(base + (process.platform === 'win32' ? '\\' : '/'))) {
    return { ok: false, error: 'Screenshots must be placed under ' + base + ' (got ' + real + ')' }
  }
  const info = await stat(real).catch(() => null)
  if (info === null || !info.isFile()) return { ok: false, error: 'Not a file: ' + real }
  if (info.size > MAX_IMAGE_BYTES) return { ok: false, error: 'Image too large (' + Math.round(info.size / 1024) + 'KB, limit ' + Math.round(MAX_IMAGE_BYTES / 1024) + 'KB)' }
  const buffer = await readFile(real)
  return { ok: true, mime: MIME[ext], bytes: info.size, dataUrl: 'data:' + MIME[ext] + ';base64,' + buffer.toString('base64') }
}
