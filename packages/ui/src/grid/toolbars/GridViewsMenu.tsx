'use client'

/**
 * GDS / PES.2 — the VIEWS menu: presets the product ships with, and views the operator saved.
 *
 * EXTRACTED, not rewritten. This is `app/products/next/GridViewsMenu.tsx` moved into the design
 * system unchanged in behaviour, plus a presets section. It was always generic — it takes a
 * `GridStateApi<TPage>` and nothing page-shaped — and every rebuilt surface needs it, so a copy per
 * lane was the fork the DS rules exist to prevent. The /products/next file is now a re-export.
 *
 * Two kinds of thing in one menu, on purpose:
 *   PRESETS  declared in code, same for everyone, cannot be deleted — "All attributes", "Pricing"
 *   VIEWS    the operator's own, on the server, named, default-able
 * An operator does not distinguish them ("show me pricing"), so the menu does not make them, beyond
 * a separator and the fact that only a saved view can be renamed, duplicated, updated or deleted.
 *
 * 2026-09-04 (design V.4/V.9): the menu manages views as a first-class object — New view… (opens
 * the sheet's builder, which is its Customise dialog), Save as view…, Update, Rename…, Duplicate…,
 * Make default / Clear default, Delete with a confirm — and a saved view can carry a NOTE from the
 * surface (the columns it names that this product type lacks). The anchored popover hosts each small conversation while the Views trigger keeps its place.
 *
 * SHEET-VIEWS P2 (Owner-approved 2026-09-26) — TEAM views and product-type defaults. My views come first,
 * then, after a rule, the views teammates shared ("Shared by <name>" under each). A teammate's view can be
 * applied and duplicated, never changed: its only verb is "Duplicate…". My own view gains "Share with
 * team" / "Stop sharing" and, when the surface names a product type, "Make default for <Type> products".
 * Both verbs appear only when the caller's views API offers them, so every other caller is unchanged.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePopoverPosition } from '../../components/usePopoverPosition'
import { useClickAway } from '../../components/useClickAway'
import { AlertTriangle, ChevronDown } from 'lucide-react'

import { Button, Input } from '../../primitives'
import { Menu, useToast, type MenuItemDef } from '../../components'

import type { GridStateApi } from '../hooks/useGridState'
import type { SavedGridView } from '../hooks/useGridViews'
import { isColumnsViewPayload } from '../views/viewPayload'
import type { GridViewPreset } from '../views/presets'
import { opensDark } from '../../lib/opens-dark'

export interface GridViewsMenuProps<TPage> {
  views: Pick<GridStateApi<TPage>, 'views' | 'activeId' | 'save' | 'apply' | 'remove' | 'rename' | 'duplicate' | 'setDefault' | 'clearDefault'>
    & Partial<Pick<GridStateApi<TPage>, 'setShared' | 'setTypeDefault'>>
  /** The product type on screen — `code` as stored (`OUTERWEAR`), `label` as read. Enables the type-default verb. */
  productType?: { code: string; label: string } | null
  /** Named column sets this surface ships with. Omit for a surface that has none. */
  presets?: readonly GridViewPreset[]
  /** The preset currently applied, if any — shown ticked, and named on the trigger. */
  activePresetId?: string | null
  onApplyPreset?: (preset: GridViewPreset) => void
  /** Trigger label when nothing is applied — a sheet passes "Custom (23)" for an unsaved arrangement. */
  emptyLabel?: string
  /** Append each preset's / columns view's column count to its label. A sheet turns this on. */
  showCounts?: boolean
  /** Opens the surface's view BUILDER. When given, "New view…" appears. */
  onNewView?: () => void
  /**
   * Save what is on screen as a new view. A sheet passes a columns-view writer (schema 2); a grid
   * that saves AG state omits it and gets `views.save(name)` (schema 1).
   */
  onSaveCurrent?: (name: string) => Promise<unknown>
  /** Overwrite the active saved view with what is on screen. Same default as above. */
  onUpdateCurrent?: (view: SavedGridView<TPage>) => Promise<unknown>
  /** A note under a saved view — e.g. the columns it names that this product type lacks. */
  describeView?: (view: SavedGridView<TPage>) => { note?: ReactNode; title?: string } | null
  /** The count `showCounts` prints for a saved view. Default: its stored keys. A rule view counts what its rules add here too. */
  viewColumnCount?: (view: SavedGridView<TPage>) => number | null
  /**
   * `minimal` (CH.1, the studio sheets, Owner 2026-09-05): pick · save · update · default · delete.
   * No "New view…", no Rename…, no Duplicate… — machinery a one-operator sheet does not need.
   * Opt-in; every other caller keeps `full` and is byte-identical on screen.
   */
  manage?: 'full' | 'minimal'
  /** Which presets appear as ITEMS. The trigger label still resolves against every preset given. */
  presetInMenu?: (preset: GridViewPreset) => boolean
  /**
   * TOOLBAR REBUILD (2026-09-27) — the studio sheet's "Columns" menu. All optional; every other caller is unchanged.
   *  - `triggerLabel` replaces the computed trigger text ("Columns: All attributes · 215").
   *  - `headings` names the sections ("Built-in views", "My views", "Team views", the active view's own verbs)
   *    instead of separating them with bare rules.
   *  - `afterPresets` are items right after the built-in views (the sheet's "My layout").
   *  - `endItems` close the menu ("Customise columns…").
   */
  triggerLabel?: ReactNode
  triggerAriaLabel?: string
  headings?: boolean
  afterPresets?: readonly MenuItemDef[]
  endItems?: readonly MenuItemDef[]
  /**
   * The person may not save or change views (Outbound v2, board O02c: saving needs 'Edit products'): every verb that
   * writes — New view…, Save as view…, Update, Rename…, Duplicate…, the defaults, sharing, Delete… — stays in the menu,
   * held with this reason as its second line. The views still apply. Left out, nothing changes.
   */
  heldReason?: string | null
}

/** The menu's verbs that write a view (held as one by `heldReason`). */
const WRITE_VERBS = new Set(['new', 'save-new', 'update', 'rename', 'duplicate', 'default', 'type-default', 'share', 'delete'])

/** Every writing verb held with `reason` (no action, the reason under its label); other items as they are. */
export function heldViewVerbs(items: readonly MenuItemDef[], reason: string | null | undefined): MenuItemDef[] {
  if (!reason) return [...items]
  return items.map((item) => (WRITE_VERBS.has(item.id) ? { ...item, disabled: true, description: reason, onSelect: undefined } : item))
}

/**
 * 🔴 A DS component must not take a host's page down because an OPTIONAL provider is absent.
 *
 * The primary fix is upstream: `GridSheet` / `GridCard` / `GridPanel` now mount the DS
 * `ToastProvider` themselves (`hosts/GridToastBoundary.tsx`, ruling #22), so a grid-hosted menu
 * always has one. This is the belt to that pair of braces — it covers a menu mounted OUTSIDE a
 * grid host, which nothing prevents, and which used to white-screen the page.
 *
 * Why the try/catch is sound: `useToast` calls `useContext` and only then throws, so the single
 * hook involved has already run by the time the error is raised. Hook ORDER is therefore identical
 * on every render, which is the thing that would make this unsafe.
 *
 * 🔴 It does NOT swallow the notification. Ruling #22's hard constraint is that a silently no-op
 * toast is forbidden — one that never appears is a silent failure, the same family as a disabled
 * control that cannot explain itself. So with no provider anywhere, BOTH outcomes are rendered
 * inline beside the trigger: the operator still learns that the view saved, and still learns why it
 * did not.
 */
function useSafeToast(): {
  toast: (msg: string, tone: 'success' | 'danger') => void
  inline: { message: string; tone: 'success' | 'danger' } | null
} {
  const [inline, setInline] = useState<{ message: string; tone: 'success' | 'danger' } | null>(null)
  let real: ReturnType<typeof useToast> | null = null
  try {
    real = useToast()
  } catch {
    real = null
  }
  if (real) return { toast: (message, tone) => real!.toast(message, tone), inline: null }
  return { toast: (message, tone) => setInline({ message, tone }), inline }
}

/** The small conversation the anchored popover is hosting, if any. */
type Prompt =
  | { mode: 'save' }
  | { mode: 'rename'; view: SavedGridView<unknown> }
  | { mode: 'duplicate'; view: SavedGridView<unknown> }
  | { mode: 'delete'; view: SavedGridView<unknown> }

export function GridViewsMenu<TPage>({
  views,
  presets = [],
  activePresetId = null,
  onApplyPreset,
  emptyLabel = 'Views',
  showCounts = false,
  onNewView,
  onSaveCurrent,
  onUpdateCurrent,
  describeView,
  viewColumnCount,
  manage = 'full',
  presetInMenu,
  productType = null,
  triggerLabel,
  triggerAriaLabel,
  headings = false,
  afterPresets = [],
  endItems = [],
  heldReason = null,
}: GridViewsMenuProps<TPage>) {
  const { toast, inline } = useSafeToast()
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const { popRef, style: promptStyle } = usePopoverPosition(!!prompt, anchorRef, { width: 'auto', align: 'start' })
  const closePrompt = () => { setPrompt(null); anchorRef.current?.querySelector<HTMLButtonElement>('button')?.focus() }
  useClickAway([anchorRef, popRef], () => { if (!busy) closePrompt() }, !!prompt)
  useEffect(() => {
    if (!prompt) return
    popRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => { anchorRef.current?.querySelector<HTMLButtonElement>('button')?.focus() }
  }, [prompt, popRef])
  const active = views.views.find((v) => v.id === views.activeId) ?? null
  const activePreset = presets.find((p) => p.id === activePresetId) ?? null

  const run = (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    return fn()
      .then(() => { toast(label, 'success'); setPrompt(null) })
      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), 'danger'))
      .finally(() => setBusy(false))
  }

  const count = (n: number) => (showCounts ? ` (${n})` : '')
  const countOf = (v: SavedGridView<TPage>) => {
    const n = viewColumnCount ? viewColumnCount(v) : isColumnsViewPayload(v.payload) ? v.payload.columns.length : null
    return n === null ? '' : count(n)
  }

  const presetItems: MenuItemDef[] = presets.filter((p) => (presetInMenu ? presetInMenu(p) : true)).map((p) => ({
    id: `preset:${p.id}`,
    label: (
      <>
        {p.label}{count(p.columns.length)}
        {p.id === activePresetId ? ' ✓' : ''}
      </>
    ),
    ...(p.description ? { title: p.description } : {}),
    onSelect: () => onApplyPreset?.(p),
  }))

  const typeCode = productType?.code.trim().toUpperCase() || null
  /** A teammate's shared view: applied and duplicated, never changed. A legacy template is not one — saving it makes my copy. */
  const isTeammates = (v: SavedGridView<TPage>) => !!v.teamShared || (v.owned === false && !v.legacyShared)
  const savedItem = (v: SavedGridView<TPage>): MenuItemDef => {
    const d = describeView?.(v) ?? null
    const team = isTeammates(v)
    const sharedBy = team ? `Shared by ${v.sharedBy ?? 'a teammate'}` : null
    const note = sharedBy && d?.note ? <>{sharedBy} · {d.note}</> : sharedBy ?? d?.note
    return {
      id: v.id,
      label: (
        <>
          {v.name}{countOf(v)}
          {v.isDefault ? ' · default' : ''}
          {typeCode && v.defaultProductTypes?.includes(typeCode) ? ` · ${productType!.label} default` : ''}
          {!team && v.shared ? ' · shared' : ''}
          {v.id === views.activeId ? ' ✓' : ''}
        </>
      ),
      ...(note ? { description: note } : {}),
      ...(d?.title ? { title: d.title } : {}),
      onSelect: () => views.apply(v),
    }
  }
  const mineItems = views.views.filter((v) => !isTeammates(v)).map(savedItem)
  const teamItems = views.views.filter(isTeammates).map(savedItem)
  const heading = (id: string, label: ReactNode): MenuItemDef => ({ id, label, heading: true })
  const builtIn = [...presetItems, ...afterPresets]
  const savedItems: MenuItemDef[] = headings
    ? [
        ...(mineItems.length ? [heading('h-mine', 'My views'), ...mineItems] : []),
        ...(teamItems.length ? [heading('h-team', 'Team views'), ...teamItems] : []),
      ]
    : [
        ...mineItems,
        ...(mineItems.length && teamItems.length ? [{ id: 'sep-team', separator: true } as MenuItemDef] : []),
        ...teamItems,
      ]

  const open = (p: Prompt, initial = '') => { setName(initial); setPrompt(p) }

  const items: MenuItemDef[] = [
    ...(headings && builtIn.length ? [heading('h-builtin', 'Built-in views')] : []),
    ...builtIn,
    ...(!headings && builtIn.length && savedItems.length ? [{ id: 'sep-presets', separator: true } as MenuItemDef] : []),
    ...savedItems,
    // Only between views and the verbs: with no view listed it was a hairline above the first item (design audit M18).
    ...(builtIn.length || savedItems.length ? [{ id: 'sep-1', separator: true } as MenuItemDef] : []),
    ...(onNewView && manage === 'full' ? [{ id: 'new', label: 'New view…', onSelect: onNewView }] : []),
    { id: 'save-new', label: 'Save as view…', onSelect: () => open({ mode: 'save' }) },
    ...(active && isTeammates(active)
      ? [{ id: 'duplicate', label: 'Duplicate…', title: 'Make your own copy of this team view', onSelect: () => open({ mode: 'duplicate', view: active }, `${active.name} copy`) }]
      : active
      ? [
          {
            id: 'update',
            label: `Update “${active.name}”`,
            onSelect: () => void run('View updated', () => (onUpdateCurrent ? onUpdateCurrent(active) : views.save(active.name, { id: active.id, isDefault: active.isDefault }))),
          },
          ...(manage === 'full'
            ? [
                { id: 'rename', label: 'Rename…', onSelect: () => open({ mode: 'rename', view: active }, active.name) },
                { id: 'duplicate', label: 'Duplicate…', onSelect: () => open({ mode: 'duplicate', view: active }, `${active.name} copy`) },
              ]
            : []),
          active.isDefault
            ? { id: 'default', label: 'Clear default', onSelect: () => void run('Default cleared — the sheet lands on all attributes again', () => views.clearDefault(active.id)) }
            : { id: 'default', label: 'Make default', title: 'This scope lands on this view instead of all attributes', onSelect: () => void run('Default view set', () => views.setDefault(active.id)) },
          ...(typeCode && views.setTypeDefault && !active.legacyShared
            ? [active.defaultProductTypes?.includes(typeCode)
                ? { id: 'type-default', label: `Stop default for ${productType!.label} products`, onSelect: () => void run(`${productType!.label} products no longer open on this view`, () => views.setTypeDefault!(active.id, typeCode, false)) }
                : { id: 'type-default', label: `Make default for ${productType!.label} products`, title: `Every ${productType!.label} product opens on this view${active.shared ? ', for your team too' : ''}`, onSelect: () => void run(`${productType!.label} products open on this view`, () => views.setTypeDefault!(active.id, typeCode, true)) }]
            : []),
          ...(views.setShared && !active.legacyShared
            ? [active.shared
                ? { id: 'share', label: 'Stop sharing', title: 'Your team no longer sees this view', onSelect: () => void run('View is private again', () => views.setShared!(active.id, false)) }
                : { id: 'share', label: 'Share with team', title: 'Everyone in your business can apply and copy it; only you can change it', onSelect: () => void run('View shared with your team', () => views.setShared!(active.id, true)) }]
            : []),
          { id: 'delete', label: 'Delete…', onSelect: () => open({ mode: 'delete', view: active }) },
        ]
      : []),
    ...(endItems.length ? [{ id: 'sep-end', separator: true } as MenuItemDef, ...endItems] : []),
  ]
  /* With headings, the active view's own verbs sit under its name, so "Rename…" says WHICH view it renames. */
  if (headings && active) {
    const first = items.findIndex((item) => item.id === 'update' || item.id === 'duplicate')
    // The name is data: it keeps its own letters under the uppercase section style.
    if (first >= 0) items.splice(first, 0, { id: 'sep-active', separator: true }, heading('h-active', <>View <span className="nds-menu-heading-name">“{active.name}”</span></>))
  }

  const trimmed = name.trim()
  const verb = prompt?.mode === 'save' ? 'Save view' : prompt?.mode === 'rename' ? 'Rename' : 'Duplicate'
  const submit = () => {
    if (!prompt || busy || !trimmed || prompt.mode === 'delete') return
    if (prompt.mode === 'save') return void run('View saved', () => (onSaveCurrent ? onSaveCurrent(trimmed) : views.save(trimmed)))
    if (prompt.mode === 'rename') return void run('View renamed', () => views.rename(prompt.view.id, trimmed))
    return void run('View duplicated', () => views.duplicate(prompt.view as SavedGridView<TPage>, trimmed))
  }
  const promptPanel = prompt && typeof document !== 'undefined' ? createPortal(
    <div ref={popRef} style={promptStyle} className={`nds-view-prompt${opensDark(anchorRef.current) ? ' dark' : ''}`}
      role="dialog" aria-label={prompt.mode === 'delete' ? `Delete view ${prompt.view.name}` : verb}
      onKeyDown={event => {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); closePrompt() }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); submit() }
        if (event.key === 'Tab') {
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')]
          const first = controls[0], last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
      {prompt.mode === 'delete' ? <>
        <div>Delete “{prompt.view.name}”?{prompt.view.shared ? ' Your team loses it too.' : ''}</div>
        <div className="nds-confirm-actions">
          <Button size="sm" data-autofocus disabled={busy} onClick={closePrompt}>Cancel</Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (!busy) void run('View deleted', () => views.remove(prompt.view.id)) }}>Delete</Button>
        </div>
      </> : <>
        <label className="nds-view-prompt-name">View name
          <Input data-autofocus size="sm" placeholder="View name" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
        </label>
        <div className="nds-confirm-actions">
          <Button size="sm" disabled={busy} onClick={closePrompt}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={!trimmed || busy} onClick={submit}>{verb}</Button>
        </div>
      </>}
    </div>, document.body) : null
  return (
    <span className="nds-grid-views" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <span ref={anchorRef}><Menu
        label={<>{triggerLabel ?? (active ? `${active.name}${countOf(active)}` : activePreset ? `${activePreset.label}${count(activePreset.columns.length)}` : emptyLabel)} <ChevronDown size={11} /></>}
        items={heldViewVerbs(items, heldReason)}
        triggerProps={{ className: 'nds-btn sm', disabled: !!prompt || busy, ...(triggerAriaLabel ? { 'aria-label': triggerAriaLabel } : {}) }}
      /></span>
      {promptPanel}
      {inline && (
        <span
          className={inline.tone === 'danger' ? 'nds-inline-error' : 'nds-cell-muted'}
          role="status"
          title={inline.message}
          style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 12 }}
        >
          {inline.tone === 'danger' && <AlertTriangle size={12} />}
          {inline.message}
        </span>
      )}
    </span>
  )
}
