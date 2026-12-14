// SYNTHETIC DSH host registry for Apps → Installed (P03A). A deterministic stand-in for what `pluginInventory/list`, `pluginManager/listBundles` and the slot registry report, with the lifecycle
// operations the HOST owns (install, activate, deactivate, remove) so the install / activate / pin / disable / reactivate matrix can be exercised with NO real install, provider, marketplace or network call.
// Every operation is gated by a permission policy the host (not the page) owns, and `effects` records every external effect: it must stay empty.
import { STUDIO_PACKAGE } from '../../web/src/studio/hm/host-capabilities.js'

const bundleOf = (name, extra = {}) => ({
  name, official: false, availability: 'profile', version: '1.0.0', description: '', enabled: false, installed: true, source: `link:/synthetic/${name}`, optional: false, removable: true,
  rows: [{ rowId: `${name}-row`, moduleName: name, entryId: `entry-${name}` }], overrides: [], ...extra,
})

/** @param permit (operation, name) => boolean — the host's own permission / confirmation decision. */
export function createSyntheticHost({ permit = () => true } = {}) {
  const profile = new Map()
  const canonical = new Map([['card-1', { id: 'card-1', title: 'A canonical card', version: 1 }], ['doc-1', { id: 'doc-1', hash: 'sha256:aa', version: 'v1' }]])
  const effects = []
  const registrations = []
  const failed = new Set()
  const panelOf = new Map() // bundle name -> { id, label }
  const record = (kind, name) => registrations.push({ kind, name })

  /* A bundle that declares a panel declares it as one of its patch rows (`rowId` = the panel id): the host's own correlation between a bundle and what it contributes. */
  const withPanel = (bundle, panel) => (panel === undefined ? bundle : { ...bundle, rows: [...bundle.rows, { rowId: panel.id, moduleName: bundle.name, entryId: `entry-${panel.id}` }] })
  const seed = (bundle, { panel } = {}) => { profile.set(bundle.name, withPanel(bundle, panel)); if (panel !== undefined) panelOf.set(bundle.name, panel); return bundle }
  seed(bundleOf(STUDIO_PACKAGE, { version: '0.9.0-synthetic', enabled: true, source: 'link:/synthetic/dsh-studio', rows: [{ rowId: 'studio', moduleName: STUDIO_PACKAGE, entryId: 'entry-studio' }], removable: false }))
  seed(bundleOf('@deepseek-ai/dsh-web-app', { availability: 'installation', official: true, enabled: true, installed: false, source: undefined, version: '2.1.0', removable: false, rows: [{ rowId: 'web-app', moduleName: '@deepseek-ai/dsh-web-app', entryId: 'entry-web-app' }], meta: { title: { en: 'DSH Web App' }, description: { en: 'The host web application.' } } }))

  const host = {
    effects, registrations, canonical,
    /** A real third-party bundle already in the profile (enabled, running). */
    seedThirdParty: (name, options = {}) => seed(bundleOf(name, { enabled: true, ...options.bundle }), options),
    /** A discoverable bundle that is NOT installed (the host's on-demand catalog). */
    seedCatalog: (name, version = '3.0.0') => seed(bundleOf(name, { availability: 'missing', installed: false, enabled: false, official: true, source: undefined, version: undefined, installTarget: { spec: `${name}@${version}`, version }, rows: [] })),
    seedHidden: name => seed(bundleOf(name, { availability: 'installation', installed: false, enabled: false, listedByDefault: false })),
    fail: name => failed.add(name),
    unfail: name => failed.delete(name),

    /** Host install. A denial changes nothing. A repeat of an installed bundle is refused as "already installed" (idempotent). `activate: false` is the safe default: installing is not activating. */
    install(name, { activate = false, panel, version = '1.0.0' } = {}) {
      if (permit('install', name) !== true) return { ok: false, reason: 'denied' }
      if (profile.get(name)?.installed === true) return { ok: false, reason: 'already-installed' }
      profile.set(name, withPanel(bundleOf(name, { version, enabled: activate, availability: 'profile' }), panel))
      if (panel !== undefined) panelOf.set(name, panel)
      record('install', name)
      return { ok: true, reason: '' }
    },
    activate(name) {
      const bundle = profile.get(name)
      if (bundle === undefined || bundle.installed !== true) return { ok: false, reason: 'not-installed' }
      if (permit('activate', name) !== true) return { ok: false, reason: 'denied' }
      if (bundle.enabled === true) return { ok: true, reason: 'already-active' }
      profile.set(name, { ...bundle, enabled: true }); record('activate', name)
      return { ok: true, reason: '' }
    },
    deactivate(name) {
      const bundle = profile.get(name)
      if (bundle === undefined || bundle.installed !== true) return { ok: false, reason: 'not-installed' }
      if (permit('deactivate', name) !== true) return { ok: false, reason: 'denied' }
      profile.set(name, { ...bundle, enabled: false }); record('deactivate', name)
      return { ok: true, reason: '' }
    },
    remove(name) {
      const bundle = profile.get(name)
      if (bundle === undefined || bundle.removable !== true) return { ok: false, reason: 'not-removable' }
      if (permit('remove', name) !== true) return { ok: false, reason: 'denied' }
      profile.delete(name); panelOf.delete(name); record('remove', name)
      return { ok: true, reason: '' }
    },

    bundles: () => [...profile.values()].map(bundle => ({ ...bundle, ...(failed.has(bundle.name) && bundle.enabled ? { error: { code: 'load-failed', message: 'The synthetic bundle failed to load.' } } : {}) })),
    inventoryEntries: () => [...profile.values()].filter(bundle => bundle.installed || bundle.availability === 'installation').flatMap(bundle => bundle.rows.map(row => ({
      entryId: row.entryId, moduleName: row.moduleName, enabled: bundle.enabled === true, fiberPhase: bundle.enabled !== true ? null : failed.has(bundle.name) ? 'failed' : 'active',
      ...(failed.has(bundle.name) && bundle.enabled ? { diagnostic: 'Synthetic startup failure.' } : {}),
    }))),
    /** The host's slot registry: its own rows, and the panel of every ENABLED bundle that declares one. A disabled bundle contributes nothing. */
    panels: () => [{ id: 'plugins', label: 'Plugins', order: 0 }, { id: 'schedules', label: 'Automation tasks', order: 10 },
      ...[...profile.values()].filter(bundle => bundle.enabled === true && !failed.has(bundle.name) && panelOf.has(bundle.name)).map(bundle => ({ ...panelOf.get(bundle.name), order: 20 }))],
    /** Remote-shaped services for the bridge. `reply` lets a test make one answer fail. */
    services({ reply = {} } = {}) {
      return {
        pluginInventory: Object.freeze({ list: async () => (reply.inventory !== undefined ? reply.inventory : { ok: true, value: { managementAvailable: true, entries: host.inventoryEntries() } }) }),
        pluginManager: Object.freeze({ listBundles: async () => (reply.bundles !== undefined ? reply.bundles : { ok: true, value: host.bundles() }) }),
        hostPanels: Object.freeze({ list: () => host.panels(), subscribe: () => () => {} }),
      }
    },
  }
  return host
}
