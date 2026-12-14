#!/usr/bin/env node
// Copy the HeyMogul <-> DSH parity package into docs/heymogul-parity/ and (re)generate its canonical document manifest.
//
//   node tools/parity-manifest.mjs [--source <package dir>]     copy the sources (never move, never modify them) and write MANIFEST.json
//   node tools/parity-manifest.mjs --check [--source <dir>]     read-only: every copy must hash to its manifest entry (exit 1 otherwise)
//
// A source that CHANGED since the last run is not an overwrite: it becomes the next version of its artifact and the previous version is marked superseded in
// the manifest history (rule 2 and 4 in src/host/artifact-meta.js). The manifest has no wall-clock time: times are the sources' modification times, and an
// unchanged artifact keeps its entry byte for byte. Nothing here touches the network, the store or ~/.dsh.

import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { COPY_ROOT, GENERATED, MANIFEST_FILE, REGISTRY, buildManifest, copyPathOf, designReferencesDocument, factOf, verifyManifest } from './lib/parity-manifest.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SOURCE = '/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213'
const args = process.argv.slice(2)
const flag = name => args.includes(name)
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const sourceRoot = resolve(option('--source') ?? process.env.PARITY_SOURCE ?? DEFAULT_SOURCE)
const manifestPath = join(ROOT, MANIFEST_FILE)
const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
const readCopy = path => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path)) : null)

if (flag('--check')) {
  if (previous === null) { console.error(`parity manifest: ${MANIFEST_FILE} does not exist`); process.exit(1) }
  const problems = verifyManifest(previous, readCopy)
  if (existsSync(sourceRoot)) {
    for (const entry of previous.entries) {
      if (entry.origin === 'generated') continue
      const file = join(sourceRoot, entry.source.rel)
      if (existsSync(file) && factOf(readFileSync(file), 0).sha256 !== entry.sha256) console.log(`note: ${entry.artifactId}: the source changed since it was frozen; run without --check to register the next version`)
    }
  }
  for (const problem of problems) console.error(`parity manifest: ${problem}`)
  console.log(`parity manifest: ${previous.entries.length} entries, ${problems.length} problem(s)`)
  process.exit(problems.length === 0 ? 0 : 1)
}

if (!existsSync(sourceRoot)) { console.error(`parity source ${sourceRoot} does not exist (pass --source <dir>)`); process.exit(1) }
const files = new Map()
let newest = 0
const put = (path, bytes, at) => {
  mkdirSync(dirname(join(ROOT, path)), { recursive: true })
  writeFileSync(join(ROOT, path), bytes)
  utimesSync(join(ROOT, path), new Date(at), new Date(at))
}
for (const item of REGISTRY) {
  if (item.origin === 'generated') continue
  const file = join(sourceRoot, item.rel)
  if (!existsSync(file)) { console.error(`parity source is missing ${item.rel}`); process.exit(1) }
  const bytes = readFileSync(file)
  const at = Math.floor(statSync(file).mtimeMs)
  newest = Math.max(newest, at)
  if (item.copy !== false) put(copyPathOf(item), bytes, at) // a COPY: the original is only read
  files.set(item.id, factOf(bytes, at))
}
const written = designReferencesDocument({ commsHub: files.get('art-design-comms') })
for (const item of REGISTRY) {
  if (item.origin !== 'generated') continue
  const text = item.id === 'art-design-refs' ? written : GENERATED[item.id]()
  const bytes = Buffer.from(text, 'utf8')
  put(copyPathOf(item), bytes, newest)
  files.set(item.id, factOf(bytes, newest))
}
const manifest = buildManifest({ files, previous, sourceRoot })
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
const problems = verifyManifest(manifest, readCopy)
for (const problem of problems) console.error(`parity manifest: ${problem}`)
const changed = manifest.entries.filter(entry => entry.versions.length > 1)
console.log(`parity manifest: ${manifest.entries.length} entries written to ${MANIFEST_FILE} (${COPY_ROOT}); ${changed.length} with more than one version`)
process.exit(problems.length === 0 ? 0 : 1)
