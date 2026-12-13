// Adapters that let the legacy panel (client.js, plain React.createElement) use
// real shadcn/ui primitives without rewriting its markup.
//
// Every adapter keeps the legacy prop contract, so client.js can do:
//     const Sheet = UIKIT?.SheetDrawer ?? LegacySideDrawer
// and fall back safely when the kit is missing.
import * as React from 'react'
import { cn } from '../lib/utils.js'
// These five used to come from shadcn ui.jsx; they now all go through BoardUI (component source + adapter layer).
import { Button, Input, Textarea } from '../boardui/index'
import { Label } from '../components/base/input/label'
import { Badge } from '../components/base/badges/badge'
import { SegmentedControl as BoarduiSegmented, SegmentedControlItem as BoarduiSegmentedItem } from '../components/base/segmented-control/segmented-control'
import { Tooltip as BoarduiTooltip, TooltipTrigger as BoarduiTooltipTrigger } from '../components/base/tooltip/tooltip'
import { Meter as BoarduiMeter } from '../components/base/meter/meter'
import { ProgressBar as BoarduiProgressBar } from '../components/base/progress/progress'
import { Drawer as BoarduiDrawer } from '../boardui/drawer'
import { ConfirmDialog as BoarduiConfirmDialog } from '../boardui/dialog'


/* ------------------------------------------------------------------ Sheet ---
   Right-side editor drawer: same API as the legacy SideDrawer
   ({ title, hint, onClose, footer, children }) but backed by Radix Dialog, so
   it gets focus trapping, Esc handling, scroll lock and aria wiring for free. */
export function SheetDrawer({ title, hint, onClose, footer, children }) {
  // The drawer itself is replaced by our own react-aria Modal equivalent (see boardui/drawer.tsx):
  // Esc to close, focus trap and restore, and portal are all handled by react-aria; no manual keydown needed.
  return (
    <BoarduiDrawer title={title} hint={hint} onClose={onClose} footer={footer}>
      {children}
    </BoarduiDrawer>
  )
}

/* ------------------------------------------------------------- Tabs bar ---
   { items: [{ id, label }], value, onChange }  → shadcn Tabs (Radix) */
/* --------------------------------------------------------------- Tabs ----
   { items: [{ id, label, count?, hint? }], value, onChange } */

export { TabsBar } from './tabs-bar.jsx'

export function SegGroup({ value, onChange, options, className }) {
  // Official SegmentedControl: this is the right component for a "mutually exclusive button group";
  // the earlier PillTab has view-switching semantics and was the wrong choice.
  // The shell only adds tokens + utility classes: radius/border/background all come from BoardUI, no hand-written classes.
  return (
    <BoarduiSegmented
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const next = [...keys][0]
        if (next !== undefined && next !== null) onChange(String(next))
      }}
      className={cn('inline-flex rounded-lg border border-separator-border bg-background-secondary-default p-1', className)}
    >
      {options.map((opt) => (
        <BoarduiSegmentedItem key={opt.id} id={opt.id}>
          {opt.label}
        </BoarduiSegmentedItem>
      ))}
    </BoarduiSegmented>
  )
}

/* ------------------------------------------------------ tooltip wrapper --- */
export function Tip({ label, children }) {
  // Official Tooltip (TooltipTrigger + Tooltip): previously built on Radix Tooltip.
  // The react-aria trigger clones its child to attach events, so the child must be a single interactive node.
  if (!label) return children
  return (
    <BoarduiTooltipTrigger delay={260}>
      {children}
      <BoarduiTooltip>{label}</BoarduiTooltip>
    </BoarduiTooltipTrigger>
  )
}

/* ------------------------------------------------------------- progress --- */
/* This used to be a hand-built 8px bar on Radix Progress. BoardUI has two ready-made components:
   Meter (a quantity within a known range, with tone) and ProgressBar (a task advancing toward completion).
   The "this column is X%" bars on the board are **quantities** and need tone to express over/warn, so they use Meter —
   it is drawn on the same track as ProgressBar, so the look is consistent.
   Note: these two components only exist in the official registry (www.boardui.com/r/<name>.json),
   not in the public repo main — which is why we once wrongly concluded "BoardUI has no progress bar". */
const METER_TONE = { over: 'error', warn: 'warning' }

export function ProgressBar({ value, tone, className, size = 'md', label }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <BoarduiMeter
      aria-label={typeof label === 'string' && label !== '' ? label : 'progress'}
      value={pct}
      maxValue={100}
      size={size}
      tone={METER_TONE[tone] ?? 'accent'}
      className={className}
    />
  )
}

/** Use this when you need "task progress" semantics (role=progressbar); do not substitute Meter. */
export { BoarduiProgressBar as Progress }

export { Button, Input, Textarea, Label, Badge }


/* ----------------------------------------------------------------- dialogs ---
   Centered confirm / input dialog. The legacy panel used window.confirm and
   window.prompt, which drop the browser's own chrome into a shadcn-styled app.
   DialogBox keeps the same decision flow (resolve with true/false or text) but
   renders as a proper modal with focus trap, Esc and aria wiring. */
export function DialogBox({
  open,
  title,
  message,
  danger = false,
  okText = 'OK',
  cancelText = 'Cancel',
  input = false,
  value = '',
  placeholder = '',
  onChange,
  onOk,
  onCancel,
}) {
  // The dialog is replaced by our own react-aria Modal equivalent (see boardui/dialog.tsx):
  // Focus trap / Esc / focus restore are all left to react-aria; styling uses BoardUI tokens.
  return (
    <BoarduiConfirmDialog
      open={open === true}
      title={title}
      message={message}
      danger={danger}
      okText={okText}
      cancelText={cancelText}
      input={input}
      value={value}
      placeholder={placeholder}
      onChange={onChange}
      onOk={onOk}
      onCancel={onCancel}
    />
  )
}
