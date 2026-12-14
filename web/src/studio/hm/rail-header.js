/* The HeyMogul header in RAIL composition (?hmNav=rail), as PURE decisions (no React, no window): what the header drops or shortens so the workspace and location pickers keep room.

   Why a separate module: the shell / native compositions keep shell-model.js's headerModel and syntheticBadgeText exactly as they were; only a shell told `railMode === true`
   reads these. In rail composition the page region is already narrower than the window (64px rail + host sidebar), so the old thresholds crowded the pickers ("HeyM…").
   Widths are the SHELL'S OWN width (its box, not the window), like shell-model.js. */

import { SYNTHETIC_FULL, SYNTHETIC_SHORT } from './shell-model.js'

/** Below this shell width the "HeyMogul!" wordmark beside the logo is dropped (kept for screen readers). Owner brief. */
export const RAIL_WORDMARK_MIN = 1500
/** Full synthetic sentence needs this much shell width while the right workbench is CLOSED (the sentence is ~330px; the pickers come first). */
export const RAIL_BADGE_FULL_MIN = 1500
/** The right workbench adds its toggle + tab-count badge to the header and a 380px column beside the page: the sentence needs that much more before it fits. */
export const RAIL_WORKBENCH_EXTRA = 380
/** The workspace tier chip ("Internal") sits inside the workspace picker; it waits for room too, so the name is what stays readable. */
export const RAIL_TIER_MIN = 1300
/** Picker width limits: each takes an equal share of what the header leaves, never below `min` (name + chevron) and never above `max`. */
export const RAIL_PICKER_MIN = 150
export const RAIL_PICKER_MAX = 340

const finite = width => (Number.isFinite(Number(width)) && width !== null && width !== '' ? Number(width) : undefined)

/** What the rail-composition header draws at this width / layout. An unmeasured width is the wide desktop (like the shell's own default). */
export function railHeaderModel(width, layout, { workbenchOpen = false, hasExtras = false } = {}) {
  const measured = finite(width)
  const desktop = layout === 'desktop'
  const at = min => desktop && (measured === undefined || measured >= min)
  const fullMin = RAIL_BADGE_FULL_MIN + (workbenchOpen === true ? RAIL_WORKBENCH_EXTRA : 0) + (hasExtras === true ? 100 : 0)
  return {
    wordmark: at(RAIL_WORDMARK_MIN),
    workspaceTier: at(RAIL_TIER_MIN),
    paletteLabel: desktop && (measured === undefined || measured >= 900),
    badgeFull: at(fullMin),
    badgeFullMin: fullMin,
    /** The "Host panel" header control: never in rail composition (the host's own toggle by its logo, and the rail's toggle while collapsed, already do that). */
    hostPanelControl: false,
    pickerMin: RAIL_PICKER_MIN,
    pickerMax: RAIL_PICKER_MAX,
  }
}

/** The synthetic-data badge in rail composition: same two texts as shell-model.js, shortened earlier. `sentence` is always the full text (aria-label / title). */
export function railSyntheticBadge(width, layout, options = {}) {
  const full = railHeaderModel(width, layout, options).badgeFull
  return { text: full ? SYNTHETIC_FULL : SYNTHETIC_SHORT, sentence: SYNTHETIC_FULL, full }
}

/** Tailwind classes for the two pickers' wrappers: they SHARE the remaining space equally (`flex-1 basis-0`), with a floor so a name keeps ≥ ~15 characters. */
/* LITERAL classes (Tailwind only generates what it can read in the source); a test pins them to RAIL_PICKER_MIN / RAIL_PICKER_MAX. */
export const railPickerWrapperClass = 'relative min-w-[150px] max-w-[340px] flex-[1_1_0%]'
/** The floor of the container around "[logo] [workspace] / [location]" (LITERAL, Tailwind reads the source): the pickers' two floors plus the separator and gaps, instead of the shell's fixed 480px that pushed the right cluster to wrap. */
export const railPickerRowClass = 'min-w-[360px]'

/**
 * Where the HeyMogul brand (the "HM" square + "HeyMogul!") is drawn in rail composition, as a pure rule. `brandLive`: the brand really sits in the host sidebar's brand row (railBrandStore);
 * `hostState`: 'expanded' | 'collapsed' | 'unknown' (host-panel.js hostPanelState, from where the shell's own box starts); `mobile`: the shell's mobile layout.
 *   'default'  the header draws its brand() exactly as in the native composition (HM square, the wordmark by the usual width rule)
 *   'none'     the header draws no brand: the host sidebar's brand row, which is on screen, carries it
 *   'brand'    the header draws the HM square AND the name: the host sidebar is collapsed, its brand row is not on screen, and the brand must not disappear
 * Not rail composition, a phone layout, or a brand that is not live (refused / not registered yet): 'default'. An unmeasured host state is treated as open (the usual state: no flash of a second brand).
 */
export function railHeaderBrand({ railMode = false, brandLive = false, hostState = 'unknown', mobile = false } = {}) {
  if (railMode !== true || mobile === true || brandLive !== true) return 'default'
  return hostState === 'collapsed' ? 'brand' : 'none'
}

/**
 * Which header controls exist, by layout, in rail composition (owner changes 2026-12-13). On a DESKTOP layout the account avatar lives at the bottom of the rail, the search / ⌘K button is gone (the
 * keyboard shortcut is the page's and is untouched) and the "Synthetic prototype" badge is gone (decision D17: its sentence stays in the account menu footer and in every page's own notice). On the MOBILE
 * layout there is no rail avatar and no bottom of a rail, so the header keeps all three, as before. The "Host panel" control is never drawn in rail composition.
 */
export function railHeaderParts({ layout = 'desktop' } = {}) {
  const mobile = layout === 'mobile'
  return { account: mobile, palette: mobile, badge: mobile, hostPanel: false }
}
