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
import { createHostBridge, hostBridge, wireHostBridge } from './studio/hm/host-bridge.js'
import { FALLBACK_PANEL_ID, NATIVE_PANELS, panelById, panelIdForRoute, resolveNavMode } from './studio/hm/native-panels.js'
import { HM_DRAWER_TABS, HM_INSPECTOR_KIND, HM_SESSION_SERVICES, HM_SESSION_VIEWS, createHmViewRequests, hmIsSessionMode } from './studio/hm/session-mode.js'
import { createSessionEnv, createSessionRuntime, hmWhenServices } from './studio/hm/session-runtime.js'
import { createInspectorTab, createPlaceholderTab, createSessionRowPanel, createSessionView, hmSwitchPanelFor } from './studio/hm/session-views.js'
import { createNativeIcon } from './studio/hm/native-icon.js'
import { RAIL_SERVICES, hmIsRailMode } from './studio/hm/rail-mode.js'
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
    const StudioBridge = createBridge(studio, hostReact, { pageProps: { loginGate: ShadcnLoginGate, ui: uiKit } })
    /* Host-native composition (opt-in: ?hmNav=native, remembered). The host's sidebar rows ARE the HeyMogul navigation, so each destination is a HOST PANEL (one row + one
       `main` panel) instead of a rail drawn inside one big panel. The Studio panel stays registered WITHOUT a row for destinations that have no row (Automation, Sites,
       Knowledge, Workspace Settings). The default (no flag) is the reference P01 shell, unchanged. */
    /* The owner chose the Rail composition (2026-12-13). The opt-in Session composition keeps its source (session-*.js) but is shelved from the bundle: the constant makes
       the branch statically dead, so rollup tree-shakes its modules out of client.js (about 13 kB). Flip it to false to bring `?hmNav=session` back. */
    const HM_SESSION_SHELVED = true
    const navMode = (() => {
      try { return resolveNavMode({ search: window.location.search, storage: window.localStorage }) } catch { return 'shell' }
    })()
    const nativeBridge = panelId => createBridge(studio, hostReact, { pageProps: { loginGate: ShadcnLoginGate, ui: uiKit, nativePanel: panelId } })
    // Rail composition (?hmNav=rail): the same pages, told that the rail is the navigation (`rail`) and given the pinned Apps panel to draw inside their own region (`railLeftPanel`).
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
        if (!HM_SESSION_SHELVED && hmIsSessionMode(navMode)) {
          /* SESSION composition (opt-in: ?hmNav=session, remembered). The six destinations are `conversation.view` entries (tabs) of ONE dedicated host Session, so the HOST right
             drawer and its toggle sit beside the page. Registered ONLY in list / keyed seats (conversation.view, sidebar.panellist, main, sidebar.right.pane.tab) and the two
             services' own registries (uiConversation.views, sidebarRightTabs); never in a single-occupant seat (sidebar, conversation.session.header.corner, rightbar,
             shell.leading, sidebar.workspaces, sidebar.brand.*, sidebar.settings). Nothing is ever sent to a model. */
          const badges = railBadges()
          const sessionServices = createHostBridge()
          disposers.push(wireHostBridge(ctx, sessionServices, HM_SESSION_SERVICES))
          const requests = createHmViewRequests()
          const store = (() => { try { return window.localStorage } catch { return null } })()
          const runtime = createSessionRuntime({
            bridge: sessionServices, storage: store, requests, doc: document,
            timers: { setTimeout: (run, ms) => window.setTimeout(run, ms), clearTimeout: id => window.clearTimeout(id) },
          })
          const env = createSessionEnv({ win: window, storage: store, fetchImpl: (...args) => window.fetch(...args) })
          disposers.push(hmWhenServices(sessionServices, ['uiConversation'], () => runtime.registerViews()))
          disposers.push(hmWhenServices(sessionServices, ['sidebarRightTabs'], () => runtime.registerDrawerTabs()))
          disposers.push(hmWhenServices(sessionServices, ['sessions', 'conversation', 'uiConversation'], () => runtime.reactivate()))
          for (const view of HM_SESSION_VIEWS) {
            const holder = { openView: null }
            const Page = createBridge(studio, hostReact, { pageProps: { loginGate: ShadcnLoginGate, ui: uiKit, nativePanel: view.panelId, switchPanel: hmSwitchPanelFor(holder), workbench: { open: () => runtime.openWorkbench() } } })
            const View = createSessionView({ hostReact, Bridge: Page, view, runtime, requests, holder })
            disposers.push(ctx.slots.inject('conversation.view', () => ctx.slots.register({ name: 'conversation.view', id: view.id, order: view.order, label: view.label }, View)))
          }
          for (const panel of NATIVE_PANELS) {
            const Panel = createSessionRowPanel({ hostReact, panel, runtime })
            const Icon = createNativeIcon(h, panel, badges[panel.rail] ?? 0)
            disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel.id }, Panel)))
            disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel.id, order: panel.order, label: () => panel.label }, Icon)))
          }
          for (const tab of HM_DRAWER_TABS) {
            const Body = tab.kind === HM_INSPECTOR_KIND ? createInspectorTab({ hostReact, env }) : createPlaceholderTab({ hostReact, kind: tab.kind })
            disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: tab.id }, Body)))
          }
          /* A cold deep link (#hm:/w/…/projects/…) lands on its destination: open the Session on that view once the services are up (a reload otherwise shows whatever Session the host restored). */
          if (typeof window !== 'undefined' && String(window.location.hash).startsWith(HASH_PREFIX)) {
            const wanted = panelById(panelIdForRoute(parsePath(window.location.hash)))
            if (wanted !== undefined) disposers.push(hmWhenServices(sessionServices, ['layout', 'uiWorkspace', 'sessions', 'uiConversation'], () => { void runtime.openDestination(wanted.id).catch(() => {}) }))
          }
        } else if (hmIsRailMode(navMode)) {
          /* RAIL composition (opt-in: ?hmNav=rail, remembered). HeyMogul navigation is PRIMARY and FAR LEFT as a 64px icon rail; the host sidebar is SECONDARY, to its right. The rail is NOT a
             registration: the shipped `sidebar` entry's component is swapped for a wrapper that draws [our rail] + [the original, same props] (rail-mode.js / rail-runtime.js). Only the `main`
             keys are registered here (the pages and the route sync keep working); there are NO sidebar.panellist rows for the six. If the swap is impossible the host is left alone, one
             console.warn says why, and the native composition's rows are registered instead (registerNativeRows). */
          const railBridge = createHostBridge()
          disposers.push(wireHostBridge(ctx, railBridge, RAIL_SERVICES))
          /* Plugin-added host sidebar panels ("Plugin Market", ...): read from the host slots registry, so a row any plugin adds is moved off the host sidebar and under the rail's More menu. */
          const railLocale = (() => { try { return typeof ctx.get === 'function' ? ctx.get('locale') : null } catch { return null } })()
          const pluginPanels = createRailPluginPanelsStore({ slots: ctx.slots, locale: railLocale })
          const runtime = createRailRuntime({
            hostReact, ReactDOM: require('react-dom'), bridge: railBridge, win: window, doc: document, badges: railBadges(), pluginPanels,
            storage: (() => { try { return window.localStorage } catch { return null } })(),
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
        } else if (navMode === 'native') {
          const badges = railBadges()
          disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'studio' }, nativeBridge(FALLBACK_PANEL_ID))))
          for (const panel of NATIVE_PANELS) {
            const Panel = nativeBridge(panel.id)
            const Icon = createNativeIcon(h, panel, badges[panel.rail] ?? 0)
            disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel.id }, Panel)))
            disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel.id, order: panel.order, label: () => panel.label }, Icon)))
          }
        } else {
          disposers.push(ctx.slots.inject('main', () => ctx.slots.register(
            { name: 'main', key: 'studio' }, StudioBridge,
          )))
          disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
            { name: 'sidebar.panellist', id: 'studio', order: 12, label: () => 'Studio' }, studio.StudioIcon,
          )))
        }
        // Bridge to the host's own navigation (Plugins, Plugin Market, Automation tasks, conversation, new session). The services are optional,
        // wired the way the host's More menu wires pluginNavigation: a host without one leaves that control disabled, with its reason.
        disposers.push(wireHostBridge(ctx, hostBridge()))
        /* A reload resets the host to the Conversation (it has no address for a panel). A deep link (#hm:/w/…/projects/…) must still land on its destination, so select the
           matching panel once the host's layout service and the panel registration are up: a few bounded retries, never an open loop. */
        if (navMode === 'native' && typeof window !== 'undefined' && String(window.location.hash).startsWith(HASH_PREFIX)) {
          const wanted = panelIdForRoute(parsePath(window.location.hash))
          let attempts = 0
          const timer = setInterval(() => {
            attempts += 1
            try { hostBridge().get('layout')?.selectPanel(wanted); clearInterval(timer) } catch { if (attempts >= 25) clearInterval(timer) }
          }, 200)
          disposers.push(() => clearInterval(timer))
        }
        /* The same deep-link selection for the rail composition (its `main` keys exist; the rail is not a panel row). */
        if (hmIsRailMode(navMode) && typeof window !== 'undefined' && String(window.location.hash).startsWith(HASH_PREFIX)) {
          const wanted = panelIdForRoute(parsePath(window.location.hash))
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
