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
        disposers.push(ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: 'studio' }, StudioBridge,
        )))
        disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: 'studio', order: 12, label: () => 'Studio' }, studio.StudioIcon,
        )))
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
