'use client'

/**
 * ISR v2 ST-2 — the Overview sheet's columns (board S01): tick · Product (chevron for a family, thumbnail, title, SKU ·
 * sizes, tags FBM/FBA/Shared pool) · Location · Status · On hand (set the count, S01b) · Reserved · Available (+ shared) ·
 * In transit · Reorder at (kept here, "moves later": RULING O4) · Amazon FBA (lock, read only) · Value · ABC (read-only
 * chip → Replenishment) · Last move · row menu. No column sorts on the client: the Sort chip orders the page and a
 * family's sizes stay under it. The page's state reaches the cells through the grid's `context` (a ref).
 */
import { memo, type RefObject } from 'react'
import { Info, Lock, MoreHorizontal } from 'lucide-react'
import { ExpandButton, IdentityCell, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Menu } from '@/design-system/components'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { CountCell, type CountCellCtx } from './CountCell'
import { STATUS_TONE, STATUS_WORDS, lastMoveWords, rowWhere, rowWhereShort, type OverviewRow } from './overviewModel'
import s from './overview.module.css'

export interface OverviewGridContext extends CountCellCtx {
  open: ReadonlySet<string>
  toggle: (row: OverviewRow) => void
  /** The product window's address (`?product=<sku>`; the window itself is ST-4). */
  productHref: (sku: string) => string
  /** Replenishment, for the ABC chip. */
  abcHref: (sku: string) => string
  /** The row menu's doors. */
  menu: (row: OverviewRow) => Array<{ id: string; label: string; href?: string; onSelect?: () => void; description?: string; disabled?: boolean }>
  now: number
}

type Cell = ICellRendererParams<OverviewRow, unknown, { ref: RefObject<OverviewGridContext> }>

const n = (v: number) => v.toLocaleString('en-GB')
const euros = (v: number) => `€${Math.round(v).toLocaleString('en-GB')}`

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const open = ctx.open.has(data.productId)
  const leading = data.kind === 'parent'
    ? <ExpandButton expanded={open} onToggle={() => ctx.toggle(data)} labels={[`Show the ${data.sizes} sizes of ${data.title}`, `Hide the sizes of ${data.title}`]} />
    : data.kind === 'child' ? <span className="nds-cell-expand-slot" aria-hidden /> : undefined
  const tags = data.tags.length > 0 && data.kind !== 'child' && (
    <span className={s.tags}>{data.tags.map((t) => <Tag key={t} tone={t === 'Shared pool' ? 'info' : t === 'FBA' ? 'warning' : 'neutral'}>{t}</Tag>)}</span>
  )
  return (
    <IdentityCell
      leading={leading}
      noImage={data.kind === 'child'}
      image={data.thumbnailUrl}
      title={<Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>}
      sub={<span className={s.subLine}><SkuTag>{data.sku}</SkuTag>{data.kind === 'parent' ? ` · ${data.sizes} sizes` : ''}{tags}</span>}
    />
  )
})

const LocationCell = memo(function LocationCell({ data }: Cell) {
  if (!data) return null
  const all = rowWhere(data)
  return <span title={data.locationCodes.length > 1 ? `In ${all}` : undefined}>{rowWhereShort(data)}</span>
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  return <Tag tone={STATUS_TONE[data.status]}>{STATUS_WORDS[data.status]}</Tag>
})

const OnHandCell = memo(function OnHandCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <CountCell row={data} ctx={ctx} />
})

const AvailableCell = memo(function AvailableCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.availCell}>
      <b className={data.available <= 0 && data.kind !== 'parent' ? s.zero : undefined}>{n(data.available)}</b>
      {data.shared != null && <span className={s.shared} title="A lender’s shared pool: counted by the lender, never added to own stock">+ {n(data.shared)} shared</span>}
    </span>
  )
})

const ValueCell = memo(function ValueCell({ data }: Cell) {
  if (!data) return null
  if (data.value != null) return <span>{euros(data.value)}</span>
  const why = data.kind === 'parent' ? 'Open the sizes to see the value' : 'No unit cost yet'
  return <span className={s.muted} title={why}>—</span>
})

const ReorderCell = memo(function ReorderCell({ data }: Cell) {
  if (!data) return null
  if (data.reorderAt == null) return <span className={s.muted}>—</span>
  const at = data.onHand <= data.reorderAt
  return <span className={at ? s.atReorder : undefined} title={at ? 'At or under the reorder point' : undefined}>{n(data.reorderAt)}</span>
})

const FbaCell = memo(function FbaCell({ data }: Cell) {
  if (!data) return null
  if (data.fba == null) return <span className={s.muted}>—</span>
  return <span className={s.fba} title="Amazon’s number, read only: Nexus never changes it"><Lock size={11} aria-hidden />{n(data.fba)}</span>
})

const AbcCell = memo(function AbcCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.abc) return <span className={s.muted} title={data.kind === 'parent' ? 'No ABC class on the family: its sizes carry it' : 'No ABC class yet'}>—</span>
  return <Link href={ctx.abcHref(data.sku)} className={s.abc} title={`ABC class ${data.abc}: set by Replenishment (read only here)`} onClick={(e) => e.stopPropagation()}>{data.abc}</Link>
})

const LastMoveCell = memo(function LastMoveCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const words = lastMoveWords(data.lastMove, ctx.now)
  return <span className={data.kind === 'child' ? s.muted : undefined} title="The last movement on this shelf">{words}</span>
})

const MenuCell = memo(function MenuCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <Menu
        label={<MoreHorizontal size={14} aria-hidden />}
        align="right"
        triggerProps={{ 'aria-label': `More for ${data.sku}${data.locationCode ? ` at ${data.locationCode}` : ''}`, className: 'nds-btn quiet xs' }}
        items={ctx.menu(data)}
      />
    </span>
  )
})

const ReorderHead = () => (
  <span className={s.headLock} title="Kept here until Replenishment › Rules saves reorder points; then it moves there (RULING O4).">
    Reorder at <Info size={11} aria-hidden />
  </span>
)
const FbaHead = () => <span className={s.headLock} title="Amazon’s number, read only"><Lock size={11} aria-hidden /> Amazon FBA</span>

/** Every column, in the board's order; the Columns dialog lists them by these ids. */
export const OVERVIEW_COLUMNS: ColDef<OverviewRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 240, flex: 1, lockVisible: true, pinned: 'left' },
  { colId: 'location', headerName: 'Location', cellRenderer: LocationCell, width: 96 },
  { colId: 'status', headerName: 'Status', cellRenderer: StatusCell, width: 124 },
  // The editor (9 → [7] (−2) Recount) is wider than the column: it carries a DS tooltip, so the grid unclips the cell (S01b).
  { colId: 'onHand', headerName: 'On hand', cellRenderer: OnHandCell, width: 84, ...numericColumn, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'reserved', headerName: 'Reserved', valueGetter: (p) => p.data?.reserved, width: 76, ...numericColumn },
  { colId: 'available', headerName: 'Available', cellRenderer: AvailableCell, width: 84, ...numericColumn },
  { colId: 'inTransit', headerName: 'In transit', valueGetter: (p) => p.data?.inTransit ?? null, width: 76, ...numericColumn },
  { colId: 'reorderAt', headerName: 'Reorder at', headerComponent: ReorderHead, cellRenderer: ReorderCell, width: 88, ...numericColumn },
  { colId: 'fba', headerName: 'Amazon FBA', headerComponent: FbaHead, cellRenderer: FbaCell, width: 100, ...numericColumn },
  { colId: 'value', headerName: 'Value', cellRenderer: ValueCell, width: 76, ...numericColumn },
  { colId: 'abc', headerName: 'ABC', cellRenderer: AbcCell, width: 48 },
  { colId: 'lastMove', headerName: 'Last move', cellRenderer: LastMoveCell, width: 84 },
  { colId: 'menu', headerName: '', cellRenderer: MenuCell, width: 44, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

export const OVERVIEW_DEFAULT_COLDEF: ColDef<OverviewRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

/** The Columns dialog's list (Product and the menu are always shown). */
export const COLUMN_SPECS = OVERVIEW_COLUMNS
  .filter((c) => c.colId !== 'menu')
  .map((c) => ({ key: c.colId as string, label: c.colId === 'reorderAt' ? 'Reorder at' : c.colId === 'fba' ? 'Amazon FBA' : (c.headerName as string), locked: c.colId === 'product' }))

export const DEFAULT_VISIBLE = COLUMN_SPECS.map((c) => c.key)
