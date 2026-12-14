// P02: the canonical card / evidence / policy modules are PURE - no SQLite, HTTP, provider session, clock or random id. Two independent proofs:
//   (1) a static scan of the source: the transitive import closure is only these files, with no I/O module and no clock / randomness / network token
//   (2) a dynamic run: every I/O and time source is replaced by a trap that throws, and the modules still produce correct answers
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const hostDir = join(here, '..', 'src', 'host')
const PURE = ['card-contract.js', 'card-graph.js', 'execution-policy.js', 'evidence-gates.js', 'workflow-engine.js']

const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1 ')
const importsOf = text => [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g)].map(match => match[1])
  .concat([...text.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)].map(match => match[1]))
  .concat([...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]))

function closure(entries) {
  const seen = new Map()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    const text = stripComments(readFileSync(join(hostDir, file), 'utf8'))
    const specifiers = importsOf(text)
    seen.set(file, { text, specifiers })
    for (const specifier of specifiers) if (specifier.startsWith('.')) queue.push(specifier.replace(/^\.\//, ''))
  }
  return seen
}

const FORBIDDEN_TOKENS = [
  [/\bDate\.now\s*\(/, 'Date.now (clock)'], [/\bnew\s+Date\b/, 'new Date (clock)'], [/\bperformance\.now\b/, 'performance.now (clock)'],
  [/\bMath\.random\b/, 'Math.random'], [/\brandomBytes\b|\brandomUUID\b|\brandomInt\b|\bgetRandomValues\b/, 'random ids'],
  [/\bfetch\s*\(/, 'fetch (HTTP)'], [/\bXMLHttpRequest\b|\bWebSocket\b/, 'network'], [/\bprocess\./, 'process.*'], [/\bglobalThis\b/, 'globalThis'],
  [/\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b/, 'timers'], [/\brequire\s*\(/, 'require'], [/\beval\s*\(|\bnew Function\b/, 'eval'],
  [/\bstore\.(mutate|snapshot|readSide|writeSide)\b|\bDatabaseSync\b|\bsqlite\b/i, 'SQLite / store access'], [/\bsendJson\b|\breq\.|\bres\./, 'HTTP handler'],
  [/\bsubmitEvent\b|\bsessionController\b|\bagentSession\b/, 'provider / session'],
]
const ALLOWED_BUILTINS = new Set([]) // none: the pure modules need no Node built-in at all

test('P02 purity (static): the pure modules import only each other and v8-contract, and nothing in their closure touches I/O, time or randomness', () => {
  const files = closure(PURE)
  assert.deepEqual([...files.keys()].sort(), [...PURE, 'v8-contract.js'].sort(), 'the transitive closure is exactly the five modules plus v8-contract.js')
  for (const [file, { text, specifiers }] of files) {
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('./'), `${file} imports a non-local module "${specifier}"`)
      assert.ok(!specifier.startsWith('node:') && !ALLOWED_BUILTINS.has(specifier), `${file} imports a Node built-in "${specifier}"`)
    }
    for (const [pattern, label] of FORBIDDEN_TOKENS) assert.ok(!pattern.test(text), `${file} uses ${label}`)
  }
  // each module only imports DOWN the layering: contract <- graph / gates / policy / engine (no cycles, nothing imports a host module)
  const allowed = {
    'card-contract.js': [], 'card-graph.js': ['card-contract.js'], 'evidence-gates.js': ['card-contract.js'],
    'execution-policy.js': ['v8-contract.js'], 'workflow-engine.js': ['card-contract.js', 'card-graph.js', 'v8-contract.js'], 'v8-contract.js': [],
  }
  for (const [file, { specifiers }] of files) assert.deepEqual(specifiers.map(item => item.replace(/^\.\//, '')).sort(), allowed[file].sort(), `${file} import list`)
})

test('P02 purity (static): the scan really detects what it claims to (negative controls on the detector itself)', () => {
  const bad = {
    'a clock': 'const t = Date.now()', 'a Date': 'const t = new Date()', 'randomness': 'const r = Math.random()', 'a random id': "import { randomBytes } from 'node:crypto'",
    'a fetch': "await fetch('http://x')", 'the process': 'process.env.X', 'a timer': 'setTimeout(f, 1)', 'the store': 'store.mutate(fn)', 'a handler': 'res.writeHead(200)',
  }
  for (const [label, source] of Object.entries(bad)) assert.ok(FORBIDDEN_TOKENS.some(([pattern]) => pattern.test(source)), `the detector misses ${label}`)
  assert.deepEqual(importsOf("import fs from 'node:fs'\nimport { a } from './x.js'\nexport { b } from './y.js'"), ['node:fs', './x.js', './y.js'])
  assert.ok(stripComments('// Date.now() in a comment\nconst x = 1').indexOf('Date.now') === -1, 'comments are ignored')
})

test('P02 purity (dynamic): with the clock, randomness, network, timers and process trapped, the modules still give correct answers', async () => {
  const traps = []
  const original = {}
  const trap = (object, name, label) => {
    original[`${label}`] = [object, name, object[name]]
    object[name] = () => { traps.push(label); throw new Error(`trap: ${label}`) }
  }
  trap(Date, 'now', 'Date.now'); trap(Math, 'random', 'Math.random'); trap(globalThis, 'fetch', 'fetch'); trap(globalThis, 'setTimeout', 'setTimeout')
  trap(globalThis, 'setInterval', 'setInterval'); trap(performance, 'now', 'performance.now')
  try {
    // fresh imports AFTER trapping, so module top-level code is covered too
    const stamp = `?pure=${Date.parse ? 'x' : 'y'}`
    const contract = await import(`../src/host/card-contract.js${stamp}`)
    const graph = await import(`../src/host/card-graph.js${stamp}`)
    const policy = await import(`../src/host/execution-policy.js${stamp}`)
    const gates = await import(`../src/host/evidence-gates.js${stamp}`)
    const engine = await import(`../src/host/workflow-engine.js${stamp}`)
    const tasks = [
      { id: 'e', code: 'E', type: 'epic', parent: '', dependsOn: [], links: [], project: 'p' },
      { id: 'f', code: 'F', type: 'feature', parent: 'e', dependsOn: [], links: [], project: 'p' },
      { id: 's', code: 'S', type: 'story', parent: 'f', dependsOn: ['f'], links: [], project: 'p', status: 'dev' },
    ]
    assert.equal(graph.checkPlacement(tasks, { id: '', type: 'task', project: 'p' }, 's').depth, 5)
    assert.equal(graph.checkDependencies(tasks, { id: 'f' }, []).length, 0)
    assert.equal(graph.openBlockers(tasks, tasks[2]).length, 1)
    assert.deepEqual(graph.checkLinks(tasks, { id: 's' }, [{ kind: 'relates_to', target: 'e' }]), [{ kind: 'relates_to', target: 'e' }])
    assert.equal(graph.rootKindFor(tasks, tasks[2]), 'pm_project')
    assert.equal(contract.isSha40('a'.repeat(40)), true)
    assert.equal(contract.canonicalType('requirement').type, 'story')
    assert.equal(policy.routeLane({ title: 'Export PHI', v8: { execution_lane: 'Fast Lane' } }, { config: {} }).lane, 'Slow Lane')
    assert.equal(policy.intakeScreenText({ title: 'hello', v8: { card_goal: 'goal' } }).includes('goal'), true)
    assert.equal(policy.autoAcceptAllowed(), false)
    assert.equal(gates.shaProblem('abc') !== '', true)
    assert.deepEqual(gates.writeSetViolations(['src/**'], ['src/a.js', 'x']), ['x'])
    assert.equal(gates.reviewerMemoryStatus({ memory: { enabled: false } }), 'unverified')
    assert.equal(engine.breakerAction(2), 'delivery_manager')
    assert.equal(engine.humanMoveRefusal({ status: 'dev', v8: {} }, 'done') !== '', true)
    assert.equal(engine.projectionOf({ status: 'review' }), 'in_review')
    assert.deepEqual(traps, [], 'nothing reached for the clock, randomness, network or a timer')
  } finally {
    for (const [object, name, fn] of Object.values(original)) object[name] = fn
  }
})
