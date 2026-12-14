/* RAIL composition: which BODY the host column's workspace region shows (pure; no React, no window, no host objects).

   Owner model (their website): hovering a rail item PEEKS a flyout; CLICKING it PINS that destination's panel in the left column. For Chat the pinned panel is OUR Chat panel (Sessions | Roster,
   search, compose menu, Inbox / DMs / Channels) and it goes where the host's Workspaces / session browser is, under the column's own brand row and New Session row. The region is the host's
   `sidebar.workspaces` seat (the sidebar shell declares it, ui-workspace fills it). Its component is wrapped, feature-detected exactly like the `sidebar` entry (rail-mode.js railWorkspacesDetect /
   railCreateSwap), by a switcher that renders either the ORIGINAL (same props) or our panel. THIS file is the decision, so it is testable in plain Node:

     railColumnActive    the active destination, from the SAME source the rail uses for its highlighted item (rail-model.js railActiveId: the `#hm:` route, or the item a click chose)
     railColumnMode      what the host column is: 'column' (desktop, expanded) | 'collapsed' (the rail alone is on screen) | 'drawer' (phone: the host's own drawer, our bottom bar)
     railWorkspacesDescribe   { body: 'ours' | 'original', reason } for a (swap, destination, mode, wide) combination

   Only Chat has a column panel. Every other destination (command, projects, processes, team, apps) shows the ORIGINAL. A collapsed column, a drawer, a rail-width (`wide: false`) render and an
   unavailable swap all show the ORIGINAL too: nothing of ours is ever drawn where the host did not give us the room. */

import { railActiveId, railOverrideFor } from './rail-model.js'
import { panelById } from './native-panels.js'
import { parsePath } from './routes.js'

/** The one destination whose panel lives in the column (the rail id of the Chat item). */
export const RAIL_COLUMN_DESTINATION = 'chat'
/** The two bodies the switcher can render. */
export const RAIL_COLUMN_BODIES = Object.freeze({ ours: 'ours', original: 'original' })

/**
 * The active rail destination (a rail id such as 'chat', or '' when the address belongs to no destination): `railActiveId` over the parsed `#hm:` hash and the override a click left at
 * that very address. This is, argument for argument, what the wrapper computes for the rail's highlighted item, so the column and the rail can never disagree.
 */
export function railColumnActive({ hash = '', chosen = null } = {}) {
  const id = railActiveId({ route: parsePath(hash), override: railOverrideFor(chosen, hash) })
  return panelById(id)?.rail ?? ''
}

/** What the host column is right now, from the sidebar shell's own props. A drawer wins over collapsed (a phone's drawer keeps wide content mounted). */
export function railColumnMode({ collapsed = false, drawer = false } = {}) {
  if (drawer === true) return 'drawer'
  return collapsed === true ? 'collapsed' : 'column'
}

/** Which body the workspace region shows, and why. `swap` is the swap controller's status ('installed' is the only one that draws ours); `mode` is railColumnMode, 'unknown' until the wrapper reported. */
export function railWorkspacesDescribe({ swap = 'installed', destination = '', mode = 'unknown', wide = false } = {}) {
  const original = reason => ({ body: RAIL_COLUMN_BODIES.original, reason })
  if (swap !== 'installed') return original('swap-unavailable')
  if (mode === 'drawer') return original('drawer')
  if (mode === 'collapsed') return original('collapsed')
  if (mode !== 'column') return original('column-unknown')
  if (wide !== true) return original('rail-width')
  if (destination !== RAIL_COLUMN_DESTINATION) return original(destination === '' ? 'no-destination' : `destination-${destination}`)
  return { body: RAIL_COLUMN_BODIES.ours, reason: 'pinned-chat' }
}
