'use client'

/**
 * ISR v2 ST-5 — the Reserved sheet's columns (board S05): tick · Kind · Source · For (order number → the order, transfer →
 * Transfers) · Product (thumbnail, title with the variant → the product window, SKU) · Where · Units · Ends (it ticks:
 * amber under 1 h, red when past; "ends by itself" under an order's) · State · Action (Release a person's hold; Write
 * off damaged / quarantined units). A hold that settles by its flow says so in the Action cell instead of a button.
 */
import { memo, type RefObject } from 'react'
import { AlertTriangle, Circle, Clock } from 'lucide-react'
import { IdentityCell, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { endsOf, type ReservedRow } from './reservedModel'
import s from './reserved.module.css'

export interface ReservedGridContext {
  now: number
  productHref: (sku: string) => string
  orderHref: (orderId: string) => string
  transferHref: (number: string) => string
  /** Why Release / Write off cannot run now (permission, a write running); null = they can. */
  held: string | null
  onRelease: (row: ReservedRow) => void
  onWriteOff: (row: ReservedRow) => void
}

type Cell = ICellRendererParams<ReservedRow, unknown, { ref: RefObject<ReservedGridContext> }>

const STATE_TONE = { active: 'info', expired: 'warning', consumed: 'neutral', released: 'neutral' } as const

export function EndsWords({ row, now }: { row: ReservedRow; now: number }) {
  const e = endsOf(row, now)
  const Icon = e.tone === 'danger' ? AlertTriangle : e.tone === 'warning' ? Clock : row.state === 'active' && e.words.startsWith('in ') ? Clock : Circle
  const cls = e.tone === 'danger' ? s.endsDanger : e.tone === 'warning' ? s.endsWarn : undefined
  return (
    <span className={s.twoLine}>
      <span className={`${s.ends} ${cls ?? ''}`}><Icon size={12} aria-hidden />{e.words}</span>
      {e.sub && <span className={s.sub}>{e.sub}</span>}
    </span>
  )
}

const KindCell = memo(function KindCell({ data }: Cell) {
  if (!data) return null
  return <Tag tone="neutral">{data.kindWord}</Tag>
})

const ForCell = memo(function ForCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const main = data.orderId && data.kind === 'order'
    ? <Link href={ctx.orderHref(data.orderId)} className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>{data.forWords}</Link>
    : data.transferNumber
      ? <Link href={ctx.transferHref(data.transferNumber)} className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>{data.forWords}</Link>
      : <span>{data.forWords}</span>
  return <span className={s.forCell} title={[data.forWords, data.forLine].filter(Boolean).join(' · ')}>{main}{data.forLine && <span className={s.sub}> · {data.forLine}</span>}</span>
})

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const title = data.sku === '—'
    ? <span>{data.title}</span>
    : <Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>
  return <IdentityCell image={data.thumbnailUrl} title={title} sub={<SkuTag>{data.sku}</SkuTag>} />
})

const EndsCell = memo(function EndsCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <EndsWords row={data} now={ctx.now} />
})

const StateCell = memo(function StateCell({ data }: Cell) {
  if (!data) return null
  return <Tag tone={STATE_TONE[data.state]}>{data.stateWord}</Tag>
})

const ActionCell = memo(function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.canRelease && !data.canWriteOff) return data.settlesBy ? <span className={s.settles} title={data.settlesBy}>{data.settlesBy.replace(/^Ends by itself: /, '')}</span> : null
  return (
    <span className={s.actions} onClick={(e) => e.stopPropagation()}>
      {data.canRelease && <Button size="sm" heldReason={ctx.held} onClick={() => ctx.onRelease(data)} aria-label={`Release ${data.units} of ${data.sku}`}>Release</Button>}
      {data.canWriteOff && <Button size="sm" variant="quiet" heldReason={ctx.held} onClick={() => ctx.onWriteOff(data)} aria-label={`Write off ${data.units} of ${data.sku}`}>Write off</Button>}
    </span>
  )
})

export const RESERVED_COLUMNS: ColDef<ReservedRow>[] = [
  { colId: 'kind', headerName: 'Kind', cellRenderer: KindCell, width: 104 },
  { colId: 'source', headerName: 'Source', valueGetter: (p) => p.data?.source, width: 96 },
  { colId: 'for', headerName: 'For', cellRenderer: ForCell, width: 176 },
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 220, flex: 1, lockVisible: true },
  { colId: 'where', headerName: 'Where', valueGetter: (p) => p.data?.where, width: 88 },
  { colId: 'units', headerName: 'Units', valueGetter: (p) => p.data?.units, width: 64, ...numericColumn },
  { colId: 'ends', headerName: 'Ends', cellRenderer: EndsCell, width: 136 },
  { colId: 'state', headerName: 'State', cellRenderer: StateCell, width: 88 },
  { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, width: 176, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

export const RESERVED_DEFAULT_COLDEF: ColDef<ReservedRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export const RESERVED_COLUMN_SPECS = RESERVED_COLUMNS.map((c) => ({ key: c.colId as string, label: c.headerName as string, locked: c.colId === 'product' || c.colId === 'action' }))
export const RESERVED_DEFAULT_VISIBLE = RESERVED_COLUMN_SPECS.map((c) => c.key)
