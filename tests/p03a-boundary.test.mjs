// P03A / P06: the UI → host API / control-plane → persistence BOUNDARY (spec §18.3; P03A tests 15–17; P06 tests 43–45; checklist §3A and the app-modularity checklist §2A).
//
//   1. ARCHITECTURE / IMPORT CHECK   screens, core apps and plugin UI never import or invoke a database client, SQL, ORM, DB credential or storage-bucket API, never reach into
//                                    src/host, and reach canonical data only through named host routes (/studio-api) or typed host services. With a POSITIVE CONTROL.
//   2. NEGATIVE DIRECT-ROUTE TESTS   a REAL HTTP host (isolated DSH_HOME, real store, real sessions) proves authentication context, authorization, validation, project scope,
//                                    lifecycle, idempotency and audit / evidence are enforced AT THE BOUNDARY, for callers that never touch a UI control.
//   3. SYNTHETIC PERSISTENCE ADAPTER the same read projections and the same write functions run over an in-memory adapter and a row-table adapter (a physically different layout)
//                                    and over the real store; the results and canonical IDs are identical. No second canonical store exists.
//   4. HOST-REGISTRY SERVICE BOUNDARY Apps → Installed reads the host registry only through read facades (remote.pluginInventory / remote.pluginManager / host panels); no lifecycle
//                                    call is reachable from the page; the host (not the page) decides, and a denial changes nothing.
// Everything is local: temp directories, 127.0.0.1 only, no ~/.dsh, no provider, no network, no Drive.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { after, before, test } from 'node:test'

import { syncLibrary, seedDemoLinks } from '../src/host/artifact-library.js'
import { confirmWordFor } from '../src/host/access.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { createSyntheticHost } from './helpers/p03a-host.mjs'
import { moveOutcomeText, projectBoard } from '../web/src/studio/hm/board-projection.js'
import { docSeedChain, docLibraryOf } from '../web/src/studio/hm/doc-model.js'
import { projectArtifactRows, cardLinks, decisionLinks, runEvidence } from '../web/src/studio/hm/doc-links.js'
import { createAppRegistry } from '../web/src/studio/hm/app-registry.js'
import { INSTALLED_SOURCES, createHostBridge, wireInstalledBridge } from '../web/src/studio/hm/host-bridge.js'
import { installedInvoke, installedProject } from '../web/src/studio/hm/installed-apps.js'
import { createInstalledStore } from '../web/src/studio/hm/installed-store.js'
import { projectWorkSummary, projectsModel } from '../web/src/studio/hm/projects-model.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const ROOT = new URL('../', import.meta.url)
const ROOT_DIR = resolve(new URL('.', ROOT).pathname)
const readText = path => readFileSync(new URL(path, ROOT), 'utf8')
const manifest = JSON.parse(readText('docs/heymogul-parity/MANIFEST.json'))
const readCopy = path => { try { return readFileSync(new URL(path, ROOT)) } catch { return null } }
const specVersion = manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version
const specSha = manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').sha256

/* ═══ 1. ARCHITECTURE / IMPORT CHECK ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
   SCOPE (decided and documented): every .js/.jsx/.ts/.tsx under web/src (screens, hm destinations, built-in/core apps, the plugin UI shell, components) PLUS client.src.js (the
   hand-written plugin UI source). web/src/legacy.js is GENERATED from client.src.js (web/scripts/make-legacy.mjs) but is part of the shipped bundle's input, so it IS scanned
   (a banned pattern planted in client.src.js would reach it). NOT scanned: client.js / dist/client.js (minified build OUTPUT: scanning vendor code proves nothing about our source),
   node_modules, tools/, tests/, web/scripts/ (build tooling that never ships to the page). */

const BANNED_PACKAGES = [
  /^(?:node:)?sqlite$/, /^sqlite3$/, /^better-sqlite3$/, /^sql\.js$/, /^@libsql\//, /^libsql$/, /^@sqlite\.org\//,
  /^pg(?:-.*)?$/, /^postgres$/, /^@neondatabase\//, /^mysql2?(?:\/.*)?$/, /^mariadb$/, /^mssql$/, /^tedious$/, /^oracledb$/,
  /^prisma$/, /^@prisma\//, /^sequelize(?:-.*)?$/, /^typeorm$/, /^knex$/, /^objection$/, /^bookshelf$/, /^@mikro-orm\//, /^mikro-orm$/, /^drizzle-orm(?:\/.*)?$/, /^kysely$/, /^slonik$/,
  /^mongodb$/, /^mongoose$/, /^redis$/, /^ioredis$/, /^@redis\//, /^@supabase\//, /^firebase(?:-admin)?(?:\/.*)?$/, /^@firebase\//,
  /^aws-sdk$/, /^@aws-sdk\/(?:client-(?:s3|dynamodb|rds|rds-data)|lib-dynamodb|lib-storage|s3-request-presigner)$/, /^@google-cloud\/(?:storage|firestore|bigquery|spanner|datastore)$/, /^@azure\/(?:storage-.*|cosmos)$/, /^minio$/, /^@vercel\/(?:kv|postgres|blob)$/,
  /^lowdb$/, /^nedb$/, /^level(?:db)?$/, /^pouchdb(?:-.*)?$/, /^dexie$/, /^idb$/, /^localforage$/,
]
const HOST_ONLY_NODE = /^(?:node:)?(?:fs|fs\/promises|child_process|net|tls|dgram|cluster|worker_threads)$/
const SPEC_PATTERNS = [
  /\b(?:import|export)\s+(?:[^'"`;()]*?\s+from\s*)?(['"])([^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g,
  /\brequire\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g,
]
const CALL_RULES = [
  ['sql-select', /\bSELECT\s+(?:\*|[\w.,\s"`*()]+?)\s+FROM\s+[\w"`.]+/],
  ['sql-insert', /\bINSERT\s+(?:OR\s+\w+\s+)?INTO\s+[\w"`.]+/],
  ['sql-update', /\bUPDATE\s+[\w"`.]+\s+SET\s+[\w"`.]+\s*=/],
  ['sql-delete', /\bDELETE\s+FROM\s+[\w"`.]+/],
  ['sql-ddl', /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|VIEW|TRIGGER)\b/],
  ['sql-pragma', /\bPRAGMA\s+\w+/],
  ['sql-lowercase-structured', /\b(?:select\s+[\w*,\s.]+?\s+from\s+\w+\s+(?:where|join|limit|order\s+by|group\s+by)\b|insert\s+into\s+\w+\s*(?:\(|values)|delete\s+from\s+\w+\s+where\b|update\s+\w+\s+set\s+\w+\s*=)/i],
  ['sql-prepare', /\.\s*(?:prepare|exec|query|raw)\s*\(\s*[`'"]\s*(?:select|insert|update|delete|create|drop|alter|pragma)\b/i],
  ['db-client-construct', /\bnew\s+(?:DatabaseSync|Database|PrismaClient|Sequelize|MongoClient|S3Client|S3|DynamoDBClient|DynamoDB|Knex|DataSource|Pool)\s*\(/],
  ['db-open', /\b(?:sqlite3?|sqlite|db|database)\s*\.\s*open\s*\(|\b(?:createPool|createConnection)\s*\(/],
  ['bucket-api', /\b(?:PutObjectCommand|GetObjectCommand|DeleteObjectCommand|ListObjectsV2Command|getSignedUrl|createPresignedPost)\b|\bstorage\s*\.\s*bucket\s*\(|\.s3[.-][\w.-]*amazonaws\.com|storage\.googleapis\.com|\.blob\.core\.windows\.net/],
  ['db-credential', /\b(?:process\.env|import\.meta\.env)\.[A-Z_]*(?:DATABASE|DB_|PGHOST|PGUSER|PGPASSWORD|MYSQL|MONGO|REDIS|AWS_|S3_|SUPABASE|PRISMA)[A-Z_]*|\bDATABASE_URL\b/],
  ['db-connection-string', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|libsql|mssql|sqlite):\/\/[^\s'"`]+/],
  ['db-file-path', /['"`][^'"`\n]*\.(?:sqlite3?|db-wal|db-shm|db)['"`]/],
  ['persistence-internals', /\b(?:StudioStore|SecretStore)\b/],
]
const lineOf = (text, index) => text.slice(0, index).split('\n').length

/** Scan one source text. `root` (absolute) lets a relative import be resolved so an import that ESCAPES web/src (into src/host, tools, index.js ...) is a finding. */
export function scanSource(text, { file = '(fixture)', root = null } = {}) {
  const findings = []
  for (const pattern of SPEC_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags))) {
      const spec = match[2]
      const line = lineOf(text, match.index)
      const bare = spec.replace(/^node:/, '')
      if (BANNED_PACKAGES.some(rx => rx.test(spec) || rx.test(bare))) findings.push({ file, line, rule: 'banned-package', detail: spec })
      else if (HOST_ONLY_NODE.test(spec)) findings.push({ file, line, rule: 'host-only-node-module', detail: spec })
      else if (/(^|\/)src\/host(\/|$)/.test(spec)) findings.push({ file, line, rule: 'host-internals-import', detail: spec })
      else if (root !== null && spec.startsWith('.')) {
        const resolved = resolve(dirname(join(root, file)), spec)
        if (relative(join(root, 'web/src'), resolved).startsWith('..')) findings.push({ file, line, rule: 'import-escapes-ui-root', detail: spec })
      }
    }
  }
  for (const [rule, rx] of CALL_RULES) {
    for (const match of text.matchAll(new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : `${rx.flags}g`))) findings.push({ file, line: lineOf(text, match.index), rule, detail: match[0].slice(0, 80) })
  }
  return findings
}

const walk = directory => readdirSync(directory).flatMap(name => { const path = join(directory, name); return statSync(path).isDirectory() ? walk(path) : [path] })
const uiFiles = () => [...walk(join(ROOT_DIR, 'web/src')).filter(path => /\.(?:js|jsx|ts|tsx)$/.test(path)).map(path => relative(ROOT_DIR, path)), 'client.src.js'].sort()

/** The ONLY accepted exceptions: exact (file, rule, text). Each is DISPLAY or FORM-PLACEHOLDER text, never a call; each must still match (a stale exception fails the test). */
const EXCEPTIONS = [
  { file: 'web/src/studio/drawer.js', rule: 'db-file-path', detail: "'server/data.sqlite'", why: 'placeholder text of the Test-case editor field "SQLite database file path": the page only sends the case definition to the HOST (/task/cases), whose db-runner executes it' },
  { file: 'web/src/studio/hm/workbench-views.js', rule: 'sql-select', detail: 'SELECT title, updated FROM knowledge', why: 'a read-only, labelled SAMPLE shown in the Workbench Data panel ("Sample rows only; no database is connected in this build"); it is never executed' },
  { file: 'web/src/studio/hm/workbench-views.js', rule: 'sql-lowercase-structured', detail: 'SELECT title, updated FROM knowledge LIMIT', why: 'the same sample string matched by the case-insensitive rule' },
]
const isException = finding => EXCEPTIONS.some(entry => entry.file === finding.file && entry.rule === finding.rule && finding.detail.startsWith(entry.detail))

test('1a. ARCHITECTURE: no screen, core app or plugin UI imports or invokes a database client / SQL / ORM / DB credential / storage bucket, and none reaches into src/host', () => {
  const files = uiFiles()
  assert.ok(files.length >= 170, `the scan really covers the UI (got ${files.length})`)
  assert.ok(files.includes('client.src.js') && files.includes('web/src/legacy.js') && files.includes('web/src/main.jsx') && files.some(file => file.startsWith('web/src/studio/hm/installed-')), 'client.src.js, the generated legacy.js, main.jsx and the Installed modules are in scope')
  const all = files.flatMap(file => scanSource(readText(file), { file, root: ROOT_DIR }))
  const violations = all.filter(finding => !isException(finding))
  const accepted = all.filter(isException)
  console.log(`# architecture scan: ${files.length} files, ${BANNED_PACKAGES.length} banned-package rules + ${CALL_RULES.length} call/pattern rules, ${violations.length} violations, ${accepted.length} exact exception matches`)
  assert.deepEqual(violations, [], `violations:\n${violations.map(finding => `${finding.file}:${finding.line} ${finding.rule} ${finding.detail}`).join('\n')}`)
  for (const entry of EXCEPTIONS) assert.ok(accepted.some(finding => finding.file === entry.file && finding.rule === entry.rule), `a stale exception must be removed: ${entry.file} ${entry.rule}`)
})

test('1b. POSITIVE CONTROL: the scanner catches every banned category in planted fixtures, catches a plant in a REAL UI file, and passes a clean fixture', () => {
  const planted = {
    "import Database from 'better-sqlite3'": 'banned-package',
    "import { DatabaseSync } from 'node:sqlite'": 'banned-package',
    "const pg = require('pg')": 'banned-package',
    "const m = await import('mysql2/promise')": 'banned-package',
    "import { PrismaClient } from '@prisma/client'": 'banned-package',
    "import { S3Client } from '@aws-sdk/client-s3'": 'banned-package',
    "import knex from 'knex'": 'banned-package',
    "import { drizzle } from 'drizzle-orm/node-postgres'": 'banned-package',
    "import fs from 'node:fs'": 'host-only-node-module',
    "import { store } from '../../../src/host/store.js'": 'host-internals-import',
    "const db = new Database('x')": 'db-client-construct',
    "const s = new S3Client({})": 'db-client-construct',
    "sqlite.open('a.db')": 'db-open',
    "const q = 'SELECT id, title FROM tasks WHERE id = 1'": 'sql-select',
    "const q = `INSERT INTO tasks (id) VALUES (1)`": 'sql-insert',
    "const q = 'UPDATE tasks SET status = 1'": 'sql-update',
    "const q = 'DELETE FROM tasks'": 'sql-delete',
    "const q = 'DROP TABLE tasks'": 'sql-ddl',
    "db.prepare('select * from tasks')": 'sql-prepare',
    "const url = process.env.DATABASE_URL": 'db-credential',
    "const url = 'postgres://user:pw@host/db'": 'db-connection-string',
    "await client.send(new PutObjectCommand({}))": 'bucket-api',
    "fetch('https://b.s3.amazonaws.com/x')": 'bucket-api',
    "const store = new StudioStore('f')": 'persistence-internals',
    "const f = 'tasks.sqlite'": 'db-file-path',
  }
  for (const [source, rule] of Object.entries(planted)) assert.ok(scanSource(source).some(finding => finding.rule === rule), `must catch ${rule}: ${source}`)
  assert.equal(Object.keys(planted).length >= 25, true)
  // the clean control: ordinary UI code that talks to the host API and renders prose that merely contains the words select / update / from
  const clean = `import React from 'react'\nimport { cx } from '@/utils/cx'\nexport const label = 'Select a project from the list, then update the title'\nexport const load = async () => (await fetch('/studio-api/state')).json()\n`
  assert.deepEqual(scanSource(clean), [], 'the clean fixture raises nothing (no false positive on prose or on the host API)')
  // discriminative power on REAL content: a real UI file passes, the same file with ONE planted line fails exactly once for that rule
  const realFile = 'web/src/studio/hm/installed-store.js'
  const real = readText(realFile)
  assert.deepEqual(scanSource(real, { file: realFile, root: ROOT_DIR }), [])
  const mutated = scanSource(`${real}\nimport Database from 'better-sqlite3'\n`, { file: realFile, root: ROOT_DIR })
  assert.deepEqual(mutated.map(finding => finding.rule), ['banned-package'])
  const escaped = scanSource(`${real}\nimport { x } from '../../../../src/host/store.js'\n`, { file: realFile, root: ROOT_DIR })
  assert.deepEqual(escaped.map(finding => finding.rule), ['host-internals-import'])
  const relative = scanSource(`${real}\nimport x from '../../../../index.js'\n`, { file: realFile, root: ROOT_DIR })
  assert.deepEqual(relative.map(finding => finding.rule), ['import-escapes-ui-root'], 'a relative import that leaves web/src is a finding even when it does not name src/host')
  // the exception list is exact: the same sample text in ANOTHER file is still a violation
  const elsewhere = scanSource("const q = 'SELECT title, updated FROM knowledge LIMIT 5;'", { file: 'web/src/studio/pages/other.js' })
  assert.ok(elsewhere.some(finding => !isException(finding)), 'an exception is per file, never a global allowance')
})

test('1c. ARCHITECTURE: the UI reaches the host through ONE API base (/studio-api) and named routes that the host really handles; no other network or storage client exists in the UI', () => {
  const files = uiFiles()
  const fetchTargets = new Map()
  for (const file of files) {
    const text = readText(file)
    for (const match of text.matchAll(/\bfetch\(\s*([^,)\n]+)/g)) { const target = match[1].trim(); fetchTargets.set(target, [...(fetchTargets.get(target) ?? []), file]) }
    assert.doesNotMatch(text, /XMLHttpRequest|\bnew\s+WebSocket\(|\bnew\s+EventSource\(|sendBeacon\(|\bindexedDB\b|\bopenDatabase\(|\bcaches\.open\(/, `${file} opens another transport or a browser database`)
  }
  assert.deepEqual([...fetchTargets.keys()].sort(), ["'/studio-api/auth/login'", 'API + path'], 'exactly two fetch call shapes: the login door and the one api() wrapper over API = "/studio-api"')
  assert.match(readText('client.src.js'), /const API = '\/studio-api'/)
  // every host route the UI names is a route the host really handles (a stable, named contract; not a table or column)
  const host = [...walk(join(ROOT_DIR, 'src/host')).filter(path => path.endsWith('.js')).map(path => readFileSync(path, 'utf8')), readText('index.js')].join('\n')
  const named = new Set()
  for (const file of files) for (const match of readText(file).matchAll(/\b(?:api|post|apiPost|call)\(\s*['"`](\/[a-z][\w/-]*)['"`]/g)) named.add(match[1])
  assert.ok(named.size >= 90, `the UI names ${named.size} distinct host routes`)
  const unhandled = [...named].filter(path => !host.includes(`'${path}'`) && !host.includes(`"${path}"`))
  assert.deepEqual(unhandled, [], 'every route the UI calls is handled by the host')
  console.log(`# UI network surface: ${fetchTargets.size} fetch shapes, ${named.size} named host routes, all handled by src/host`)
})

test('1d. BROWSER-LOCAL STATE: only an exact list of presentation / preference / credential keys is ever written; a new key (a possible second store) fails this test until it is reviewed', () => {
  const ALLOWED = {
    'dsh-studio:theme': 'preference (theme)', 'dsh-studio:user': 'preference (display name sent as x-studio-user, never trusted for super-admin)', 'dsh-studio:session': 'auth credential (the host session token, not canonical data)',
    'dsh-studio:auth-user': 'auth credential (who the session says it is)', 'dsh-studio:recent-actions': 'preference (command-palette recents)', 'dsh-studio:reqsrc': 'preference (filter)',
    'studio.boardView': 'preference (board view)', 'studio.boardFit': 'preference (board fit)', 'hm.chat.starred': 'preference (starred conversations)', 'hm.projects.pinned': 'preference (pinned projects, ids only)',
    'hm.rail.pins': 'preference (pinned apps, ids only; grants no access)', 'hm.session.id': 'preference (the one dedicated session id)', 'hm.nav': 'preference (last navigation)', 'dsh.conversation': 'host-owned key READ for the conversation view',
    'dsh-studio.hm.command-fixture.v1': 'SYNTHETIC FIXTURE Inbox decisions (labelled sample items, not DSH records; panel-inbox.js says so on the page)',
  }
  const keys = new Set()
  for (const file of uiFiles()) {
    const text = readText(file)
    if (!/localStorage|sessionStorage|Storage\b|storage\./.test(text)) continue
    for (const match of text.matchAll(/['"`]((?:hm|dsh-studio|dsh|studio)[.:][\w.:-]+)['"`]/g)) keys.add(match[1])
  }
  assert.deepEqual([...keys].sort(), Object.keys(ALLOWED).sort())
  assert.match(readText('web/src/studio/hm/panel-inbox.js'), /SYNTHETIC FIXTURE/, 'the one fixture key belongs to a page that says it is a fixture')
  assert.doesNotMatch(readText('web/src/studio/hm/app-registry.js'), /fetch\(|\/studio-api|StudioStore/, 'the app registry holds pin preferences only')
})

/* ═══ 2. NEGATIVE DIRECT-ROUTE / API TESTS over a REAL HTTP host ══════════════════════════════════════════════════════════════════════════════════
   The host is booted from index.js with an isolated DSH_HOME. Its real store is pre-seeded THROUGH the real StudioStore API (member permissions on, unified login required,
   three real persisted sessions: an admin, a member, a viewer). The host's own trust fence (connection.requestRejection) is a stand-in with the documented 401 / 403 contract.
   None of these requests uses a UI control: they are raw HTTP calls. */

const home = mkdtempSync(join(tmpdir(), 'dsh-p03a-boundary-'))
process.env.DSH_HOME = home
let server
let base
const disposers = []
const TOKENS = { ada: 'tok-ada-admin-0001', mia: 'tok-mia-member-0001', vic: 'tok-vic-viewer-0001', old: 'tok-old-expired-0001' }

const fence = { requestRejection: req => (req.headers['x-fake-host'] === 'evil' ? 403 : req.headers.cookie === 'dsh-auth=ok' ? undefined : 401) }
/** A raw call: `who` = ada | mia | vic | old | null (no session). `cookie:false` = no browser session; `headers` for anything else. */
async function call(path, body, { who = null, user = '', cookie = true, headers = {} } = {}) {
  const h = { ...(cookie ? { cookie: 'dsh-auth=ok' } : {}), ...(who !== null ? { 'x-studio-session': TOKENS[who] ?? who } : {}), ...(user !== '' ? { 'x-studio-user': user } : {}), ...headers }
  const init = body === undefined ? { method: 'GET', headers: h } : { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(20000) })
  let payload = {}
  try { payload = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body: payload, headers: response.headers }
}
const stateOf = async who => (await call('/state', undefined, { who })).body.state
/** What the board holds, WITHOUT the audit trail and counters: refused calls must leave this byte-identical. */
const domainView = state => JSON.stringify({ projects: state.config.projects, tasks: state.tasks, requirements: state.requirements, releases: state.releases })
const auditIds = state => new Set(state.audit.map(row => row.id))
const newAudit = (before, after) => after.audit.filter(row => !auditIds(before).has(row.id))
const messageOf = response => String(response.body?.message ?? response.body?.error ?? '')
let demoState = null // the real /state DTO after the demo is seeded (used by the adapter test)

before(async () => {
  // seed the REAL store through its own API before the host boots (the same files index.js opens)
  const seed = new StudioStore(join(home, 'dsh-studio.json'), { dbFile: join(home, 'dsh-studio.db'), secrets: new SecretStore(join(home, 'dsh-studio.secrets.json')) })
  await seed.ready
  await seed.mutate(state => {
    state.config.access = { enabled: true, agents: 'inherit', members: [{ id: 'ada', name: 'Ada Admin', role: 'admin' }, { id: 'mia', name: 'Mia Member', role: 'member' }, { id: 'vic', name: 'Vic Viewer', role: 'viewer' }] }
    state.config.ldap = { ...state.config.ldap, enabled: true, requireLogin: true }
  })
  const now = Date.now()
  for (const [token, userId, name, role, expiresAt] of [[TOKENS.ada, 'ada', 'Ada Admin', 'admin', now + 3_600_000], [TOKENS.mia, 'mia', 'Mia Member', 'member', now + 3_600_000], [TOKENS.vic, 'vic', 'Vic Viewer', 'viewer', now + 3_600_000], [TOKENS.old, 'ada', 'Ada Admin', 'admin', now - 1000]]) {
    seed.saveSession({ token, userId, name, role, source: 'ldap', at: now - 5000, expiresAt, ip: '' })
  }
  await seed.chain
  seed.db.close()

  const handlers = []
  const ctx = {
    tools: { register: () => () => {} }, systemPrompt: { section: () => () => {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(deps, cb) {
      if (deps.includes('webServer')) cb({ webServer: { register(route) { handlers.push(route); return () => {} } } })
      else if (deps.includes('agents')) { try { cb({ on: () => () => {}, sessionController: {}, workspaceRegistry: { list: () => [] }, permissionPresets: {}, agentDefaultModel: { currentSelection: () => undefined }, sessionProjections: {} }) } catch { /* no dispatcher is fine */ } }
      return () => {}
    },
    get(name) { return name === 'connection' ? fence : undefined }, provide() {}, log() {},
  }
  const mod = await import('../index.js')
  mod.apply(ctx)
  assert.ok(handlers.length > 0, 'the host registered its /studio-api handler')
  server = createServer((req, res) => { Promise.resolve(handlers[0].handler(req, res)).catch(error => { res.statusCode = 500; res.end(String(error)) }) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/studio-api`
  // the host's own boot work (the built-in expert / skill seed) writes for a moment after the first request: wait until the revision is quiet before any test takes a baseline
  let last = -1
  for (let quiet = 0; quiet < 3;) {
    await new Promise(resolve => setTimeout(resolve, 150))
    const revision = (await call('/state', undefined, { who: 'ada' })).body.state.revision
    quiet = revision === last ? quiet + 1 : 0
    last = revision
  }
})
after(async () => {
  if (server !== undefined) await new Promise(resolve => server.close(resolve))
  for (const dispose of disposers.reverse()) { try { dispose() } catch { /* best effort */ } }
  try { rmSync(home, { recursive: true, force: true }) } catch { /* best effort */ }
})

const withConfirm = ([path, body]) => [path, confirmWordFor(path) === null ? body : { ...body, confirm: confirmWordFor(path) }]
const ADMIN_WRITES_RAW = [
  ['/artifact-library/sync', {}], ['/artifact-library/ref', { artifactId: 'art-parity-spec', version: specVersion, ref: { kind: 'project', target: 'proj-runtime' } }],
  ['/artifact-library/invalidate', { artifactId: 'art-parity-spec', version: specVersion, reason: 'sneaky' }], ['/demo/heymogul/seed', {}], ['/demo/heymogul/artifact-links', {}],
  ['/projects/save', { name: 'Sneaky Project' }], ['/access/save', { member: { name: 'Mia Member', role: 'admin' } }], ['/task/delete', { id: 'task-14' }], ['/config', { board: {} }],
]
const ADMIN_WRITES = ADMIN_WRITES_RAW.map(withConfirm)

test('2a. AUTHENTICATION CONTEXT: no session / forged identity / expired session / failed host trust fence are refused at the boundary, leave no domain change, and the fence leaves no trace at all', async () => {
  const before = await stateOf('ada')
  assert.equal(before.config.access.enabled, true, 'member permissions are on in the real store')
  // reads without a session are the locked stub: no cards, no config, no documents
  const stub = (await call('/state')).body
  assert.equal(stub.locked, true)
  assert.deepEqual([stub.state.tasks, stub.state.requirements, stub.state.releases], [[], [], []])
  // the host's trust fence: 401 without a browser session, 403 for a failed Host/Origin check — before any audit or write
  for (const [path, body] of ADMIN_WRITES) {
    const noBrowserSession = await call(path, body, { who: 'ada', cookie: false })
    assert.deepEqual([noBrowserSession.status, noBrowserSession.body.code], [401, 'login_required'], path)
    const badHost = await call(path, body, { who: 'ada', headers: { 'x-fake-host': 'evil' } })
    assert.deepEqual([badHost.status, badHost.body.code], [403, 'bad_origin'], path)
  }
  assert.equal((await call('/state', undefined, { headers: { 'x-fake-host': 'evil' } })).status, 403, 'a read is fenced too')
  const afterFence = await stateOf('ada')
  assert.equal(afterFence.revision, before.revision, 'the fence touched nothing: not even the revision counter')
  assert.deepEqual(newAudit(before, afterFence), [], 'and left no audit row (strangers cannot write to the audit trail)')
  // unified login is required: no session -> 401, even when the caller CLAIMS to be the admin
  const nobody = await call('/task/move', { id: 'task-14', column: 'ready' })
  assert.equal(nobody.status, 403, 'no session and no claim: "User" is not on the member list')
  const claimsAdmin = await call('/task/move', { id: 'task-14', column: 'ready' }, { user: 'Ada Admin' })
  assert.deepEqual([claimsAdmin.status, claimsAdmin.body.code], [401, 'login_required'], 'a CLAIMED admin name passes the member-list check but the login gate still refuses: a claim is not an identity')
  // an unknown token and an EXPIRED session are not sessions: refused (never executed)
  for (const who of ['tok-does-not-exist', 'old']) {
    const refused = await call('/artifact-library/sync', {}, { who })
    assert.ok([401, 403].includes(refused.status), `${who} -> ${refused.status}`)
    assert.notEqual(refused.body.ok, true)
  }
  // a real viewer session cannot become the admin by sending the admin's name in the self-reported header
  const forged = await call('/artifact-library/sync', {}, { who: 'vic', user: 'Ada Admin' })
  assert.equal(forged.status, 403)
  assert.match(messageOf(forged), /"Vic Viewer" is Read-only/, 'the session identity wins over the header')
  const after = await stateOf('ada')
  assert.equal(domainView(after), domainView(before), 'nothing in the board changed')
  assert.equal(after.requirements.some(item => item.id === 'req-heymogul-parity-docs'), false, 'no document library was created')
  // the refused attempts that DID pass the fence are on the audit trail as refusals (status + ok:false), never as successes
  const rows = newAudit(before, after)
  assert.ok(rows.length >= 4 && rows.every(row => row.ok === false && row.status >= 400), JSON.stringify(rows.map(row => [row.by, row.route, row.status, row.ok])))
  // BOUNDARY FIX: a request with no session that merely CLAIMS to be the admin is audited as an unauthenticated claim, never as "Ada Admin"
  assert.ok(rows.some(row => row.route === '/task/move' && row.status === 401 && /^unauthenticated \(claims "Ada Admin"\)$/.test(row.by)), JSON.stringify(rows.map(row => row.by)))
  assert.equal(rows.some(row => row.by === 'Ada Admin'), false, 'no refused call is attributed to the admin identity')
})

test('2b. AUTHORIZATION: a member and a viewer are refused on every admin write, a viewer on member writes; privilege escalation fails; nothing is created; every refusal is on the audit trail', async () => {
  const before = await stateOf('ada')
  // a destructive route without its confirmation word is refused (400) BEFORE anything else, for everyone: the admin cannot delete by an empty-body call either
  for (const [path, body] of ADMIN_WRITES_RAW.filter(([path]) => confirmWordFor(path) !== null)) {
    const unconfirmed = await call(path, body, { who: 'ada' })
    assert.deepEqual([unconfirmed.status, unconfirmed.body.code], [400, 'confirm_required'], path)
  }
  assert.ok(ADMIN_WRITES.some(([path]) => path === '/access/save') && ADMIN_WRITES.some(([path]) => path === '/task/delete'))
  let refused = 0
  for (const who of ['mia', 'vic']) {
    for (const [path, body] of ADMIN_WRITES) {
      const response = await call(path, body, { who })
      assert.equal(response.status, 403, `${who} ${path}`)
      assert.match(messageOf(response), /requires Admin permission/)
      refused += 1
    }
  }
  // member-level writes: a viewer is refused, a member passes the PERMISSION gate (whatever the route then says about the payload)
  for (const [path, body] of [['/task/move', { id: 'nope', column: 'ready' }], ['/task/comment', { id: 'nope', body: 'x' }], ['/task/create', { title: 'x' }]]) {
    const viewer = await call(path, body, { who: 'vic' })
    assert.equal(viewer.status, 403, `viewer ${path}`)
    assert.match(messageOf(viewer), /requires Member permission/)
    refused += 1
    assert.notEqual((await call(path, body, { who: 'mia' })).status, 403, `member passes the permission gate on ${path}`)
  }
  const after = await stateOf('ada')
  assert.equal(domainView(after), domainView(before), 'no card, project, document or release was created or changed by any refused call')
  assert.equal(after.tasks.length, 0)
  assert.equal(after.config.projects.length, 0, 'the sneaky project was not saved')
  assert.equal(after.config.access.members.find(member => member.name === 'Mia Member').role, 'member', 'the member did not promote herself')
  const rows = newAudit(before, after).filter(row => row.status === 403)
  assert.equal(rows.length >= refused, true, `each of the ${refused} refusals is on the audit trail (${rows.length})`)
  assert.ok(rows.every(row => row.ok === false && ['Mia Member', 'Vic Viewer'].includes(row.by)), 'attributed to the AUTHENTICATED session identity, not a claimed one')
  assert.ok(rows.some(row => row.route === '/demo/heymogul/seed') && rows.some(row => row.route === '/artifact-library/sync'))
})

test('2c. PERMITTED admin writes: succeed, are IDEMPOTENT (a repeat adds nothing), and leave audit evidence attributed to the authenticated admin', async () => {
  const before = await stateOf('ada')
  const seeded = await call('/demo/heymogul/seed', {}, { who: 'ada' })
  assert.deepEqual([seeded.status, seeded.body.seeded, seeded.body.created], [200, true, 23], JSON.stringify(seeded.body).slice(0, 300))
  const cardsAfterFirst = (await stateOf('ada')).tasks.length
  const again = await call('/demo/heymogul/seed', {}, { who: 'ada' })
  assert.deepEqual([again.status, again.body.seeded], [200, false], 'the repeat is a no-op, not a second fixture')
  assert.match(String(again.body.reason), /already present/)
  assert.equal((await stateOf('ada')).tasks.length, cardsAfterFirst)

  const sync = await call('/artifact-library/sync', {}, { who: 'ada' })
  assert.equal(sync.status, 200)
  assert.equal(sync.body.report.created.length, 17)
  const syncAgain = await call('/artifact-library/sync', {}, { who: 'ada' })
  assert.deepEqual([syncAgain.body.report.created.length, syncAgain.body.report.unchanged.length], [0, 17], 'no duplicate registration')
  const links = await call('/demo/heymogul/artifact-links', {}, { who: 'ada' })
  assert.equal(links.status, 200)
  assert.ok(links.body.added > 0 && links.body.refused.length === 0)
  const linksAgain = await call('/demo/heymogul/artifact-links', {}, { who: 'ada' })
  assert.deepEqual([linksAgain.body.added, linksAgain.body.existed], [0, links.body.added], 'no duplicate link')

  const after = await stateOf('ada')
  demoState = after
  const library = after.requirements.find(item => item.id === 'req-heymogul-parity-docs')
  assert.equal(library.docs.filter(doc => doc.artifact !== undefined).length, 17, 'exactly 17 canonical versions, still, after the repeats')
  const rows = newAudit(before, after)
  assert.ok(rows.filter(row => row.ok === true && row.by === 'Ada Admin').length >= 8, 'every permitted write is audited with the authenticated admin and ok:true')
  assert.ok(rows.every(row => row.by === 'Ada Admin' && row.ok === true), 'no refusal and no other identity in this phase')
  assert.equal(after.revision > before.revision, true)
})

test('2d. LIFECYCLE (independent of any UI control): Done is not reachable by a direct move or update, a cancelled / blocked card does not move, the Human Gate refuses a non-eligible approval, an immutable document version cannot be rewritten', async () => {
  const fixture = demoState
  const card = id => JSON.stringify(fixture.tasks.find(task => task.id === id))
  const before = await stateOf('ada')
  for (const who of ['ada', 'mia']) {
    const done = await call('/task/move', { id: 'task-14', column: 'done' }, { who })
    assert.deepEqual([done.status, done.body.refused, done.body.error], [409, true, 'release_gate'], who)
    assert.match(messageOf(done), /not a drag target/)
    const cancelled = await call('/task/move', { id: 'task-11', column: 'ready' }, { who })
    assert.deepEqual([cancelled.status, cancelled.body.error], [409, 'cancelled'])
    const blocked = await call('/task/move', { id: 'task-15', column: 'ready' }, { who })
    assert.deepEqual([blocked.status, blocked.body.error], [409, 'blocked_card'])
    const dependency = await call('/task/move', { id: 'task-16', column: 'in_progress' }, { who })
    assert.deepEqual([dependency.status, dependency.body.error], [409, 'dependency_blocked'])
  }
  // the raw update route cannot force a card to Done either, override or not
  const forced = await call('/task/update', { id: 'task-14', status: 'done', override: 'trust me' }, { who: 'ada' })
  assert.equal(forced.status, 400)
  assert.match(messageOf(forced), /Human Gate/)
  // a human approval of a card that is not in Pending Acceptance with passing CI/E2E is refused by the control plane, whoever sends it
  const approve = await call('/v8/events', { event: 'human.release_approved', payload: { card_id: 'task-14' } }, { who: 'mia' })
  assert.notEqual(approve.status, 200, JSON.stringify(approve.body).slice(0, 300))
  assert.equal(JSON.stringify((await stateOf('ada')).tasks.find(task => task.id === 'task-14').status), JSON.stringify(fixture.tasks.find(task => task.id === 'task-14').status))
  // an agent-only event cannot be reported by a human, and the signed CI door refuses an unsigned caller
  const asHuman = await call('/v8/events', { event: 'ci.e2e_result', payload: { card_id: 'task-14' } }, { who: 'ada' })
  assert.notEqual(asHuman.status, 200)
  const unsigned = await call('/v8/events/ci', { event: 'ci.e2e_result', payload: { card_id: 'task-14' } })
  assert.deepEqual([unsigned.status, unsigned.body.error], [401, 'bad_signature'])
  // an ordinary document route cannot rewrite a registered version (even for an admin)
  const rewrite = await call('/requirement/doc', { id: 'req-heymogul-parity-docs', action: 'update', docId: `art-parity-spec-${specVersion}`, doc: { content: 'rewritten' } }, { who: 'ada' })
  assert.notEqual(rewrite.status, 200)
  assert.match(JSON.stringify(rewrite.body), /immutable/)
  const after = await stateOf('ada')
  for (const id of ['task-14', 'task-11', 'task-15', 'task-16']) assert.equal(JSON.stringify(after.tasks.find(task => task.id === id)), JSON.stringify(before.tasks.find(task => task.id === id)), `${id} is unchanged`)
  assert.equal(JSON.stringify(after.requirements), JSON.stringify(before.requirements), 'no document changed')
  assert.equal(card('task-14') !== undefined, true)
  // a refusal is recorded as a refusal: status >= 400 and ok:false, by the authenticated identity
  const rows = newAudit(before, after)
  assert.ok(rows.some(row => row.route === '/task/move' && row.status === 409 && row.ok === false && row.by === 'Mia Member'))
  assert.ok(rows.every(row => row.ok === false), 'every call in this test was refused, and every one is recorded as refused')
})

test('2e. VALIDATION and PROJECT SCOPE: a bad payload, a wrong project, a wrong hash, an unknown version or card are refused with a code, and change nothing', async () => {
  const before = await stateOf('ada')
  const ref = (body, who = 'ada') => call('/artifact-library/ref', { artifactId: 'art-parity-spec', version: specVersion, ...body }, { who })
  const cases = [
    [await ref({ ref: { kind: 'project', target: 'proj-does-not-exist' } }), 'unknown_project'],
    [await ref({ ref: { kind: 'card', target: 'task-14', project: 'proj-q4-credentialing' } }), 'card_project_mismatch'], // a card of ANOTHER project cannot be referenced under this one
    [await ref({ ref: { kind: 'card', target: 'task-cred-1', project: 'proj-runtime' } }), 'card_project_mismatch'],
    [await ref({ ref: { kind: 'card', target: 'no-such-card' } }), 'unknown_card'],
    [await ref({ ref: { kind: 'decision', target: 'dec-1' } }), 'project_required'],
    [await ref({ ref: { kind: 'wat', target: 'x' } }), 'malformed'],
    [await ref({ hash12: 'deadbeef0000', ref: { kind: 'project', target: 'proj-runtime' } }), 'hash_mismatch'],
    [await ref({ version: 'v999', ref: { kind: 'project', target: 'proj-runtime' } }), 'unknown_version'],
    [await call('/artifact-library/invalidate', { artifactId: 'art-parity-spec', version: specVersion, reason: '   ' }, { who: 'ada' }), 'reason_required'],
    [await call('/artifact-library/invalidate', { artifactId: 'art-nope', version: 'v1', reason: 'x' }, { who: 'ada' }), 'unknown_version'],
  ]
  for (const [response, code] of cases) assert.deepEqual([response.status, response.body.code], [422, code])
  // payload validation on the card / project routes
  assert.equal((await call('/projects/save', {}, { who: 'ada' })).status, 400)
  assert.match(messageOf(await call('/projects/save', {}, { who: 'ada' })), /Project name cannot be empty/)
  assert.match(messageOf(await call('/task/move', { id: 'task-14', column: 'ready', status: 'done' }, { who: 'ada' })), /Unknown field/)
  assert.equal((await call('/task/move', { id: 'no-such-card', column: 'ready' }, { who: 'ada' })).status, 404)
  assert.equal((await call('/task/move', { id: 'task-14', column: 'sideways' }, { who: 'ada' })).status, 409)
  assert.equal((await call('/task/move', { id: 'task-16', column: 'blocked' }, { who: 'ada' })).status, 400, 'Blocked needs a reason')
  assert.equal((await call('/task/create', { title: 'orphan task', type: 'task', project: 'proj-runtime' }, { who: 'ada' })).status, 400, 'a task with no parent is refused')
  const after = await stateOf('ada')
  assert.equal(domainView(after), domainView(before), 'not one refused payload changed the board or the library')
})

test('2f. IDEMPOTENCY: a repeated reference is one reference; an Idempotency-Key replays the first response and does not repeat the effect; a REFUSED call is never remembered', async () => {
  const addRef = who => call('/artifact-library/ref', { artifactId: 'art-parity-spec', version: specVersion, ref: { kind: 'project', target: 'proj-q4-credentialing', label: 'boundary test' } }, { who })
  const refsOf = state => state.requirements.find(item => item.id === 'req-heymogul-parity-docs').docs.find(doc => doc.artifact?.artifactId === 'art-parity-spec' && doc.artifact.version === specVersion).artifact.refs.length
  const base = refsOf(await stateOf('ada'))
  const first = await addRef('ada')
  assert.equal(first.status, 200)
  assert.equal(first.body.existed, undefined)
  const second = await addRef('ada')
  assert.deepEqual([second.status, second.body.existed], [200, true])
  assert.equal(refsOf(await stateOf('ada')), base + 1, 'two identical writes, one reference')
  assert.equal((await addRef('vic')).status, 403)
  assert.equal(refsOf(await stateOf('ada')), base + 1)

  // Idempotency-Key (the host ignores keys shorter than 8 characters): same key, same route -> one effect and a replay header
  const commentsOf = async () => (await call('/task/comments', { id: 'task-14' }, { who: 'ada' })).body.comments.length
  const start = await commentsOf()
  const key = 'idem-key-boundary-001'
  const one = await call('/task/comment', { id: 'task-14', body: 'idempotent hello' }, { who: 'ada', headers: { 'idempotency-key': key } })
  const two = await call('/task/comment', { id: 'task-14', body: 'idempotent hello' }, { who: 'ada', headers: { 'idempotency-key': key } })
  assert.deepEqual([one.status, two.status, one.headers.get('x-idempotent-replay'), two.headers.get('x-idempotent-replay')], [200, 200, null, '1'])
  assert.equal(await commentsOf(), start + 1, 'the replay did not add a second comment')
  const other = await call('/task/comment', { id: 'task-14', body: 'idempotent hello' }, { who: 'ada', headers: { 'idempotency-key': 'idem-key-boundary-002' } })
  assert.equal(other.headers.get('x-idempotent-replay'), null)
  assert.equal(await commentsOf(), start + 2, 'a different key is a different request')
  // a denied call under a key is NOT remembered: the permitted caller with the same key still executes (permission is judged before the key)
  const key2 = 'idem-key-boundary-003'
  const denied = await call('/task/comment', { id: 'task-14', body: 'x' }, { who: 'vic', headers: { 'idempotency-key': key2 } })
  assert.equal(denied.status, 403)
  const executed = await call('/task/comment', { id: 'task-14', body: 'after the denial' }, { who: 'ada', headers: { 'idempotency-key': key2 } })
  assert.deepEqual([executed.status, executed.headers.get('x-idempotent-replay')], [200, null])
  assert.equal(await commentsOf(), start + 3)
})

test('2g. EVIDENCE: a permitted board move records WHO and WHAT; the refused move beside it records a refusal and no change', async () => {
  const state = await stateOf('ada')
  // find a card that really can move: ask the server (preview), never the UI
  let movable = null
  for (const task of state.tasks) {
    const preview = await call('/task/move', { id: task.id, preview: true }, { who: 'mia' })
    const column = Object.entries(preview.body.plans ?? {}).find(([, plan]) => plan.kind === 'status')
    if (column !== undefined) { movable = { id: task.id, column: column[0], from: preview.body.current }; break }
  }
  assert.ok(movable !== null, 'the seeded demo has at least one legally movable card')
  const before = await stateOf('ada')
  const refused = await call('/task/move', { id: movable.id, column: 'done' }, { who: 'mia' })
  assert.equal(refused.status, 409)
  const mid = await stateOf('ada')
  assert.equal(domainView(mid), domainView(before), 'the refused move changed nothing')
  const moved = await call('/task/move', { id: movable.id, column: movable.column, by: 'Ada Admin' }, { who: 'mia' })
  assert.deepEqual([moved.status, moved.body.ok], [200, true], JSON.stringify(moved.body).slice(0, 300))
  const after = await stateOf('ada')
  const card = after.tasks.find(task => task.id === movable.id)
  assert.notEqual(JSON.stringify(card), JSON.stringify(before.tasks.find(task => task.id === movable.id)), 'the permitted move changed the card')
  assert.ok(card.history.length > 0 && card.historyTotal >= (before.tasks.find(task => task.id === movable.id).historyTotal ?? 0) + 1, 'the card history gained an entry')
  // BOUNDARY FIX: the body claimed `by: 'Ada Admin'`; the host attributes the move to the authenticated session, so evidence cannot be forged by a signed-in member
  assert.equal(card.history.at(-1).by, 'Mia Member', JSON.stringify(card.history.at(-1)))
  assert.equal(card.history.some(entry => entry.by === 'Ada Admin'), false)
  const rows = newAudit(before, after)
  const refusal = rows.find(row => row.route === '/task/move' && row.status === 409)
  const success = rows.find(row => row.route === '/task/move' && row.status === 200)
  assert.deepEqual([refusal.by, refusal.ok, success.by, success.ok], ['Mia Member', false, 'Mia Member', true], 'one refusal row, one success row, both attributed to the authenticated member')
})

test('2h. TRUTHFUL UI FAILURE HANDLING: the page-side code turns the host\'s real refusals into refusals (never a success, never a silent skip)', async () => {
  // the UI's own api() contract (client.src.js): a non-2xx or ok:false throws an Error carrying status / code / payload. This adapter has exactly that shape over the REAL host.
  const uiPost = who => async (path, body) => {
    const response = await call(path, body, { who })
    if (response.status >= 400 || response.body.ok === false) throw Object.assign(new Error(response.body.error ?? response.body.message ?? `Request failed (HTTP ${response.status})`), { status: response.status, code: response.body.code ?? '', payload: response.body })
    return response.body
  }
  const before = await stateOf('ada')
  const refusedChain = await docSeedChain(uiPost('vic'))
  assert.equal(refusedChain.ok, false)
  assert.deepEqual(refusedChain.steps.map(step => step.status), ['failed', 'not_run', 'not_run'], 'the first refusal stops the chain; nothing after it is claimed')
  assert.match(refusedChain.steps[0].message, /^Refused: seeding is an admin action/)
  assert.match(refusedChain.message, /Nothing after this step was run/)
  const lockedOut = await docSeedChain(async (path, body) => { const response = await call(path, body, { who: 'ada', cookie: false }); throw Object.assign(new Error(response.body.error), { status: response.status }) })
  assert.equal(lockedOut.steps[0].status, 'failed')
  assert.match(lockedOut.steps[0].message, /^Refused:/, 'a missing browser session reads as a refusal, not as "already seeded"')
  // the permitted admin chain on the already-seeded host reports truthful, idempotent steps
  const adminChain = await docSeedChain(uiPost('ada'))
  assert.equal(adminChain.ok, true)
  assert.deepEqual(adminChain.steps.map(step => step.status), ['done', 'done', 'done'])
  assert.match(adminChain.steps[1].message, /^0 registered, 17 unchanged/)
  // the Board's Move-to menu shows the server's own reason for a refused column, and it is disabled
  const preview = await call('/task/move', { id: 'task-14', preview: true }, { who: 'mia' })
  assert.equal(preview.status, 200)
  const plan = preview.body.plans.done
  assert.equal(plan.kind, 'refused')
  const row = moveOutcomeText(plan, 'Done')
  assert.deepEqual([row.enabled, row.reason], [false, plan.reason])
  assert.equal((await call('/task/move', { id: 'task-14', column: 'done' }, { who: 'vic' })).status, 403, 'and the viewer cannot make the move by calling the route')
  const after = await stateOf('ada')
  assert.equal(domainView(after), domainView(before))
})

test('2i. NOT TESTED (stated, never converted to PASS): real LDAP-issued identities, and a separate workspace / location tenancy in the host', { skip: 'NOT TESTED: (1) the sessions above are real persisted host sessions seeded through StudioStore.saveSession; a real LDAP bind needs a directory server and is out of scope offline. (2) the Studio host store has no workspace / location tenancy: its only scope object is the Project (tested above by card_project_mismatch / unknown_project); workspace/location pills in the UI are a presentation scope, so a host-side workspace/location denial cannot be exercised here.' }, () => {})

/* ═══ 3. SYNTHETIC PERSISTENCE ADAPTER ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
   The contract the host's write functions and the UI read models actually rely on is tiny: `snapshot()` returns the DTO, `mutate(fn)` runs fn over the state and bumps the revision.
   Two adapters implement that contract with NO sqlite and a physically different layout; the real StudioStore is the third. Same functions in, same projections and IDs out. */

class MemoryAdapter {
  constructor(initial) { this.state = structuredClone(initial); this.ready = Promise.resolve() }
  snapshot() { return this.state }
  async mutate(fn) { fn(this.state); this.state.revision += 1; return this.state }
  async readSide() { return null }
  async writeSide() {}
}
/** A row-table layout: every collection becomes rows of {pk, ord, payload}; nothing is shared with the DTO shape except the contract. */
class RowTableAdapter {
  constructor(initial) { this.tables = new Map(); this.ready = Promise.resolve(); this.#write(structuredClone(initial)) }
  #write(state) {
    const { tasks, requirements, releases, audit, ...rest } = state
    this.tables = new Map([['t_task', tasks], ['t_req', requirements], ['t_rel', releases], ['t_audit', audit]].map(([name, list]) => [name, list.map((item, ord) => ({ c_pk: item.id ?? `row-${ord}`, c_ord: ord, c_payload: JSON.stringify(item) }))]))
    this.tables.set('t_meta', [{ c_pk: 'meta', c_ord: 0, c_payload: JSON.stringify(rest) }])
  }
  #read() {
    const list = name => [...this.tables.get(name)].sort((a, b) => a.c_ord - b.c_ord).map(row => JSON.parse(row.c_payload))
    return { ...JSON.parse(this.tables.get('t_meta')[0].c_payload), tasks: list('t_task'), requirements: list('t_req'), releases: list('t_rel'), audit: list('t_audit') }
  }
  snapshot() { return this.#read() }
  async mutate(fn) { const state = this.#read(); fn(state); state.revision += 1; this.#write(state); return state }
  async readSide() { return null }
  async writeSide() {}
}

const card = (id, project, extra = {}) => ({ id, title: id, status: 'dev', project, history: [], comments: [], checklist: [], cases: [], artifacts: [], tags: [], v8: { prior_run_ids: [] }, ...extra })
const INITIAL = () => ({
  revision: 1, updatedAt: 0, audit: [], releases: [{ id: 'rel-1', version: 'v0.1.0', name: 'demo', status: 'draft' }], requirements: [],
  config: { projects: ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'].map(id => ({ id, key: id.slice(5, 8).toUpperCase(), name: id, lead: '', description: '', status: 'active', iterations: [] })) },
  tasks: [
    card('task-14', 'proj-runtime', { v8: { prior_run_ids: ['run-1042'] }, cases: [{ id: 'c1-aaaa', title: 'contract validates' }], releaseId: 'rel-1' }),
    card('task-15', 'proj-runtime'), card('task-16', 'proj-runtime'), card('story-typed-handoffs', 'proj-runtime'), card('task-cred-1', 'proj-q4-credentialing'),
  ],
})
const publicLibraryState = snapshot => ({ requirements: snapshot.requirements.map(item => ({ ...item, docs: item.docs.map(doc => ({ ...doc, content: '', contentLength: String(doc.content ?? '').length })) })) })
const READ_MODELS = state => {
  const library = docLibraryOf(publicLibraryState(state))
  return {
    ids: library.records.map(record => record.recordId),
    records: library.records.map(record => [record.artifactId, record.version, record.sha256, record.state]),
    projectRows: projectArtifactRows(library, 'proj-runtime').map(row => [row.artifactId, row.recordId]),
    cardLinks: cardLinks(library, 'task-14').map(item => [item.record.recordId, item.ref.id]),
    decisions: decisionLinks(library, 'q-9').map(item => item.record.recordId),
    runs: runEvidence(library, 'run-1042').map(slot => [slot.status]),
    board: projectBoard(state.tasks).columns?.map(column => [column.id, column.cards?.map(item => item.id) ?? column.tasks?.map(item => item.id)]) ?? null,
    summary: projectWorkSummary(state.tasks, 'proj-runtime'),
  }
}

test('3a. SYNTHETIC ADAPTERS: the same write functions and read projections give identical results and canonical IDs over an in-memory adapter, a row-table adapter and the real StudioStore', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-p03a-adapter-'))
  try {
    const real = new StudioStore(join(dir, 's.json'), { dbFile: join(dir, 's.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
    await real.ready
    const initial = INITIAL()
    await real.mutate(state => { state.config.projects = initial.config.projects; state.tasks.push(...initial.tasks); state.releases.push(...initial.releases) })
    const memory = new MemoryAdapter({ ...initial, config: { projects: initial.config.projects } })
    const rows = new RowTableAdapter({ ...initial, config: { projects: initial.config.projects } })
    const results = []
    for (const store of [memory, rows, real]) {
      await syncLibrary(store, manifest, readCopy, { now: () => 1_800_000_000_000 })
      await seedDemoLinks(store, { now: () => 1_800_000_001_000 })
      await syncLibrary(store, manifest, readCopy, { now: () => 1_800_000_002_000 }) // the repeat is a no-op on every adapter
      results.push(READ_MODELS(store.snapshot()))
    }
    const [fromMemory, fromRows, fromReal] = results
    assert.ok(fromReal.ids.length === 17 && fromReal.projectRows.length > 0 && fromReal.cardLinks.length > 0 && fromReal.decisions.length > 0, 'the projections are not vacuous')
    assert.deepEqual(fromMemory, fromReal, 'in-memory adapter == real store')
    assert.deepEqual(fromRows, fromReal, 'row-table adapter == real store')
    assert.equal(new Set(fromReal.ids).size, fromReal.ids.length, 'canonical IDs are unique')
    // the row-table adapter really is physically different: its tables and columns appear nowhere in what the read models consume
    assert.deepEqual([...rows.tables.keys()].sort(), ['t_audit', 't_meta', 't_rel', 't_req', 't_task'])
    assert.ok(Object.keys(rows.tables.get('t_task')[0]).every(column => column.startsWith('c_')))
    assert.doesNotMatch(JSON.stringify(fromReal), /t_task|c_pk|c_payload|sqlite/)
    // the web read models never name a physical table or column of the real store either
    for (const file of ['web/src/studio/hm/doc-links.js', 'web/src/studio/hm/doc-model.js', 'web/src/studio/hm/projects-model.js', 'web/src/studio/hm/board-projection.js', 'web/src/studio/hm/installed-apps.js', 'web/src/studio/hm/installed-store.js']) {
      assert.doesNotMatch(readText(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''), /\b(?:expires_at|user_id|c_payload|PRAGMA|sqlite_master|dsh-studio\.db)\b/, `${file} names a physical column or table`)
    }
    await real.chain
    real.db?.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('3b. THE REAL HOST DTO survives a physically different layout: /state captured from the live HTTP host, stored in the row-table adapter and read back, gives the same projections', () => {
  assert.ok(demoState !== null, 'the HTTP tests captured the real /state DTO')
  const stored = new RowTableAdapter(demoState).snapshot()
  const models = state => ({ projects: projectsModel(state).rows?.map(row => [row.id, row.counts ?? row.summary ?? null]) ?? projectsModel(state), board: projectBoard(state.tasks.filter(task => task.project === 'proj-runtime')).columns?.map(column => [column.id, (column.cards ?? column.tasks ?? []).map(item => item.id)]), library: READ_MODELS(state).ids, summary: projectWorkSummary(state.tasks, 'proj-runtime') })
  const direct = models(demoState)
  assert.ok(direct.library.length === 17 && JSON.stringify(direct.projects).length > 20, 'non-vacuous')
  assert.deepEqual(models(stored), direct)
  assert.deepEqual(stored.tasks.map(task => task.id), demoState.tasks.map(task => task.id), 'canonical card IDs are the same')
})

test('3c. NO SECOND CANONICAL STORE: the UI source persists nothing but the reviewed presentation keys (test 1d), has no database transport, and no UI module writes cards, documents or installed apps anywhere but through the host API', () => {
  const files = uiFiles()
  const writers = files.filter(file => /\b(?:localStorage|sessionStorage)\.setItem\(/.test(readText(file)) || /\bstorage\.setItem\(/.test(readText(file)))
  assert.ok(writers.length > 0 && writers.length <= 20, `storage writers: ${writers.length}`)
  for (const file of ['web/src/studio/hm/doc-links.js', 'web/src/studio/hm/doc-model.js', 'web/src/studio/hm/installed-apps.js', 'web/src/studio/hm/installed-store.js', 'web/src/studio/hm/installed-view.js', 'web/src/studio/hm/panel-knowledge.js', 'web/src/studio/hm/panel-drive.js']) {
    assert.doesNotMatch(readText(file), /localStorage|sessionStorage|indexedDB|\.setItem\(/, `${file} has a browser-local store`)
  }
  // the host side: the library and its references live in the requirement-document store (docs[].artifact), not in a table or file of their own
  const library = readText('src/host/artifact-library.js') + readText('src/host/artifact-meta.js')
  assert.doesNotMatch(library, /CREATE TABLE|new DatabaseSync|writeFile|localStorage/, 'the document library adds no table, file or browser store')
  assert.match(library, /store\.mutate\(/, 'it writes through the one store contract')
})

/* ═══ 4. HOST-REGISTRY SERVICE BOUNDARY: Apps → Installed + lifecycle ═══════════════════════════════════════════════════════════════════════════ */

const SCOPE = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const NOW = 1_800_000_000_000
const memoryStorage = () => { const data = new Map(); return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => { data.set(key, String(value)) }, data } }

/** A Remote that RECORDS every call and also offers every lifecycle method a real host Remote could have: the page must never reach any of them. */
function recordingRemote(host) {
  const calls = []
  const services = host.services()
  const lifecycle = name => (...args) => { calls.push(`${name}(${args.join(',')})`); throw new Error(`lifecycle ${name} must not be reachable from the page`) }
  return {
    calls,
    remote: {
      pluginInventory: { list: async () => { calls.push('pluginInventory.list'); return services.pluginInventory.list() }, enable: lifecycle('pluginInventory.enable'), disable: lifecycle('pluginInventory.disable') },
      pluginManager: { listBundles: async () => { calls.push('pluginManager.listBundles'); return services.pluginManager.listBundles() }, installBundle: lifecycle('pluginManager.installBundle'), removeBundle: lifecycle('pluginManager.removeBundle'), setBundle: lifecycle('pluginManager.setBundle'), updateBundle: lifecycle('pluginManager.updateBundle') },
    },
  }
}
function installedRuntime(host, { reads } = {}) {
  const bridge = createHostBridge()
  const navigation = []
  bridge.provide('layout', () => ({ selectPanel: (...args) => { navigation.push(['layout.selectPanel', ...args]) } }))
  bridge.provide('pluginNavigation', () => ({ openList: () => { navigation.push(['pluginNavigation.openList']) }, openBundle: (...args) => { navigation.push(['pluginNavigation.openBundle', ...args]) } }))
  const recorder = recordingRemote(host)
  const ctx = { remote: reads?.remote ?? recorder.remote, inject: (names, setup) => setup() }
  wireInstalledBridge(ctx, bridge, { slots: null })
  bridge.provide('hostPanels', () => host.services().hostPanels)
  const store = createInstalledStore({ bridge: () => bridge, now: () => NOW })
  const registry = createAppRegistry({ storage: memoryStorage() })
  const model = () => installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host: store.getSnapshot(), bridge, scope: SCOPE, now: NOW })
  return { bridge, store, registry, model, navigation, calls: recorder.calls, ctx }
}

test('4a. HOST-REGISTRY BOUNDARY: Apps → Installed reads ONLY pluginInventory.list / pluginManager.listBundles / the host panel registry, and no action of any row reaches a lifecycle method', async () => {
  const host = createSyntheticHost()
  host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  host.seedCatalog('@acme/forms')
  const world = installedRuntime(host)
  await world.store.refresh()
  const before = world.model()
  assert.ok(before.rows.length >= 12 && before.rows.some(row => row.id === 'plugin:@acme/crm'), 'the registry is projected, third parties included')
  assert.deepEqual([...new Set(world.calls)].sort(), ['pluginInventory.list', 'pluginManager.listBundles'], 'the only host calls are the two reads')
  assert.deepEqual(Object.keys(INSTALLED_SOURCES), ['pluginInventory', 'pluginManager'])
  assert.deepEqual(Object.keys(world.bridge.get('pluginManager')), ['listBundles'], 'the facade the page holds has ONE method; installBundle / removeBundle / setBundle are not on it')
  assert.deepEqual(Object.keys(world.bridge.get('pluginInventory')), ['list'])
  // every action of every row, invoked by the page's own invoker: navigation to the HOST's destinations at most, never a lifecycle call
  let invoked = 0
  for (const row of before.rows) {
    const ids = [...Object.values(row.actions ?? {}).map(action => action?.id).filter(Boolean), 'install', 'remove', 'uninstall', 'enable', 'disable', 'update']
    for (const actionId of ids) {
      const outcome = installedInvoke({ project: () => world.model(), rowId: row.id, actionId, deps: { navigate: () => {}, bridge: world.bridge, registry: world.registry } })
      if (['install', 'remove', 'uninstall', 'enable', 'disable', 'update'].includes(actionId)) assert.equal(outcome.ok, false, `${row.id}: the page has no ${actionId} action; the call fails closed`)
      invoked += 1
    }
  }
  assert.ok(invoked > 0, `${invoked} actions were invoked`)
  assert.deepEqual(world.calls.filter(call => /install|remove|enable|disable|update|set/i.test(call)), [], 'no lifecycle method was called by any action')
  for (const method of ['installBundle', 'removeBundle', 'setBundle', 'updateBundle']) {
    const outcome = world.bridge.call('pluginManager', method, '@acme/crm')
    assert.equal(outcome.ok, false, `${method} is refused by the bridge allow-list`)
  }
  assert.deepEqual(world.calls.filter(call => /install|remove|enable|disable|update|set/i.test(call)), [])
  assert.deepEqual(host.effects, [], 'no external effect')
  assert.deepEqual(host.registrations, [], 'nothing was installed, activated, deactivated or removed')
  // the modules that implement it hold no store of their own and name no transport: the host registry is the only source
  for (const file of ['installed-apps.js', 'installed-store.js', 'installed-view.js']) {
    const source = readText(`web/src/studio/hm/${file}`)
    assert.doesNotMatch(source, /fetch\(|\/studio-api|StudioStore|localStorage|sessionStorage|indexedDB|XMLHttpRequest/, `${file}`)
  }
  assert.match(readText('web/src/studio/hm/host-bridge.js'), /remote: 'pluginInventory\/list'[\s\S]*remote: 'pluginManager\/listBundles'/)
})

test('4b. LIFECYCLE IS THE HOST\'S DECISION: a denied host operation changes nothing and does not appear in Installed; a permitted one appears once; a repeat is idempotent; direct invocation does not bypass the policy', async () => {
  let allow = false
  const host = createSyntheticHost({ permit: () => allow })
  const world = installedRuntime(host)
  await world.store.refresh()
  const idsOf = () => world.model().rows.map(row => `${row.id}:${row.state.id}`).sort()
  const baseline = idsOf()
  assert.deepEqual(host.install('@acme/crm', { activate: true }), { ok: false, reason: 'denied' })
  assert.deepEqual(host.install('@acme/crm'), { ok: false, reason: 'denied' })
  assert.deepEqual(host.registrations, [])
  await world.store.refresh()
  assert.deepEqual(idsOf(), baseline, 'a denial leaves the projection identical')
  allow = true
  assert.deepEqual(host.install('@acme/crm', { activate: false }), { ok: true, reason: '' })
  assert.deepEqual(host.install('@acme/crm'), { ok: false, reason: 'already-installed' }, 'idempotent: no second registration')
  assert.equal(host.registrations.filter(entry => entry.kind === 'install').length, 1)
  await world.store.refresh()
  const rows = world.model().rows.filter(row => row.id === 'plugin:@acme/crm')
  assert.equal(rows.length, 1, 'exactly one row for the installed app')
  assert.notEqual(rows[0].state.id, 'active', 'installing is not activating')
  allow = false
  assert.deepEqual(host.activate('@acme/crm'), { ok: false, reason: 'denied' }, 'activation is a separate decision of the host and is denied here')
  assert.deepEqual(host.remove('@acme/crm'), { ok: false, reason: 'denied' })
  await world.store.refresh()
  assert.equal(world.model().rows.filter(row => row.id === 'plugin:@acme/crm').length, 1, 'the denied removal changed nothing')
  assert.deepEqual(host.effects, [])
})

test('4c. PERSISTENCE-INDEPENDENT REGISTRY: a second host registry with a different physical layout (reordered, extra storage columns, bundles keyed by row id) projects to the SAME Installed rows', async () => {
  const build = reshape => {
    const host = createSyntheticHost()
    host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
    host.seedThirdParty('@acme/notes')
    host.seedCatalog('@acme/forms')
    const services = host.services()
    const wrapped = reshape === undefined ? host : Object.assign(Object.create(host), {
      services: () => ({
        ...services,
        pluginManager: { listBundles: async () => { const reply = await services.pluginManager.listBundles(); return { ok: true, value: reshape(reply.value).map((bundle, index) => ({ ...bundle, _rowid: index, tbl_plugin_registry: 'physical-detail' })) } } },
        pluginInventory: { list: async () => { const reply = await services.pluginInventory.list(); return { ok: true, value: { ...reply.value, entries: reshape(reply.value.entries).map((entry, index) => ({ ...entry, _rowid: index })) } } } },
      }),
    })
    return wrapped
  }
  const project = async host => { const world = installedRuntime(host); await world.store.refresh(); return world.model().rows.map(row => [row.id, row.state.id, row.version ?? null, row.source ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))) }
  const plain = await project(build())
  const reshaped = await project(build(list => [...list].reverse()))
  assert.ok(plain.length >= 14)
  assert.deepEqual(reshaped, plain, 'same rows, same IDs, same states, regardless of the registry\'s storage order or extra physical columns')
})
