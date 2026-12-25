'use client'

/**
 * ISR v2 ST-6 — the Transfers sheet's columns (board S06, table rules wave 1): Transfer (chevron = its
 * products, each with photo, units and state; number → the window, reference) · From → to ·
 * Products (up to 3 photos, "+1", SKUs) · Units (a bar: received green, in transit light, lost red; and its words) ·
 * Status (one tag + when) · By · Next step (Mark ready / Ship / Receive, or "Instant move"). The page's state reaches
 * the cells through the grid's `context` (a ref).
 */
import { memo, type RefObject } from 'react'
import { ArrowRight } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { NEXT_WORDS, lineName, type TransferRow, type UnitsBar } from './transferModel'
import s from './transfers.module.css'

export interface TransfersGridContext {
  tree: ChildRowsControl<TransferRow>
  productHref: (sku: string) => string
  open: (row: TransferRow) => void
  next: (row: TransferRow) => void
  /** Why a write cannot run (no permission, checking access); null = it can. */
  heldReason: string | null
  /** Why Receive cannot run yet (null: it can). */
  receiveHeld: string | null
  /** The row whose step is being sent (its button is held). */
  busy: string | null
}

type Cell = ICellRendererParams<TransferRow, unknown, { ref: RefObject<TransfersGridContext> }>

const pct = (part: number, whole: number) => (whole > 0 ? `${(100 * part) / whole}%` : '0')

export function UnitsBarView({ bar }: { bar: UnitsBar }) {
  if (bar.tone === 'draft' || bar.tone === 'ready' || bar.tone === 'cancelled') {
    const cls = bar.tone === 'draft' ? s.barDraft : bar.tone === 'ready' ? s.barReady : s.barCancelled
    return <span className={s.bar} aria-hidden><span className={cls} style={{ width: '100%' }} /></span>
  }
  return (
    <span className={s.bar} aria-hidden>
      <span className={s.barReceived} style={{ width: pct(bar.received, bar.asked) }} />
      <span className={s.barTransit} style={{ width: pct(bar.transit, bar.asked) }} />
      <span className={s.barLost} style={{ width: pct(bar.lost, bar.asked) }} />
    </span>
  )
}

const TransferCell = memo(function TransferCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.line) {
    const p = data.line.product
    const name = lineName(data.line)
    return (
      <RowIdentity tree={ctx.tree} row={data} image={p?.thumbnailUrl} sku={p?.sku}
        title={p ? <Link href={ctx.productHref(p.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${name}`} onClick={(e) => e.stopPropagation()}>{name}</Link> : name} />
    )
  }
  return (
    <RowIdentity tree={ctx.tree} row={data} noPhoto
      title={<Button variant="link" size="sm" inline className={s.number} onClick={(e) => { e.stopPropagation(); ctx.open(data) }} title={`Open ${data.number}`}>{data.number}</Button>}
      sub={data.reference ? <span title={data.reference}>{data.reference}</span> : undefined} />
  )
})

const RouteCell = memo(function RouteCell({ data }: Cell) {
  if (!data || data.line) return null
  return (
    <span className={s.route} title={`${data.from} ${data.fromName} → ${data.to} ${data.toName}`}>
      {data.from} <ArrowRight size={13} aria-label="to" /> {data.to}
    </span>
  )
})

const ProductsCell = memo(function ProductsCell({ data }: Cell) {
  if (!data || data.line) return null
  const more = data.skus - data.thumbs.length
  return (
    <span className={s.thumbs}>
      {data.thumbs.map((t, i) => <Thumbnail key={`${t.sku}-${i}`} src={t.url} alt={t.sku} title={t.sku} />)}
      {more > 0 && <span className={s.sub}>+{more}</span>}
      <span>{data.skus} {data.skus === 1 ? 'SKU' : 'SKUs'}</span>
    </span>
  )
})

const UnitsCell = memo(function UnitsCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.unitsCell}>
      <UnitsBarView bar={data.bar} />
      <span>{data.unitsWords}</span>
    </span>
  )
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.statusCell}>
      <Tag tone={data.statusTone}>{data.statusLabel}</Tag>
      {!data.line && <span className={data.slow ? `${s.sub} ${s.slow}` : s.sub} title={data.statusSub}>{data.statusSub}</span>}
    </span>
  )
})

const NextCell = memo(function NextCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx || data.line) return null
  if (data.instant) return <span className={s.nextCell}><Tag tone="neutral">Instant move</Tag></span>
  if (!data.next) return <span className={s.nextCell} aria-label="No next step">—</span>
  const primary = data.next !== 'receive' || data.status === 'IN_TRANSIT'
  return (
    <span className={s.nextCell}>
      <Button
        size="sm"
        variant={primary ? 'primary' : 'secondary'}
        heldReason={ctx.busy === data.id ? 'Sending…' : ctx.heldReason ?? (data.next === 'receive' ? ctx.receiveHeld : null)}
        onClick={(e) => { e.stopPropagation(); ctx.next(data) }}
      >
        {NEXT_WORDS[data.next]}
      </Button>
    </span>
  )
})

export const TRANSFER_COLUMNS: ColDef<TransferRow>[] = [
  { colId: 'transfer', headerName: 'Transfer', cellRenderer: TransferCell, minWidth: 210, flex: 1, lockVisible: true, pinned: 'left' },
  { colId: 'route', headerName: 'From → to', cellRenderer: RouteCell, width: 190 },
  { colId: 'products', headerName: 'Products', cellRenderer: ProductsCell, width: 176 },
  { colId: 'units', headerName: 'Units', cellRenderer: UnitsCell, minWidth: 190, flex: 1 },
  { colId: 'status', headerName: 'Status', cellRenderer: StatusCell, width: 196 },
  { colId: 'by', headerName: 'By', valueGetter: (p) => (p.data?.line ? '' : p.data?.by ?? ''), width: 104, wrapText: true, autoHeight: true },
  { colId: 'next', headerName: '', cellRenderer: NextCell, width: 116, lockVisible: true, pinned: 'right' },
]

export const TRANSFER_DEFAULT_COLDEF: ColDef<TransferRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export const COLUMN_SPECS = TRANSFER_COLUMNS
  .filter((c) => c.colId !== 'next')
  .map((c) => ({ key: c.colId as string, label: c.headerName as string, locked: c.colId === 'transfer' }))

export const DEFAULT_VISIBLE = COLUMN_SPECS.map((c) => c.key)
