'use client'

/**
 * ISR v2 IN-11 — the grid columns of Quality check. Waiting (I29 On hold, I30 Failed): Product · Shipment · supplier ·
 * Waiting · QC split · Held for · At stake · Photos · QC note · Action. Decided (I31): Product · Shipment · PO · Decision ·
 * Units · From · Reason · Who · When · Stock · Problem. No header ⋮ menu, as every area grid (lead L5).
 */
import type { MouseEvent, ReactElement, RefObject } from 'react'
import { Camera, Clock, MoreHorizontal } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Menu, type MenuItemDef } from '@/design-system/components'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import {
  atStakeOf, decidedProblem, decidedTitle, decidedWarehouse, euro, fromWords, heldDays, splitWords, stockWords, unitsIn, whenWords,
  type DecidedItem, type QcBucket, type QcDetail, type QcRow,
} from './qcModel'
import s from './qc.module.css'

export interface QcVerbs {
  bucket: QcBucket
  now: number
  /** The shipment window over this page (`?shipment=`): the Decided rows. */
  windowHref: (shipmentId: string) => string
  /** IN-12: the row window, THE shipment window on the row's line (`?shipment=&line=`). */
  rowHref: (row: QcRow) => string
  poHref: (poId: string) => string
  pass: (row: QcRow) => void
  scrap: (row: QcRow) => void
  photos: (row: QcRow) => void
  /** The line the address points at (`?line=`): marked. */
  line: string | null
  held: string | null
  details: ReadonlyMap<string, QcDetail>
}

type Cell<T> = ICellRendererParams<T> & { verbs: RefObject<QcVerbs> }
const ownClick = (e: MouseEvent) => e.stopPropagation()

function bound<T>(Render: (p: Cell<T>) => ReactElement | null, verbs: RefObject<QcVerbs>, name: string) {
  const Bound = (p: ICellRendererParams<T>) => <Render {...p} verbs={verbs} />
  Bound.displayName = name
  return Bound
}

function ProductCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  return (
    <IdentityCell
      image={data.image}
      title={(
        <Link href={v.rowHref(data)} scroll={false} onClick={ownClick} data-qc-line={data.id} title={`Open ${data.sku} in its shipment window`}
          className={`nds-cell-title-link${v.line === data.id ? ` ${s.marked}` : ''}`}>
          {data.title}
        </Link>
      )}
      titleAttr={data.title}
      sub={<><span className="nds-cell-sku">{data.sku}</span>{data.variant ? ` · ${data.variant}` : ''}</>}
    />
  )
}

function ShipmentCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  const rest = [data.workOrder && !data.po ? 'Work order' : null, data.supplier, data.warehouse].filter(Boolean).join(' · ')
  return (
    <IdentityCell
      noImage
      title={<Link href={v.rowHref(data)} className="nds-cell-title-link" scroll={false} onClick={ownClick} title="Open the shipment on this line">{data.shipmentTitle}</Link>}
      sub={<span className={s.cut}>{data.po && <>{data.poId ? <Link href={v.poHref(data.poId)} onClick={ownClick} className={s.poLink}>{data.po}</Link> : data.po}{rest ? ' · ' : ''}</>}{rest}</span>}
    />
  )
}

function SplitCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  const words = splitWords(data, v.bucket)
  const [first, ...more] = words.split(' of ')
  return (
    <span className={s.splitCell}>
      <span><b>{first}</b> of {more.join(' of ')}</span>
      <StageBar
        variant="meter" size="sm" label={`${data.sku} quality split`} max={Math.max(1, data.received)}
        segments={[
          { id: 'good', label: 'good', value: data.good, tone: 'good' },
          { id: 'held', label: 'held', value: data.held, tone: 'warn' },
          { id: 'failed', label: 'failed', value: data.failed, tone: 'bad' },
        ]}
        words={<span className="nds-vh">{words}</span>} wordsText={words}
      />
    </span>
  )
}

function HeldForCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  const d = heldDays(data, v.now)
  if (d == null) return <span className={s.muted}>Not known</span>
  const tone = d > 7 ? 'bad' : d >= 3 ? 'warn' : 'good'
  return (
    <span className={s.heldFor} data-tone={tone}>
      <Clock size={13} aria-hidden /> <b>{d} d held</b>
      <StageBar variant="meter" size="sm" label={`${data.sku} days held`} max={14} segments={[{ id: 'd', label: 'days', value: Math.min(d, 14), tone }]}
        words={<span className="nds-vh">{d} days</span>} wordsText={`${d} days`} />
    </span>
  )
}

function StakeCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  const c = atStakeOf(data, v.bucket)
  return <span className={c == null ? s.muted : s.num}>{euro(c)}</span>
}

function NoteCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  return (
    <span className={s.noteCell}>
      {data.photos.length > 0 ? (
        <Button size="sm" variant="quiet" onClick={(e) => { ownClick(e); v.photos(data) }} aria-label={`${data.photos.length} photos of ${data.sku}`} title="Look at the photos">
          <Camera size={14} aria-hidden /> {data.photos.length}
        </Button>
      ) : <span className={s.muted} title="No photos">0</span>}
      <span className={s.note} title={data.note ?? undefined}>{data.note ?? <span className={s.muted}>No note</span>}</span>
    </span>
  )
}

function ActionCell({ data, verbs }: Cell<QcRow>) {
  const v = verbs.current
  if (!data || !v) return null
  const n = unitsIn(data, v.bucket)
  const items: MenuItemDef[] = [
    v.bucket === 'HELD'
      ? { id: 'scrap', label: `Scrap ${data.held} held…`, onSelect: () => v.scrap(data), disabled: !!v.held, description: v.held ?? undefined }
      : { id: 'pass', label: `Pass ${data.failed} failed…`, onSelect: () => v.pass(data), disabled: !!v.held, description: v.held ?? undefined },
    ...(data.photos.length ? [{ id: 'photos', label: `Photos (${data.photos.length})`, onSelect: () => v.photos(data) }] : []),
    { id: 'open', label: 'Open the line', href: v.rowHref(data) },
  ]
  return (
    <span className={s.actionCell} onClick={ownClick}>
      {v.bucket === 'HELD'
        ? <Button size="sm" variant="primary" onClick={() => v.pass(data)} heldReason={v.held}>Pass {n}</Button>
        : <Button size="sm" variant="danger-outline" onClick={() => v.scrap(data)} heldReason={v.held}>Scrap {n}…</Button>}
      <Menu label={<MoreHorizontal size={15} aria-hidden />} items={items} align="right" triggerProps={{ className: 'nds-btn sm', 'aria-label': `More for ${data.sku}` }} />
    </span>
  )
}

export const QC_COLUMN_SPECS = [
  { key: 'product', label: 'Product', locked: true },
  { key: 'shipment', label: 'Shipment · supplier' },
  { key: 'split', label: 'Waiting · QC split' },
  { key: 'heldFor', label: 'Held for' },
  { key: 'stake', label: 'At stake' },
  { key: 'note', label: 'Photos · QC note' },
  { key: 'action', label: 'Action' },
] as const
export const QC_DEFAULT_COLUMNS: readonly string[] = QC_COLUMN_SPECS.map((c) => c.key)

export function qcColumns(verbs: RefObject<QcVerbs>): ColDef<QcRow>[] {
  const cols: ColDef<QcRow>[] = [
    { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.sku ?? '', cellRenderer: bound(ProductCell, verbs, 'QcProductCell'), minWidth: 200, width: 230, flex: 1, lockPosition: 'left' },
    { colId: 'shipment', headerName: 'Shipment · supplier', valueGetter: (p) => p.data?.shipmentTitle ?? '', cellRenderer: bound(ShipmentCell, verbs, 'QcShipmentCell'), minWidth: 220, width: 270, flex: 1 },
    { colId: 'split', headerName: 'Waiting · QC split', valueGetter: (p) => (p.data ? unitsIn(p.data, verbs.current?.bucket ?? 'HELD') : 0), cellRenderer: bound(SplitCell, verbs, 'QcSplitCell'), minWidth: 160, width: 160 },
    { colId: 'heldFor', headerName: 'Held for', valueGetter: (p) => p.data?.heldSince ?? 0, cellRenderer: bound(HeldForCell, verbs, 'QcHeldForCell'), minWidth: 140, width: 150 },
    { colId: 'stake', headerName: 'At stake', valueGetter: (p) => (p.data ? atStakeOf(p.data, verbs.current?.bucket ?? 'HELD') ?? 0 : 0), cellRenderer: bound(StakeCell, verbs, 'QcStakeCell'), minWidth: 90, width: 90, type: 'rightAligned' },
    { colId: 'note', headerName: 'Photos · QC note', valueGetter: (p) => p.data?.note ?? '', cellRenderer: bound(NoteCell, verbs, 'QcNoteCell'), minWidth: 200, width: 260, flex: 1 },
    { colId: 'action', headerName: 'Action', cellRenderer: bound(ActionCell, verbs, 'QcActionCell'), minWidth: 130, width: 130, resizable: false },
  ]
  return cols.map((c) => ({ ...c, sortable: false, suppressHeaderMenuButton: true }))
}

// ── Decided ──

function DecidedProduct({ data }: ICellRendererParams<DecidedItem>) {
  if (!data) return null
  const p = data.line.product
  return (
    <IdentityCell image={p?.thumbnailUrl ?? null} title={p?.title ?? data.line.sku}
      sub={<><span className="nds-cell-sku">{data.line.sku}</span>{p?.variant ? ` · ${p.variant}` : ''}</>} />
  )
}

function DecidedShipment({ data, verbs }: Cell<DecidedItem>) {
  const v = verbs.current
  if (!data || !v) return null
  const d = v.details.get(data.shipment.id)
  const po = data.purchaseOrder
  return (
    <IdentityCell
      noImage
      title={<Link href={v.windowHref(data.shipment.id)} className="nds-cell-title-link" scroll={false} onClick={ownClick}>{decidedTitle(data, d)}</Link>}
      sub={<span className={s.cut}>{po && <Link href={v.poHref(po.id)} onClick={ownClick} className={s.poLink}>{po.poNumber}</Link>}{decidedWarehouse(data, d) ? `${po ? ' · ' : ''}${decidedWarehouse(data, d)}` : ''}</span>}
    />
  )
}

function DecisionCell({ data }: ICellRendererParams<DecidedItem>) {
  if (!data) return null
  return data.action === 'passed' ? <Pill tone="info" dot>Passed</Pill> : <Pill tone="danger" dot>Scrapped</Pill>
}

function StockCell({ data, verbs }: Cell<DecidedItem>) {
  const v = verbs.current
  if (!data || !v) return null
  const w = stockWords(data, decidedWarehouse(data, v.details.get(data.shipment.id)))
  return <span className={w === 'No stock moved' ? s.muted : undefined}>{w}</span>
}

function ProblemCell({ data, verbs }: Cell<DecidedItem>) {
  const v = verbs.current
  if (!data || !v) return null
  return <span>{decidedProblem(data, v.details.get(data.shipment.id)) ?? '—'}</span>
}

function WhenCell({ data, verbs }: Cell<DecidedItem>) {
  const v = verbs.current
  if (!data || !v) return null
  return <span title={new Date(data.decidedAt).toLocaleString('en-GB')}>{whenWords(data.decidedAt, v.now)}</span>
}

export const DECIDED_COLUMN_SPECS = [
  { key: 'product', label: 'Product', locked: true },
  { key: 'shipment', label: 'Shipment · PO' },
  { key: 'decision', label: 'Decision' },
  { key: 'units', label: 'Units' },
  { key: 'from', label: 'From' },
  { key: 'reason', label: 'Reason' },
  { key: 'who', label: 'Who' },
  { key: 'when', label: 'When' },
  { key: 'stock', label: 'Stock' },
  { key: 'problem', label: 'Problem' },
] as const
export const DECIDED_DEFAULT_COLUMNS: readonly string[] = DECIDED_COLUMN_SPECS.map((c) => c.key)

export function decidedColumns(verbs: RefObject<QcVerbs>): ColDef<DecidedItem>[] {
  const cols: ColDef<DecidedItem>[] = [
    { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.line.sku ?? '', cellRenderer: DecidedProduct, minWidth: 230, width: 250, flex: 1.2, lockPosition: 'left' },
    { colId: 'shipment', headerName: 'Shipment · PO', valueGetter: (p) => p.data?.shipment.reference ?? '', cellRenderer: bound(DecidedShipment, verbs, 'QcDecidedShipment'), minWidth: 150, width: 160 },
    { colId: 'decision', headerName: 'Decision', valueGetter: (p) => p.data?.action ?? '', cellRenderer: DecisionCell, minWidth: 104, width: 104 },
    { colId: 'units', headerName: 'Units', valueGetter: (p) => p.data?.quantity ?? 0, minWidth: 70, width: 70, type: 'rightAligned' },
    { colId: 'from', headerName: 'From', valueGetter: (p) => (p.data ? fromWords(p.data) : ''), minWidth: 150, width: 150 },
    { colId: 'reason', headerName: 'Reason', valueGetter: (p) => p.data?.reason ?? '—', minWidth: 170, width: 200, flex: 1, tooltipValueGetter: (p) => p.data?.reason ?? null },
    { colId: 'who', headerName: 'Who', valueGetter: (p) => p.data?.decidedBy?.name ?? '—', minWidth: 80, width: 84 },
    { colId: 'when', headerName: 'When', valueGetter: (p) => p.data?.decidedAt ?? '', cellRenderer: bound(WhenCell, verbs, 'QcWhenCell'), minWidth: 110, width: 120 },
    { colId: 'stock', headerName: 'Stock', valueGetter: (p) => p.data?.action ?? '', cellRenderer: bound(StockCell, verbs, 'QcStockCell'), minWidth: 140, width: 150 },
    { colId: 'problem', headerName: 'Problem', valueGetter: (p) => p.data?.action ?? '', cellRenderer: bound(ProblemCell, verbs, 'QcProblemCell'), minWidth: 150, width: 150 },
  ]
  return cols.map((c) => ({ ...c, sortable: false, suppressHeaderMenuButton: true }))
}
