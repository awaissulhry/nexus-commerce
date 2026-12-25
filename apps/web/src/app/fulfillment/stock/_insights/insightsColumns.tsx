'use client'

/**
 * ISR v2 ST-12 — the Insights sheets' columns.
 *
 *   Stockouts (S15)     Product (SKU → the product window) · Warehouse · Out of stock (from → to, days) · Sold before ·
 *                       Lost units · Lost sales · Lost margin ↓ · Found by · Status · Note. An amount the event does not
 *                       know says "—" with its reason (no price / no cost), never 0.
 *   Slow movers (S15b)  Product (title → the product window, SKU, ABC) · Last move · Group · Own units · Capital at
 *                       cost · Actions ("Suggest a markdown…", "Write off…" — or why not: an Amazon FBA quantity is
 *                       never changed — and ⋯: Mark for write-off, Open the product). Ticks: "Write off…" for all of them
 * The renderers read the page's callbacks from `context.ref` (one stable context object; GDS §8.5).
 */
import { memo, type RefObject } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Menu } from '@/design-system/components'
import { IdentityCell, SkuTag, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords, NO_MONEY } from '../../_lib/money'
import {
  GROUP_WORDS, daysWords, foundWords, lastMoveWords, missingWhy, n, outWords, paceWords, writeOffWhy, type SlowRow, type StockoutRow,
} from './insightsModel'
import s from './insights.module.css'

export interface InsightsGridContext {
  productHref: (sku: string) => string
  /** Why a write is held (no permission), or null. */
  writeHeld: string | null
  onMarkdown: (row: SlowRow) => void
  onMark: (row: SlowRow) => void
  onWriteOff: (row: SlowRow) => void
  marked: ReadonlySet<string>
}

type Ctx = { ref: RefObject<InsightsGridContext> }
type OutCell = ICellRendererParams<StockoutRow, unknown, Ctx>
type SlowCell = ICellRendererParams<SlowRow, unknown, Ctx>

const money = (cents: number | null, why: string) =>
  cents == null ? <span className={s.none} title={why} aria-label={`not known: ${why}`}>{NO_MONEY}</span> : <>{centsWords(cents, 'EUR', { decimals: 'whole' })}</>

const OutProduct = memo(function OutProduct({ data, context }: OutCell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <IdentityCell
      title={<Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} onClick={(e) => e.stopPropagation()} title={`Open ${data.sku}`}><SkuTag>{data.sku}</SkuTag></Link>}
    />
  )
})

const OutDates = memo(function OutDates({ data }: OutCell) {
  if (!data) return null
  return <span className={s.twoLine}><span>{outWords(data)}</span><span className={s.sub}>{daysWords(data.days)}</span></span>
})

const OutFound = memo(function OutFound({ data }: OutCell) {
  return data ? <Tag tone="neutral">{foundWords(data.foundBy)}</Tag> : null
})

const OutStatus = memo(function OutStatus({ data }: OutCell) {
  if (!data) return null
  return data.open ? <Tag tone="danger">Open</Tag> : <Tag tone="neutral">Closed</Tag>
})

export const STOCKOUT_COLUMNS: ColDef<StockoutRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: OutProduct, minWidth: 200, flex: 1, lockVisible: true },
  { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouse', width: 104 },
  { colId: 'out', headerName: 'Out of stock', cellRenderer: OutDates, width: 144 },
  { colId: 'pace', headerName: 'Sold before', valueGetter: (p) => (p.data ? paceWords(p.data.pace) : ''), width: 100, ...numericColumn, headerTooltip: 'Units a day before it ran out' },
  { colId: 'lostUnits', headerName: 'Lost units', cellRenderer: (p: OutCell) => (!p.data ? null : p.data.lostUnits == null ? <span className={s.none} title={missingWhy(p.data, '')} aria-label={`not known: ${missingWhy(p.data, '')}`}>—</span> : <>{n(p.data.lostUnits)}</>), width: 105, ...numericColumn, headerTooltip: 'Sold-before pace × days out: an estimate' },
  { colId: 'lostSales', headerName: 'Lost sales', cellRenderer: (p: OutCell) => (p.data ? money(p.data.lostSales, missingWhy(p.data, 'no selling price on the product')) : null), width: 115, ...numericColumn },
  { colId: 'lostMargin', headerName: 'Lost margin ↓', cellRenderer: (p: OutCell) => (p.data ? <b>{money(p.data.lostMargin, missingWhy(p.data, 'no selling price or no cost on the product'))}</b> : null), width: 125, ...numericColumn, headerTooltip: 'Sales − cost: an estimate' },
  { colId: 'found', headerName: 'Found by', cellRenderer: OutFound, width: 100 },
  { colId: 'status', headerName: 'Status', cellRenderer: OutStatus, width: 100 },
  { colId: 'note', headerName: 'Note', valueGetter: (p) => p.data?.note || '—', minWidth: 120, flex: 1, tooltipValueGetter: (p) => p.data?.note || null },
]

const SlowProduct = memo(function SlowProduct({ data, context }: SlowCell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  // Two lines, always: the name ends in "…", the chips stand on the SKU's line.
  return (
    <IdentityCell
      title={<Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>}
      sub={(
        <>
          <SkuTag>{data.sku}</SkuTag>
          <span className={s.chips}>
            {data.abc && <Tag tone="neutral" title={`ABC class ${data.abc} (Replenishment)`}>{data.abc}</Tag>}
            {ctx.marked.has(data.id) && <Tag tone="warning">Marked for write-off</Tag>}
          </span>
        </>
      )}
    />
  )
})

const SlowGroupCell = memo(function SlowGroupCell({ data }: SlowCell) {
  if (!data) return null
  return <Tag tone={data.group === 'dormant' ? 'danger' : data.group === 'slow' ? 'warning' : 'neutral'}>{GROUP_WORDS[data.group]}</Tag>
})

const SlowActions = memo(function SlowActions({ data, context }: SlowCell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const why = writeOffWhy(data)
  return (
    <span className={s.actions} onClick={(e) => e.stopPropagation()}>
      <Button size="sm" heldReason={ctx.writeHeld} onClick={() => ctx.onMarkdown(data)}>Suggest a markdown…</Button>
      {why
        ? <span className={s.sub} title={why.long}>{why.short}</span>
        : <Button size="sm" heldReason={ctx.writeHeld} aria-label={`Write off ${data.sku}`} onClick={() => ctx.onWriteOff(data)}>Write off…</Button>}
      <Menu
        label={<MoreHorizontal size={16} aria-hidden />}
        align="right"
        triggerProps={{ 'aria-label': `More for ${data.sku}` }}
        items={[
          { id: 'mark', label: 'Mark for write-off', disabled: !!ctx.writeHeld, description: ctx.writeHeld ?? undefined, onSelect: () => ctx.onMark(data) },
          { id: 'open', label: 'Open the product', href: ctx.productHref(data.sku) },
        ]}
      />
    </span>
  )
})

export const SLOW_COLUMNS: ColDef<SlowRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: SlowProduct, minWidth: 260, flex: 1, lockVisible: true },
  { colId: 'last', headerName: 'Last move', valueGetter: (p) => (p.data ? lastMoveWords(p.data.days) : ''), width: 110, ...numericColumn, headerTooltip: 'Days since the last stock movement of any kind (the read has no last-sale date)' },
  { colId: 'group', headerName: 'Group', cellRenderer: SlowGroupCell, width: 110 },
  { colId: 'units', headerName: 'Own units', valueGetter: (p) => (p.data ? n(p.data.units) : ''), width: 105, ...numericColumn, headerTooltip: 'Own warehouses only; Amazon FBA aged stock is on Amazon FBA' },
  { colId: 'capital', headerName: 'Capital at cost', cellRenderer: (p: SlowCell) => (p.data ? <b>{isHidden(p.data.capital) ? <Hidden /> : p.data.capital == null ? money(null, 'no unit cost known') : centsWords(p.data.capital)}</b> : null), width: 135, ...numericColumn },
  { colId: 'actions', headerName: '', cellRenderer: SlowActions, width: 356, lockVisible: true, pinned: 'right', sortable: false },
]

export const INSIGHTS_DEFAULT_COLDEF: ColDef = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export const specsOf = (cols: readonly ColDef[]) =>
  cols.filter((c) => c.colId !== 'actions').map((c) => ({ key: c.colId as string, label: (c.headerName as string).replace(' ↓', ''), locked: c.colId === 'product' }))
