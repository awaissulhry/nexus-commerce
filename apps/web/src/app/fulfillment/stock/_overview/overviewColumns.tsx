'use client'

/**
 * ISR v2 ST-2 — the Overview sheet's columns (board S01): tick · Product (chevron for a family, thumbnail, title, SKU ·
 * sizes, tags FBM/FBA/Shared pool) · Location · Supply status · On hand (set the count, S01b) · Reserved · Available (+ shared) ·
 * In transit · Reorder at (kept here, "moves later": RULING O4) · Amazon FBA (lock, read only) · Value · ABC (read-only
 * chip → Replenishment) · Last move · row menu. No column sorts on the client: the Sort chip orders the page and a
 * family's sizes stay under it. The page's state reaches the cells through the grid's `context` (a ref).
 */
import { memo, type RefObject } from 'react'
import { Info, Lock, MoreHorizontal } from 'lucide-react'
import { SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Menu } from '@/design-system/components'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { CountCell, type CountCellCtx } from './CountCell'
import { lastMoveWords, rowWhere, rowWhereShort, type OverviewRow } from './overviewModel'
import s from './overview.module.css'

export interface OverviewGridContext extends CountCellCtx {
  /** Which families are open (the shared child rows). */
  tree: ChildRowsControl<OverviewRow>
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
  const tags = data.kind !== 'child' && data.tags.length > 0 && (
    <span className={s.chips}>{data.tags.map((t) => <Tag key={t} tone={t === 'Shared pool' ? 'info' : t === 'FBA' ? 'warning' : 'neutral'}>{t}</Tag>)}</span>
  )
  return (
    <RowIdentity
      tree={ctx.tree}
      row={data}
      image={data.thumbnailUrl}
      title={<Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>}
      // Each part on its own: in a narrow cell the SKU gives way ("…"), no chip is cut through a letter.
      sub={<><SkuTag>{data.sku}</SkuTag>{data.kind === 'parent' && <span>{data.sizes} sizes</span>}{tags}</>}
    />
  )
})

const LocationCell = memo(function LocationCell({ data }: Cell) {
  if (!data) return null
  const all = rowWhere(data)
  return <span title={data.locationCodes.length > 1 ? `In ${all}` : undefined}>{rowWhereShort(data)}</span>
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
  if (Number.isNaN(data.value)) return <Hidden />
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
  <span className={s.headLock} title="When stock falls to this number, it is time to buy again.">
    Reorder at <Info size={11} aria-hidden />
  </span>
)
const FbaHead = () => <span className={s.headLock} title="Amazon’s number, read only"><Lock size={11} aria-hidden /> Amazon FBA</span>

/** The least that shows "AIREO…  4 sizes  FBM FBA" whole. */
export const PRODUCT_MIN = 262
/** The DS title row stops at 330 px: with the chevron, the photo and the gaps a wider column only adds white. */
const PRODUCT_MAX = 440
/** The lines beside the two pinned columns. */
const EDGES = 4
/** Product's width in a grid this wide: the free space first goes to the name. `others` = the least the other columns need. */
export const productWidth = (grid: number, others: number): number => Math.max(PRODUCT_MIN, Math.min(PRODUCT_MAX, Math.floor(grid - others - EDGES)))

const COLUMNS: ColDef<OverviewRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, width: PRODUCT_MIN, minWidth: PRODUCT_MIN, lockVisible: true, pinned: 'left' },
  { colId: 'location', headerName: 'Location', cellRenderer: LocationCell, width: 96 },
  // The supply status (lane F): the page draws it with `supplyStatusColumn` (_area/supply), the X05 cell.
  { colId: 'status', headerName: 'Supply status', width: 184 },
  // The editor (9 → [7] (−2) Recount) is wider than the column: it carries a DS tooltip, so the grid unclips the cell (S01b).
  { colId: 'onHand', headerName: 'On hand', cellRenderer: OnHandCell, width: 84, ...numericColumn, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'reserved', headerName: 'Reserved', valueGetter: (p) => p.data?.reserved, width: 76, ...numericColumn },
  { colId: 'available', headerName: 'Available', cellRenderer: AvailableCell, width: 84, ...numericColumn },
  { colId: 'inTransit', headerName: 'In transit', valueGetter: (p) => p.data?.inTransit ?? null, width: 76, ...numericColumn },
  { colId: 'reorderAt', headerName: 'Reorder at', headerComponent: ReorderHead, cellRenderer: ReorderCell, width: 88, ...numericColumn },
  { colId: 'fba', headerName: 'Amazon FBA', headerComponent: FbaHead, cellRenderer: FbaCell, width: 108, ...numericColumn },
  { colId: 'value', headerName: 'Value', cellRenderer: ValueCell, width: 86, ...numericColumn },
  { colId: 'abc', headerName: 'ABC', cellRenderer: AbcCell, width: 48 },
  { colId: 'lastMove', headerName: 'Last move', cellRenderer: LastMoveCell, width: 84 },
  { colId: 'menu', headerName: '', cellRenderer: MenuCell, width: 56, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

/**
 * Every column, in the board's order; the Columns dialog lists them by these ids. The columns between the two pinned ones
 * share the width that is left, each by its own size, so there is no empty space before the row menu; under their sizes
 * the table scrolls sideways. Product takes its part first (`productWidth`): AG never flexes a pinned column.
 */
export const OVERVIEW_COLUMNS: ColDef<OverviewRow>[] = COLUMNS.map((c) => (c.pinned ? c : { ...c, minWidth: c.width, flex: c.width }))

export const OVERVIEW_DEFAULT_COLDEF: ColDef<OverviewRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

/** The Columns dialog's list (Product and the menu are always shown). */
export const COLUMN_SPECS = OVERVIEW_COLUMNS
  .filter((c) => c.colId !== 'menu')
  .map((c) => ({ key: c.colId as string, label: c.colId === 'reorderAt' ? 'Reorder at' : c.colId === 'fba' ? 'Amazon FBA' : (c.headerName as string), locked: c.colId === 'product' }))

export const DEFAULT_VISIBLE = COLUMN_SPECS.map((c) => c.key)

/** Which columns wait in "Columns" first when the screen has no room for all of them. The rest scroll sideways. */
const WAIT_FIRST = ['lastMove', 'abc', 'value', 'reorderAt', 'fba', 'inTransit'] as const
/**
 * The columns that stand whole in a grid this wide, for a person who picked none: never half a column beside the row menu, where
 * "€" was all one saw of the value. `beside` = the tick column and the row menu.
 */
export function columnsThatFit(grid: number, beside: number): string[] {
  const wide = new Map(COLUMNS.filter((c) => !c.pinned).map((c) => [c.colId as string, c.width as number]))
  const room = grid - PRODUCT_MIN - beside - EDGES
  let used = [...wide.values()].reduce((a, w) => a + w, 0)
  const out = new Set<string>()
  for (const id of WAIT_FIRST) {
    if (used <= room) break
    used -= wide.get(id) ?? 0
    out.add(id)
  }
  return DEFAULT_VISIBLE.filter((id) => !out.has(id))
}
