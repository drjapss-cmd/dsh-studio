#!/usr/bin/env node
/**
 * Audit: did the HeyMogul shell lose (or fail to account for) any DSH HOST capability?
 *
 * Read-only. It checks the inventory in web/src/studio/hm/host-capabilities.js against the INSTALLED host sources:
 *   1. every entry's `probe` string really exists in the named host file (the capability is real, the evidence is current);
 *   2. every host registration of the slots the inventory scans (sidebar panels, More actions, settings sections / tabs / general items,
 *      plugin tabs, footer and settings actions, composer controls, workspaces browser, settings launcher) is MAPPED to an inventory entry.
 *      A registration the inventory does not know about FAILS: that is how a capability that was added or missed gets caught;
 *   3. every bridged entry's host API is declared (layout.selectPanel, uiWorkspace.startSession, pluginNavigation.openList/openBundle);
 *   4. the Studio plugin still makes the host registrations it advertises (main panel, sidebar entry, featured-plugins tab).
 *
 *   node tools/audit-host-capabilities.mjs [--host-root <dir containing @deepseek-ai/*>] [--json]
 *
 * The host root defaults to the newest ~/.npm/_npx/* /node_modules/@deepseek-ai that contains the `dsh` package, or $DSH_HOST_ROOT.
 * Exit 0 = every check passed; 1 = a failure; 2 = no host install found (the audit could not run: that is NOT a pass).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const option = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }

export function findHostRoot(explicit = option('host-root') ?? process.env.DSH_HOST_ROOT) {
  const ok = dir => dir !== undefined && existsSync(join(dir, 'dsh', 'package.json'))
  if (ok(explicit)) return explicit
  const npx = join(homedir(), '.npm', '_npx')
  if (!existsSync(npx)) return undefined
  const candidates = readdirSync(npx)
    .map(name => join(npx, name, 'node_modules', '@deepseek-ai'))
    .filter(ok)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return candidates[0]
}

function* walk(dir) {
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== 'node_modules' && entry.name !== 'test' && entry.name !== '__tests__') yield* walk(path) } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) yield path
  }
}

/** Every `name: '<slot>' ... id|key: '<id>'` registration of the scanned slots in host client sources. */
export function scanRegistrations(root, slots) {
  const found = []
  for (const pkg of readdirSync(root)) {
    const src = join(root, pkg, 'src')
    if (!existsSync(src)) continue
    for (const file of walk(src)) {
      const text = readFileSync(file, 'utf8')
      for (const slot of slots) {
        const pattern = new RegExp(`name:\\s*'${slot.replace(/\./g, '\\.')}'([^}]{0,260})`, 'g')
        for (const match of text.matchAll(pattern)) {
          const literal = /\bid:\s*'([^']+)'/.exec(match[1]) ?? /\bkey:\s*'([^']+)'/.exec(match[1])
          let id = literal === null ? '*' : literal[1]
          if (literal === null) {
            // `id: PANEL_ID`: resolve the identifier to its constant in the same file, so a dynamic id is still checked by value
            const ident = /\bid:\s*([A-Za-z_]\w*)\b/.exec(match[1])
            const value = ident === null ? null : new RegExp(`\\b${ident[1]}\\s*=\\s*'([^']+)'`).exec(text)
            if (value !== null) id = value[1]
          }
          found.push({ slot, id, pkg, file: file.slice(root.length + 1) })
        }
      }
    }
  }
  return found
}

export async function runAudit({ root, studio = repo } = {}) {
  const inventory = await import(pathToFileURL(join(studio, 'web/src/studio/hm/host-capabilities.js')).href)
  const { HOST_CAPABILITIES, SCANNED, STATUSES } = inventory
  const checks = []
  const add = (id, ok, detail) => checks.push({ id, ok, detail })
  const read = file => { try { return readFileSync(join(root, file), 'utf8') } catch { return null } }
  const ids = new Set(HOST_CAPABILITIES.map(entry => entry.id))

  // 0. shape
  add('inventory/unique-ids', ids.size === HOST_CAPABILITIES.length, `${HOST_CAPABILITIES.length} entries`)
  add('inventory/valid-status', HOST_CAPABILITIES.every(entry => STATUSES.includes(entry.status)), 'every status is one of ' + STATUSES.join(', '))

  // 1. probes
  for (const entry of HOST_CAPABILITIES.filter(item => item.probe !== undefined)) {
    const text = read(entry.probe.file)
    add(`probe/${entry.id}`, text !== null && text.includes(entry.probe.contains), text === null ? `missing host file ${entry.probe.file}` : `"${entry.probe.contains}" in ${entry.probe.file}`)
  }

  // 2. scan: every host registration is accounted for
  const found = scanRegistrations(root, Object.keys(SCANNED))
  const seen = new Set()
  for (const registration of found) {
    const key = `${registration.slot}#${registration.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const mapped = SCANNED[registration.slot]?.[registration.id] ?? SCANNED[registration.slot]?.['*']
    add(`scan/${key}`, mapped !== undefined && ids.has(mapped), mapped === undefined
      ? `UNMAPPED host registration (${registration.pkg}): add it to the inventory and SCANNED`
      : `-> ${mapped} (${registration.pkg})`)
  }
  // ...and the inventory does not claim registrations that no longer exist
  for (const [slot, ids2] of Object.entries(SCANNED)) {
    for (const id of Object.keys(ids2).filter(name => name !== '*')) {
      add(`still-present/${slot}#${id}`, found.some(item => item.slot === slot && item.id === id), 'the host still registers it')
    }
  }

  // 3. bridge API declarations
  const api = [
    ['layout.selectPanel', 'dsh-client-ui-layout/src/client/service.ts', 'selectPanel(panelId: MainPanelId | null): void'],
    ['layout.selectPanel(null) = conversation', 'dsh-client-ui-layout/src/client/service.ts', 'null displays the current Conversation'],
    ['layout.selectPanel throws for unregistered panels', 'dsh-client-ui-layout/src/client/service.ts', 'is not registered'],
    ['uiWorkspace.startSession (host New session)', 'dsh-client-ui-sidebar/src/client/index.ts', 'startSession'],
    ['pluginNavigation.openList', 'dsh-client-ui-plugin-manager/src/client/index.ts', 'openList(): void'],
    ['pluginNavigation.openBundle', 'dsh-client-ui-plugin-manager/src/client/index.ts', 'openBundle(packageName: string): void'],
    ["panel id 'plugins'", 'dsh-client-ui-plugin-manager/src/client/index.ts', "PANEL_ID = 'plugins'"],
    ["panel id 'schedules'", 'dsh-client-ui-schedule/src/client/index.ts', "PANEL_ID = 'schedules'"],
  ]
  for (const [name, file, contains] of api) {
    const text = read(file)
    add(`api/${name}`, text !== null && text.includes(contains), text === null ? `missing ${file}` : `"${contains}"`)
  }
  for (const entry of HOST_CAPABILITIES.filter(item => item.bridge !== undefined)) {
    add(`bridge/${entry.id}`, typeof entry.bridge.service === 'string' && typeof entry.bridge.method === 'string' && Array.isArray(entry.bridge.args), `${entry.bridge.service}.${entry.bridge.method}(${entry.bridge.args.map(arg => JSON.stringify(arg)).join(', ')})`)
  }

  // 4. what Studio itself registers
  const studioFile = file => { try { return readFileSync(join(studio, file), 'utf8') } catch { return null } }
  for (const entry of HOST_CAPABILITIES.filter(item => item.registration !== undefined)) {
    const parts = entry.registration.map(part => ({ part, text: studioFile(part.file) }))
    add(`studio-registers/${entry.id}`, parts.every(({ part, text }) => text !== null && text.includes(part.contains)), parts.map(({ part }) => `${part.slot} in ${part.file}`).join(' + '))
  }
  // 5. the bundle's REAL entry (main.jsx) must wire the host bridge; the generated legacy.js apply() is never called by the bundle
  const entryText = studioFile('web/src/main.jsx')
  add('studio-entry/wires-host-bridge', entryText !== null && /import \{[^}]*wireHostBridge[^}]*\} from '\.\/studio\/hm\/host-bridge\.js'/.test(entryText) && entryText.includes('wireHostBridge(ctx, hostBridge())'), 'web/src/main.jsx apply() calls wireHostBridge(ctx, hostBridge())')
  return { root, scanned: found.length, distinct: seen.size, checks, ok: checks.every(check => check.ok) }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = findHostRoot()
  if (root === undefined) {
    console.error('audit-host-capabilities: no installed DSH host found (set --host-root or DSH_HOST_ROOT). The audit did NOT run; this is not a pass.')
    process.exit(2)
  }
  const report = await runAudit({ root })
  if (flag('json')) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(`host root: ${report.root}`)
    console.log(`host registrations scanned: ${report.scanned} (${report.distinct} distinct)`)
    for (const check of report.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.id}  ${check.detail}`)
    const failed = report.checks.filter(check => !check.ok)
    console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`)
    if (failed.length > 0) console.log(`FAILED:\n${failed.map(check => `  ${check.id}: ${check.detail}`).join('\n')}`)
  }
  process.exit(report.ok ? 0 : 1)
}
