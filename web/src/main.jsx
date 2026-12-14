// Bundled entry point.
//
// This file is the "plugin factory": it exports build(require), wrapped by web/scripts/wrap-client.mjs into
// `window.__ModuleLoader__.load({ id, factory })`, matching the contract of the hand-written client.js.
//
// 2026-11-30: React / ReactDOM now come from the host module table (the factory require argument) and are no longer bundled.
// The host module table has react / react/jsx-runtime / react-dom / react-dom/client (readable in the dsh web boot
// ). Bundling them used to waste 340 kB (22.9% of the bundle). The cost is that we must share the host's single
// React instance — so these packages are declared external in vite.
import * as React from 'react'
import tailwindCss from './index.css?inline'
import { createStudio } from './legacy.js'
import { createBridge } from './bridge.jsx'
import { ShadcnLoginGate } from './components/login-gate.jsx'
import { SheetDrawer, SegGroup, TabsBar, Tip, ProgressBar, DialogBox } from './components/studio-ui.jsx'
import { Badge, Input, Textarea, Label } from './components/studio-ui.jsx'
import { Notification as BoarduiNotification } from './components/base/notification/notification'
import { Select as BoarduiSelect } from './boardui/index'
import { Toaster as BoarduiToaster, toast as boarduiToast } from './components/base/toast/toast'
import { portalRoot } from './lib/portal.js'
import { createHostBridge, hostBridge, wireHostBridge, wireInstalledBridge } from './studio/hm/host-bridge.js'
import { appRegistryShared } from './studio/hm/app-registry.js'
import { FALLBACK_PANEL_ID, NATIVE_PANELS, panelIdForRoute } from './studio/hm/native-panels.js'
import { createNativeIcon } from './studio/hm/native-icon.js'
import { RAIL_SERVICES } from './studio/hm/rail-mode.js'
import { createRailRuntime } from './studio/hm/rail-runtime.js'
import { createRailPluginPanelsStore } from './studio/hm/rail-plugin-panels.js'
import { railBrandComponents, railBrandInstall } from './studio/hm/rail-brand.js'
import { railScopeSeatComponent, railScopeSeatInstall } from './studio/hm/rail-scope-seat.js'
import { RailPinnedPanel } from './studio/hm/rail-flyout.js'
import { railBadges } from './studio/hm/fixtures.js'
import { HASH_PREFIX, parsePath } from './studio/hm/routes.js'

const STYLE_ID = 'dsh-studio-tw'

function injectStyles() {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = tailwindCss
  // Mounted at the end of body: legacy hand-written styles are injected on their own apply, same specificity resolves by document order,
  // so ours must come last for the token layer to win.
  ;(document.body ?? document.head).appendChild(style)
}
export default function build(require) {
    injectStyles()

    const hostReact = require('react')
    // The legacy panel keeps using the React copy it was written against; that
    // copy ships inside this bundle, so hooks have a dispatcher even though the
    // host renders the bridge with its own React.
    // Native <select> -> BoardUI Select: legacy still has h('select', {...}, option…)
    // usages (the work-item submission form); with this in place the whole site has no native dropdowns.
    const h = (type, props, ...children) => {
      if (type === 'select') {
        const options = []
        const collect = (nodes) => {
          React.Children.forEach(nodes, (child) => {
            if (!React.isValidElement(child)) return
            if (child.type === 'option') {
              options.push({ value: child.props.value ?? '', label: React.Children.toArray(child.props.children).join('') })
            } else if (child.type === 'optgroup') {
              collect(child.props.children)
            }
          })
        }
        collect(children)
        const { className, value, onChange, children: _children, ...restProps } = props ?? {}
        return React.createElement(BoarduiSelect, { ...restProps, className, options, value, onChange })
      }
      return React.createElement(type, props, ...children)
    }
    const studio = createStudio(React, h)
    // Hand the shadcn-based primitives to the legacy panel. It keeps its own
    // markup but swaps the high-traffic controls for the real components.
    const pushToast = (text, tone) => {
      const name = tone === 'error' ? 'error' : (tone === 'warn' || tone === 'warning') ? 'warning' : tone === 'info' ? 'info' : 'success'
      const fn = boarduiToast?.[name] ?? boarduiToast?.info ?? boarduiToast?.success
      if (typeof fn === 'function') fn(String(text))
    }
    const uiKit = { SegGroup, SheetDrawer, TabsBar, Tip, ProgressBar, DialogBox, Badge, Toaster: BoarduiToaster, portalRoot, pushToast, Input, Textarea, Label, Notification: BoarduiNotification }
    if (typeof studio.useUIKit === 'function') studio.useUIKit(uiKit)
    /* The Rail composition is the ONLY layout (D20 / D22): the pages are told that the rail is the navigation (`rail`) and are given the pinned Apps panel to draw inside their own
       region (`railLeftPanel`). The bridge for a page is always created for ONE host panel (`nativePanel`); the same pages serve the fallback rows when the sidebar swap is impossible. */
    const railPage = (panelId, rail) => createBridge(studio, hostReact, { pageProps: { loginGate: ShadcnLoginGate, ui: uiKit, nativePanel: panelId, rail, railLeftPanel: RailPinnedPanel } })

    return {
      inject: ['slots'],
      apply(ctx) {
        const disposers = []
        // Featured plugin ecosystem entry (same implementation as installFeatured in the legacy hand-written half):
        // when the full version is not installed, guide a one-click install of dsh-featured; when installed, step aside so there is no double tab.
        if (typeof studio.installFeatured === 'function') {
          try { disposers.push(studio.installFeatured(ctx)) } catch (error) {
            console.error('[dsh-studio] featured entry failed to register', error)
          }
        }
        /* The rail composition's fallback (and ONLY its fallback): the native composition's host rows, registered when the sidebar swap is impossible. The `main` keys already exist. */
        const registerNativeRows = () => {
          const badges = railBadges()
          for (const panel of NATIVE_PANELS) {
            const Icon = createNativeIcon(h, panel, badges[panel.rail] ?? 0)
            disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel.id, order: panel.order, label: () => panel.label }, Icon)))
          }
        }
        /* RAIL composition (the ONLY layout, D20 / D22). HeyMogul navigation is PRIMARY and FAR LEFT as a 64px icon rail; the host sidebar is SECONDARY, to its right. The rail is NOT a
           registration: the shipped `sidebar` entry's component is swapped for a wrapper that draws [our rail] + [the original, same props] (rail-mode.js / rail-runtime.js). Only the `main`
           keys are registered here (the pages and the route sync keep working); there are NO sidebar.panellist rows for the six. If the swap is impossible the host is left alone, one
           console.warn says why, and the native composition's rows are registered instead (registerNativeRows). */
        const railBridge = createHostBridge()
        disposers.push(wireHostBridge(ctx, railBridge, RAIL_SERVICES))
        /* Plugin-added host sidebar panels ("Plugin Market", ...): read from the host slots registry, so a row any plugin adds is moved off the host sidebar and under the rail's More menu. */
        const railLocale = (() => { try { return typeof ctx.get === 'function' ? ctx.get('locale') : null } catch { return null } })()
        const pluginPanels = createRailPluginPanelsStore({ slots: ctx.slots, locale: railLocale })
        const railStorage = (() => { try { return window.localStorage } catch { return null } })()
        /* ONE app registry for the browser: the rail draws its pins and More from it, and Apps → Installed pins / unpins through it (app-registry.js appRegistryShared). */
        const runtime = createRailRuntime({
          hostReact, ReactDOM: require('react-dom'), bridge: railBridge, win: window, doc: document, badges: railBadges(), pluginPanels, apps: appRegistryShared(railStorage),
          storage: railStorage,
          timers: { setTimeout: (run, ms) => window.setTimeout(run, ms), clearTimeout: id => window.clearTimeout(id) },
          warn: message => console.warn(message),
        })
        const railControl = { active: () => runtime.active(), subscribe: listener => runtime.subscribe(listener) }
        disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'studio' }, railPage(FALLBACK_PANEL_ID, railControl))))
        for (const panel of NATIVE_PANELS) {
          const Panel = railPage(panel.id, railControl)
          disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel.id }, Panel)))
        }
        /* The HeyMogul brand in the host sidebar's brand row (rail-brand.js): a SANCTIONED SHADOW of the host's brand seats `sidebar.brand.mark` / `sidebar.brand.name`, registered at priority -1 so it
           wins over the shipped occupant, in rail composition ONLY, and undone with the plugin (the DeepSeek brand returns). A refusal logs one console.warn and leaves the host's brand. If the sidebar
           swap turns out impossible (the fallback below) the brand goes too: without the rail the header keeps its own logo. */
        const { RailBrandMark, RailBrandName } = railBrandComponents({ hostReact })
        const brand = railBrandInstall({ slots: ctx.slots, Mark: RailBrandMark, Name: RailBrandName, warn: message => console.warn(message) })
        disposers.push(() => brand.dispose())
        /* The workspace + location pickers in the host Conversation header, so they are on the host's own Chat screen too (rail-scope-seat.js: the research, and why `conversation.header.leading`, the one
           seat drawn on every Conversation screen and occupied by nothing, is used; registered at the default priority, so it can never shadow an occupant; a refusal logs one warn and draws nothing). */
        const scopeSeat = railScopeSeatInstall({
          slots: ctx.slots, Component: railScopeSeatComponent({ hostReact, win: window, doc: document, storage: (() => { try { return window.localStorage } catch { return null } })() }), warn: message => console.warn(message),
        })
        disposers.push(() => scopeSeat.dispose())
        disposers.push(runtime.start({ slots: ctx.slots, onUnavailable: () => { brand.dispose(); scopeSeat.dispose(); registerNativeRows() } }))
        // Bridge to the host's own navigation (Plugins, Plugin Market, Automation tasks, conversation, new session). The services are optional,
        // wired the way the host's More menu wires pluginNavigation: a host without one leaves that control disabled, with its reason.
        disposers.push(wireHostBridge(ctx, hostBridge()))
        /* Apps → Installed reads the host's OWN registry through the same optional ctx.inject the host's Plugins pages use (remote.pluginInventory, remote.pluginManager) plus the slot registry's panels: read-only facades,
           no install / remove / enable / disable / update method is reachable from here. A host without a Remote leaves the service absent and the page says so. */
        disposers.push(wireInstalledBridge(ctx, hostBridge(), { slots: ctx.slots }))
        /* A reload resets the host to the Conversation (it has no address for a panel). A deep link (#hm:/w/…/projects/…) must still land on its destination, so select the
           matching panel once the host's layout service and the panel registration are up: a few bounded retries, never an open loop. */
        if (typeof window !== 'undefined' && String(window.location.hash).startsWith(HASH_PREFIX)) {
          const deepRoute = parsePath(window.location.hash)
          /* Chat is the host's own Conversation (reload already resets the host to it): selecting `hm-chat` would show a Studio scaffold instead of Chat. null = the Conversation. */
          const wanted = deepRoute.ok === true && deepRoute.surfaceId === 'chat' ? null : panelIdForRoute(deepRoute)
          let attempts = 0
          const timer = setInterval(() => {
            attempts += 1
            try { hostBridge().get('layout')?.selectPanel(wanted); clearInterval(timer) } catch { if (attempts >= 25) clearInterval(timer) }
          }, 200)
          disposers.push(() => clearInterval(timer))
        }
        const cleanup = () => { for (const dispose of disposers.splice(0).reverse()) dispose() }
        if (typeof ctx.effect === 'function') ctx.effect(() => cleanup)
        return cleanup
      },
      StudioPage: studio.StudioPage,
      StudioIcon: studio.StudioIcon,
    }
}

// BoardUI components imported as-is (to verify the compile path; import from here when replacing UI later)
import "./components/base/buttons/button";

// BoardUI adapter layer (wire up Button and other components here after importing them as-is)
import "./boardui/index";

// BoardUI components imported as-is (to verify the compile path)

import "./components/base/input/input";
import "./components/base/textarea/textarea";
import "./components/base/checkbox/checkbox";
