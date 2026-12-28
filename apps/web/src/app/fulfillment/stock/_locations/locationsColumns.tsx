'use client'

/**
 * ISR v2 ST-17 — the sheets' columns (boards S12, S12b):
 *   Locations  Code (default warehouse marked) · Type · Address · Active (the switch opens Edit, where the guard is said) ·
 *              On hand · Reserved · Available · Bins · Sync routes (→ Stock sync) · Edit. FBA: lock, "Amazon-managed",
 *              no Edit (read only here).
 *   Shopify    Location · Mirror (On/Off; Off asks first) · SKUs · Units · From Shopify (when it last sent a number)
 *   Bins       Bin · Zone · Units · SKUs · Active · Edit · Move units… (a switched-off bin: Switch on)
 */
import { memo, type RefObject } from 'react'
import { ArrowLeftRight, Lock, Pencil, Play, Printer } from 'lucide-react'
import { numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { BinRow, LocationRow, ShopifyRow } from './locationsModel'
import s from './locations.module.css'

export interface LocationsGridContext {
  /** Why a write cannot run now (permission, a write running); null = it can. */
  held: string | null
  /** Why a bin move cannot run now (its own permission). */
  moveHeld: string | null
  routesHref: string
  onEdit: (row: LocationRow, active?: boolean) => void
  onShopifySwitch: (row: ShopifyRow, on: boolean) => void
  onBinEdit: (row: BinRow) => void
  onBinSwitch: (row: BinRow, on: boolean) => void
  onBinMove: (row: BinRow) => void
  onBinLabel: (row: BinRow) => void
}

type Ctx = { ref: RefObject<LocationsGridContext> }
type Cell<T> = ICellRendererParams<T, unknown, Ctx>
const n = (v: number) => v.toLocaleString('en-GB')
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

// ── Locations ──

const CodeCell = memo(function CodeCell({ data }: Cell<LocationRow>) {
  if (!data) return null
  return (
    <span className={s.twoLine}>
      <span className={s.mono}>{data.code}</span>
      {(data.isDefault || data.name !== data.code) && <span className={s.sub}>{data.isDefault ? `${data.name} · default` : data.name}</span>}
    </span>
  )
})

const ActiveCell = memo(function ActiveCell({ data, context }: Cell<LocationRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.type === 'AMAZON_FBA') return <span className={s.lockWords}><Lock size={12} aria-hidden /> Amazon-managed</span>
  if (!data.editable) return <span className={s.muted}>{data.isActive ? 'Active' : 'Off'} · read only</span>
  return (
    <span className={s.switchCell} onClick={stop}>
      <Toggle size="sm" checked={data.isActive} disabled={!!ctx.held} title={ctx.held ?? undefined}
        aria-label={`${data.code} active`} onChange={(on) => ctx.onEdit(data, on)} />
      <span>{data.isActive ? 'Active' : 'Off'}</span>
    </span>
  )
})

const OnHandCell = memo(function OnHandCell({ data }: Cell<LocationRow>) {
  if (!data) return null
  return data.type === 'AMAZON_FBA'
    ? <span className={s.lockWords} title="Amazon's number, read only"><Lock size={12} aria-hidden /> {n(data.onHand)}</span>
    : <span>{n(data.onHand)}</span>
})

const ownNumber = (pick: (r: LocationRow) => number, bold?: boolean) => memo(function OwnNumber({ data }: Cell<LocationRow>) {
  if (!data) return null
  if (data.type === 'AMAZON_FBA') return <span className={s.muted}>—</span>
  return bold ? <b>{n(pick(data))}</b> : <span>{n(pick(data))}</span>
})
const ReservedCell = ownNumber((r) => r.reserved)
const AvailableCell = ownNumber((r) => r.available, true)

const BinsCell = memo(function BinsCell({ data }: Cell<LocationRow>) {
  if (!data) return null
  return data.bins == null ? <span className={s.muted}>—</span> : <span>{n(data.bins)}</span>
})

const RoutesCell = memo(function RoutesCell({ data, context }: Cell<LocationRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.routes.kind === 'none' || data.routes.kind === 'off') return <span className={s.muted}>{data.routes.words}</span>
  return <Link href={ctx.routesHref} className="nds-cell-title-link" onClick={stop} title={`${data.routes.words} — edited in Stock sync › Routes & policies`}>{data.routes.words}</Link>
})

const EditCell = memo(function EditCell({ data, context }: Cell<LocationRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx || !data.editable) return null
  return <span onClick={stop}><Button size="sm" variant="quiet" heldReason={ctx.held} aria-label={`Edit ${data.code}`} onClick={() => ctx.onEdit(data)}><Pencil size={13} aria-hidden /> Edit</Button></span>
})

export const LOCATION_COLUMNS: ColDef<LocationRow>[] = [
  { colId: 'code', headerName: 'Code', cellRenderer: CodeCell, width: 164, lockVisible: true },
  { colId: 'type', headerName: 'Type', valueGetter: (p) => p.data?.typeWord, width: 112 },
  { colId: 'address', headerName: 'Address', valueGetter: (p) => p.data?.address ?? '—', tooltipValueGetter: (p) => p.data?.address ?? null, minWidth: 180, flex: 1 },
  { colId: 'active', headerName: 'Active', cellRenderer: ActiveCell, width: 144, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'onHand', headerName: 'On hand', cellRenderer: OnHandCell, width: 84, ...numericColumn },
  { colId: 'reserved', headerName: 'Reserved', cellRenderer: ReservedCell, width: 84, ...numericColumn },
  { colId: 'available', headerName: 'Available', cellRenderer: AvailableCell, width: 84, ...numericColumn },
  { colId: 'bins', headerName: 'Bins', cellRenderer: BinsCell, width: 60, ...numericColumn },
  { colId: 'routes', headerName: 'Sync routes', cellRenderer: RoutesCell, minWidth: 160, flex: 1, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'edit', headerName: '', cellRenderer: EditCell, width: 90, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

// ── Shopify locations ──

const ShopifyNameCell = memo(function ShopifyNameCell({ data }: Cell<ShopifyRow>) {
  return data ? <span className={s.twoLine}><b>{data.name}</b><span className={`${s.sub} ${s.mono}`}>{data.code}</span></span> : null
})
const MirrorCell = memo(function MirrorCell({ data, context }: Cell<ShopifyRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span className={s.switchCell} onClick={stop}>
      <Toggle size="sm" checked={data.isActive} disabled={!!ctx.held} title={ctx.held ?? undefined}
        aria-label={`Mirror ${data.name}`} onChange={(on) => ctx.onShopifySwitch(data, on)} />
      <span>{data.isActive ? 'On' : 'Off'}</span>
    </span>
  )
})
const LastNumberCell = memo(function LastNumberCell({ data }: Cell<ShopifyRow>) {
  return data ? <span className={s.muted} title="Shopify sends each change of a number by itself. This is the last one that came for this location.">{data.reported}</span> : null
})

export const SHOPIFY_COLUMNS: ColDef<ShopifyRow>[] = [
  { colId: 'name', headerName: 'Location', cellRenderer: ShopifyNameCell, minWidth: 180, flex: 1 },
  { colId: 'mirror', headerName: 'Mirror', cellRenderer: MirrorCell, width: 110, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'skus', headerName: 'SKUs', valueGetter: (p) => (p.data ? n(p.data.skus) : ''), width: 80, ...numericColumn },
  { colId: 'units', headerName: 'Units', valueGetter: (p) => (p.data ? n(p.data.units) : ''), width: 80, ...numericColumn },
  { colId: 'looked', headerName: 'From Shopify', cellRenderer: LastNumberCell, minWidth: 180, flex: 1 },
]

// ── Bins ──

const BinActiveCell = memo(function BinActiveCell({ data, context }: Cell<BinRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span className={s.switchCell} onClick={stop}>
      <Toggle size="sm" checked={data.isActive} disabled={!!ctx.held} title={ctx.held ?? undefined}
        aria-label={`Bin ${data.code} active`} onChange={(on) => ctx.onBinSwitch(data, on)} />
      <span>{data.isActive ? 'Active' : 'Off'}</span>
    </span>
  )
})
const BinActionsCell = memo(function BinActionsCell({ data, context }: Cell<BinRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span className={s.actions} onClick={stop}>
      <Button size="sm" variant="quiet" heldReason={ctx.held} aria-label={`Edit bin ${data.code}`} onClick={() => ctx.onBinEdit(data)}><Pencil size={13} aria-hidden /> Edit</Button>
      <Button size="sm" variant="quiet" aria-label={`Print the label of bin ${data.code}`} onClick={() => ctx.onBinLabel(data)}><Printer size={13} aria-hidden /> Label…</Button>
      {data.isActive
        ? <Button size="sm" variant="quiet" heldReason={ctx.moveHeld ?? (data.units > 0 ? null : 'This bin is empty.')} aria-label={`Move units from ${data.code}`} onClick={() => ctx.onBinMove(data)}><ArrowLeftRight size={13} aria-hidden /> Move units…</Button>
        : <Button size="sm" variant="quiet" heldReason={ctx.held} aria-label={`Switch on bin ${data.code}`} onClick={() => ctx.onBinSwitch(data, true)}><Play size={13} aria-hidden /> Switch on</Button>}
    </span>
  )
})

export const BIN_COLUMNS: ColDef<BinRow>[] = [
  { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.code, width: 120, cellClass: s.mono, lockVisible: true },
  { colId: 'zone', headerName: 'Zone', valueGetter: (p) => p.data?.where, minWidth: 140, flex: 1 },
  { colId: 'units', headerName: 'Units', valueGetter: (p) => (p.data ? n(p.data.units) : ''), width: 80, ...numericColumn },
  { colId: 'skus', headerName: 'SKUs', valueGetter: (p) => (p.data ? n(p.data.skus) : ''), width: 80, ...numericColumn },
  { colId: 'active', headerName: 'Active', cellRenderer: BinActiveCell, width: 120, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'actions', headerName: '', cellRenderer: BinActionsCell, width: 316, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

export const LOCATIONS_DEFAULT_COLDEF = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export function columnSpecs<T>(cols: readonly ColDef<T>[]) {
  return cols.map((c) => ({ key: c.colId as string, label: (c.headerName as string) || 'Action', locked: !!c.lockVisible }))
}
