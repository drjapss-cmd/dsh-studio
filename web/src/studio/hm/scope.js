/* The ONE demo navigation / scope configuration.

   Synthetic account, workspace and location values for the single-tenant HeyMogul demonstration. These are FIXTURES, not authorization:
   nothing in this file grants access to anything, and a production implementation must derive and enforce scope server-side on its own.

   Pure data + pure helpers (no React, no BoardUI), so Node tests and the shell share exactly one definition. */

export const DEMO_SCOPE_NOTICE = 'Synthetic demo scope: a fixture, not authorization.'

export const DEMO_USER = Object.freeze({ id: 'user-dj', name: 'Dr J', initials: 'DJ', email: 'drj@example.test', note: 'Internal (No Billing)' })

export const DEMO_WORKSPACES = Object.freeze([
  Object.freeze({
    id: 'ws-heymogul', slug: 'heymogul', shortName: 'HeyMogul', name: 'HeyMogul Inc.', tier: 'Internal',
    locations: Object.freeze([
      Object.freeze({ id: 'loc-qa-sandbox', slug: 'qa-sandbox', name: 'QA Business type Sandbox', code: 'QA' }),
      Object.freeze({ id: 'loc-runtime-lab', slug: 'runtime-lab', name: 'Agent Runtime Lab', code: 'LAB' }),
    ]),
  }),
  Object.freeze({
    id: 'ws-factory', slug: 'mogul-factory', shortName: 'Factory', name: 'Mogul OS Factory', tier: 'Internal',
    locations: Object.freeze([
      Object.freeze({ id: 'loc-factory-hq', slug: 'factory-hq', name: 'Factory HQ', code: 'HQ' }),
    ]),
  }),
])

export const DEFAULT_SCOPE = Object.freeze({ workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' })

export const findWorkspace = id => DEMO_WORKSPACES.find(entry => entry.id === id)

export function findLocation(workspaceId, locationId) {
  return findWorkspace(workspaceId)?.locations.find(entry => entry.id === locationId)
}

/** True when the pair names a workspace and one of ITS locations. Unknown pairs are an explicit "unknown scope" state, never silently defaulted. */
export function isKnownScope(workspaceId, locationId) {
  return findLocation(workspaceId, locationId) !== undefined
}

/** The first location of a workspace, for "switch workspace" (a workspace never keeps another workspace's location). */
export function firstLocationOf(workspaceId) {
  return findWorkspace(workspaceId)?.locations[0]
}

/** Header labels for a scope: { workspace, location, badge, summary }. */
export function scopeLabels(workspaceId, locationId) {
  const workspace = findWorkspace(workspaceId)
  const location = findLocation(workspaceId, locationId)
  if (workspace === undefined || location === undefined) {
    return { known: false, workspace: 'Unknown workspace', location: 'Unknown location', badge: 'unknown', summary: 'Unknown scope' }
  }
  return { known: true, workspace: workspace.name, location: location.name, badge: location.code, summary: `${workspace.name} · ${location.name}` }
}
