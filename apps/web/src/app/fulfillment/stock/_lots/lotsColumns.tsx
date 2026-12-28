'use client'

/**
 * ISR v2 ST-9 — the three sheets' columns (boards S08, S08b):
 *   Lots      Lot (+ supplier lot) · Product (→ the product window) · Units (bar, "4 left of 10") · Received · Expires
 *             ("in 12 d · 26 Dec", amber ≤ 30 d, red past) · Status (Recalled · RC-… → the recall; Active; Used up;
 *             Expired) · Trace
 *   Recalls   Recall · Product · Lot · Reason · Opened (by, and closed by) · Status · Close (open ones)
 *   Serials   Serial · Product · Lot · Status · Where / order · Trace (the serial's lot)
 */
import { memo, type RefObject } from 'react'
import { ShieldAlert, Waypoints } from 'lucide-react'
import { IdentityCell, SkuTag, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { STATUS_WORDS, dayWords, openedWords, recallRef, type LotRow, type RecallRow, type SerialRow } from './lotsModel'
import s from './lots.module.css'

export interface LotsGridContext {
  now: number
  productHref: (sku: string) => string
  recallHref: (id: string) => string
  /** Why Close cannot run now (permission, a write running); null = it can. */
  held: string | null
  onTrace: (term: string) => void
  onClose: (row: RecallRow) => void
}

type Ctx = { ref: RefObject<LotsGridContext> }
type Cell<T> = ICellRendererParams<T, unknown, Ctx>

const STATUS_TONE = { recalled: 'danger', expired: 'danger', active: 'info', used: 'neutral' } as const
const SERIAL_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = { AVAILABLE: 'info', RESERVED: 'info', SHIPPED: 'neutral', RETURNED: 'warning', DISPOSED: 'neutral' }

function ProductLink({ sku, title, image, ctx }: { sku: string; title: string; image: string | null; ctx: LotsGridContext }) {
  return (
    <IdentityCell
      image={image}
      title={<Link href={ctx.productHref(sku)} className="nds-cell-title-link" scroll={false} title={`Open ${title}`} onClick={(e) => e.stopPropagation()}>{title}</Link>}
      sub={<SkuTag>{sku}</SkuTag>}
    />
  )
}

/** "4 left of 10" with its bar. */
export function UnitsLeft({ left, of }: { left: number; of: number }) {
  const pct = of > 0 ? Math.max(0, Math.min(100, (left / of) * 100)) : 0
  return (
    <span className={s.units}>
      <span className={s.track} aria-hidden><span className={s.fill} style={{ width: `${pct}%` }} /></span>
      <span><b>{left.toLocaleString('en-GB')}</b> left of {of.toLocaleString('en-GB')}</span>
    </span>
  )
}

/** "in 12 d · 26 Dec" (amber within 30 days, red once past), "No expiry". */
export function ExpiryWords({ row, now }: { row: LotRow; now: number }) {
  if (!row.expiresAt || row.days == null) return <span className={s.muted}>No expiry</span>
  const cls = row.expiryTone === 'danger' ? s.danger : row.expiryTone === 'warning' ? s.warn : undefined
  const when = row.days < 0 ? `${-row.days} d ago` : row.days === 0 ? 'today' : `in ${row.days} d`
  return <span className={cls}><b>{row.days < 0 ? 'Expired' : when}</b>{row.days < 0 ? ` ${when}` : ''} · {dayWords(row.expiresAt, now)}</span>
}

export function LotStatusTag({ row, ctx }: { row: LotRow; ctx: LotsGridContext }) {
  if (row.status === 'recalled' && row.recallId) {
    return (
      <Link href={ctx.recallHref(row.recallId)} className={s.recalledLink} onClick={(e) => e.stopPropagation()}>
        <Tag tone="danger">Recalled · {recallRef(row.recallId)}</Tag>
      </Link>
    )
  }
  return <Tag tone={STATUS_TONE[row.status]}>{STATUS_WORDS[row.status]}</Tag>
}

const TraceButton = ({ term, label, ctx }: { term: string; label: string; ctx: LotsGridContext }) => (
  <span onClick={(e) => e.stopPropagation()}>
    <Button size="sm" aria-label={`Trace ${label}`} onClick={() => ctx.onTrace(term)}><Waypoints size={13} aria-hidden /> Trace</Button>
  </span>
)

// ── Lots ──

const LotCell = memo(function LotCell({ data }: Cell<LotRow>) {
  if (!data) return null
  return <span className={s.twoLine}><span className={s.mono}>{data.lotNumber}</span>{data.supplierLot && <span className={s.sub}>supplier lot {data.supplierLot}</span>}</span>
})
const LotProductCell = memo(function LotProductCell({ data, context }: Cell<LotRow>) {
  const ctx = context?.ref.current
  return data && ctx ? <ProductLink sku={data.sku} title={data.title} image={data.image} ctx={ctx} /> : null
})
const LotUnitsCell = memo(function LotUnitsCell({ data }: Cell<LotRow>) { return data ? <UnitsLeft left={data.left} of={data.of} /> : null })
const LotReceivedCell = memo(function LotReceivedCell({ data, context }: Cell<LotRow>) { return data && context ? <span>{dayWords(data.receivedAt, context.ref.current.now)}</span> : null })
const LotExpiresCell = memo(function LotExpiresCell({ data, context }: Cell<LotRow>) { return data && context ? <ExpiryWords row={data} now={context.ref.current.now} /> : null })
const LotStatusCell = memo(function LotStatusCell({ data, context }: Cell<LotRow>) {
  const ctx = context?.ref.current
  return data && ctx ? <LotStatusTag row={data} ctx={ctx} /> : null
})
const LotTraceCell = memo(function LotTraceCell({ data, context }: Cell<LotRow>) {
  const ctx = context?.ref.current
  return data && ctx ? <TraceButton term={data.lotNumber} label={data.lotNumber} ctx={ctx} /> : null
})

export const LOT_COLUMNS: ColDef<LotRow>[] = [
  { colId: 'lot', headerName: 'Lot', cellRenderer: LotCell, width: 176 },
  { colId: 'product', headerName: 'Product', cellRenderer: LotProductCell, minWidth: 240, flex: 1, lockVisible: true },
  { colId: 'units', headerName: 'Units', cellRenderer: LotUnitsCell, width: 176 },
  { colId: 'received', headerName: 'Received', cellRenderer: LotReceivedCell, width: 96 },
  { colId: 'expires', headerName: 'Expires', cellRenderer: LotExpiresCell, width: 200 },
  { colId: 'status', headerName: 'Status', cellRenderer: LotStatusCell, width: 164 },
  { colId: 'trace', headerName: '', cellRenderer: LotTraceCell, width: 110, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

// ── Recalls ──

const RecallRefCell = memo(function RecallRefCell({ data, context }: Cell<RecallRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <Link href={ctx.recallHref(data.id)} className={`nds-cell-title-link ${s.mono}`} scroll={false} onClick={(e) => e.stopPropagation()}>{data.ref}</Link>
})
const RecallProductCell = memo(function RecallProductCell({ data, context }: Cell<RecallRow>) {
  const ctx = context?.ref.current
  return data && ctx ? <ProductLink sku={data.sku} title={data.title} image={data.image} ctx={ctx} /> : null
})
const RecallOpenedCell = memo(function RecallOpenedCell({ data, context }: Cell<RecallRow>) { return data && context ? <span>{openedWords(data, context.ref.current.now)}</span> : null })
const RecallStatusCell = memo(function RecallStatusCell({ data }: Cell<RecallRow>) { return data ? <Tag tone={data.open ? 'danger' : 'neutral'}>{data.open ? 'Open' : 'Closed'}</Tag> : null })
const RecallCloseCell = memo(function RecallCloseCell({ data, context }: Cell<RecallRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.open) return <span className={s.muted}>—</span>
  return <span onClick={(e) => e.stopPropagation()}><Button size="sm" heldReason={ctx.held} aria-label={`Close the recall on ${data.lotNumber}`} onClick={() => ctx.onClose(data)}>Close</Button></span>
})

export const RECALL_COLUMNS: ColDef<RecallRow>[] = [
  { colId: 'ref', headerName: 'Recall', cellRenderer: RecallRefCell, width: 110 },
  { colId: 'product', headerName: 'Product', cellRenderer: RecallProductCell, minWidth: 240, flex: 1, lockVisible: true },
  { colId: 'lot', headerName: 'Lot', valueGetter: (p) => p.data?.lotNumber, width: 120, cellClass: s.mono },
  { colId: 'reason', headerName: 'Reason', valueGetter: (p) => (p.data ? `“${p.data.reason}”` : ''), width: 210 },
  { colId: 'opened', headerName: 'Opened', cellRenderer: RecallOpenedCell, minWidth: 260, flex: 1 },
  { colId: 'status', headerName: 'Status', cellRenderer: RecallStatusCell, width: 110 },
  { colId: 'close', headerName: '', cellRenderer: RecallCloseCell, width: 100, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

// ── Serials ──

const SerialProductCell = memo(function SerialProductCell({ data, context }: Cell<SerialRow>) {
  const ctx = context?.ref.current
  return data && ctx ? <ProductLink sku={data.sku} title={data.title} image={data.image} ctx={ctx} /> : null
})
const SerialStateCell = memo(function SerialStateCell({ data }: Cell<SerialRow>) { return data ? <Tag tone={SERIAL_TONE[data.state] ?? 'neutral'}>{data.stateWord}</Tag> : null })
const SerialTraceCell = memo(function SerialTraceCell({ data, context }: Cell<SerialRow>) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return data.lotNumber ? <TraceButton term={data.lotNumber} label={`${data.serial} (lot ${data.lotNumber})`} ctx={ctx} /> : <span className={s.muted}>No lot</span>
})

export const SERIAL_COLUMNS: ColDef<SerialRow>[] = [
  { colId: 'serial', headerName: 'Serial', valueGetter: (p) => p.data?.serial, width: 150, cellClass: s.mono },
  { colId: 'product', headerName: 'Product', cellRenderer: SerialProductCell, minWidth: 240, flex: 1, lockVisible: true },
  { colId: 'lot', headerName: 'Lot', valueGetter: (p) => p.data?.lotNumber ?? '—', width: 120, cellClass: s.mono },
  { colId: 'state', headerName: 'Status', cellRenderer: SerialStateCell, width: 130 },
  { colId: 'where', headerName: 'Where / order', valueGetter: (p) => p.data?.where, minWidth: 180, flex: 1 },
  { colId: 'trace', headerName: '', cellRenderer: SerialTraceCell, width: 110, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

export const LOTS_DEFAULT_COLDEF = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export function columnSpecs<T>(cols: readonly ColDef<T>[]) {
  return cols.map((c) => ({ key: c.colId as string, label: (c.headerName as string) || 'Action', locked: !!c.lockVisible }))
}

export const RecallIcon = ShieldAlert
