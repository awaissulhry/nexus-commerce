'use client'

/**
 * ISR v2 IN-13 — Inbound › Problems, the grid's columns (board I34; I36 and I37 add Resolution note; the order is
 * look/TABLE-RULES.md's: the product first, actions last and fixed): Product · Reason · What happened · Shipment · supplier ·
 * At stake · Status · reported · (Resolution note) · the next step and, under ⋯, the other ones. The cells read the
 * page's verbs through a ref (never `cellRendererParams`: AG deep-copies it).
 */
import { memo, type MouseEvent, type ReactElement, type RefObject } from 'react'
import { IdentityCell, actionsColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { otherMoves, rowMove, type PageMove, type ProblemRow } from './problemsModel'
import s from './problems.module.css'

export interface ProblemVerbs {
  /** The address that opens the shipment over the list (`?shipment=<id>&tab=problems`). */
  shipmentHref: (id: string) => string
  /** The row's one action: Acknowledge goes at once, the others ask. */
  act: (row: ProblemRow, to: PageMove, asks: boolean) => void
  held: string | null
}

type Cell = ICellRendererParams<ProblemRow> & { verbs: RefObject<ProblemVerbs> }

const ownClick = (e: MouseEvent) => e.stopPropagation()

export const ReasonCell = memo(function ReasonCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  return (
    <span className={s.reason}>
      <b className={s.cut} title={data.reason}>{data.reason}</b>
      {data.source && <Tag tone="neutral">{data.source}</Tag>}
    </span>
  )
})

export const HappenedCell = memo(function HappenedCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  return <IdentityCell noImage title={<span className={s.cut} title={data.happened}>{data.happened}</span>} sub={[data.change, data.again].filter(Boolean).length ? <span className={s.cut} title={[data.change, data.again].filter(Boolean).join(' · ')}>{[data.change, data.again].filter(Boolean).join(' · ')}</span> : undefined} />
})

export const ProductCell = memo(function ProductCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  // A problem of the whole shipment: the empty photo keeps every name in one line.
  if (!data.product) return <RowIdentity row={data} title="Whole shipment" sub="no single line" />
  const p = data.product
  return (
    <RowIdentity
      row={data}
      image={p.photo}
      title={<span className={s.cut} title={data.skus.length > 1 ? data.skus.join(', ') : p.title}>{p.title}</span>}
      sku={p.sku}
      sub={p.variant ? <span className={s.cut} title={p.variant}> · {p.variant}</span> : undefined}
    />
  )
})

function ShipmentCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const from = [data.poNumber && data.poNumber !== data.shipmentName.replace(/^Expected from /, '') ? data.poNumber : null, data.supplier].filter(Boolean).join(' · ') || 'No supplier'
  return (
    <IdentityCell
      noImage
      title={<Link href={v.shipmentHref(data.item.shipment.id)} className="nds-cell-title-link" title="Open the shipment" scroll={false} onClick={ownClick}>{data.shipmentName}</Link>}
      sub={<span className={s.cut} title={from}>{from}</span>}
    />
  )
}

export const StakeCell = memo(function StakeCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  if (!data.money) return <span className="nds-cell-muted">—</span>
  return (
    <span className={s.money}>
      <b>{data.money.main}</b>
      {data.money.original && <span className="nds-cell-sub">{data.money.original}</span>}
    </span>
  )
})

export const StatusCell = memo(function StatusCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  return (
    <IdentityCell
      noImage
      title={<span className={s.nameLine}><Pill tone={data.pill.tone} dot size="sm">{data.pill.word}</Pill><span className="nds-cell-muted">{data.since}</span></span>}
      sub={data.reported}
    />
  )
})

export const NoteCell = memo(function NoteCell({ data }: ICellRendererParams<ProblemRow>) {
  if (!data) return null
  // Every earlier note stands in the hint, the last one in the cell.
  return data.note ? <span className={s.cut} title={data.steps.filter((x) => x.note).map((x) => `${x.what}: ${x.note}`).join('\n') || data.note}>{data.note}</span> : <span className="nds-cell-muted">—</span>
})

function live(Render: (p: Cell) => ReactElement | null, verbs: RefObject<ProblemVerbs>, name: string) {
  const Bound = (p: ICellRendererParams<ProblemRow>) => <Render {...p} verbs={verbs} />
  Bound.displayName = name
  return Bound
}

export const PROBLEM_COLUMN_SPECS = [
  { key: 'product', label: 'Product', locked: true },
  { key: 'reason', label: 'Reason' },
  { key: 'happened', label: 'What happened' },
  { key: 'shipment', label: 'Shipment · supplier' },
  { key: 'stake', label: 'At stake' },
  { key: 'status', label: 'Status · reported' },
  { key: 'note', label: 'Resolution note' },
] as const
export const PROBLEM_DEFAULT_COLUMNS: readonly string[] = PROBLEM_COLUMN_SPECS.map((c) => c.key)

/** The columns. `notes`: the Resolution note column (Disputed, Closed, All — boards I36, I37). */
export function problemColumns(verbs: RefObject<ProblemVerbs>, notes: boolean): ColDef<ProblemRow>[] {
  const cols: ColDef<ProblemRow>[] = [
    { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.product?.sku ?? '', cellRenderer: ProductCell, minWidth: 220, width: 240, flex: 1, lockPosition: 'left' },
    { colId: 'reason', headerName: 'Reason', valueGetter: (p) => p.data?.reason ?? '', cellRenderer: ReasonCell, minWidth: 170, width: 172 },
    { colId: 'happened', headerName: 'What happened', valueGetter: (p) => p.data?.happened ?? '', cellRenderer: HappenedCell, minWidth: 200, width: 240, flex: 1 },
    { colId: 'shipment', headerName: 'Shipment · supplier', valueGetter: (p) => p.data?.shipmentName ?? '', cellRenderer: live(ShipmentCell, verbs, 'ProblemShipmentCell'), minWidth: 200, width: 220 },
    { colId: 'stake', headerName: 'At stake', valueGetter: (p) => (Number.isNaN(p.data?.euroCents) ? null : p.data?.euroCents ?? null), cellRenderer: StakeCell, minWidth: 100, width: 110, type: 'rightAligned' },
    { colId: 'status', headerName: 'Status · reported', valueGetter: (p) => p.data?.pill.word ?? '', cellRenderer: StatusCell, minWidth: 220, width: 230 },
    ...(notes ? [{ colId: 'note', headerName: 'Resolution note', valueGetter: (p: { data?: ProblemRow }) => p.data?.note ?? '', cellRenderer: NoteCell, minWidth: 180, width: 220, flex: 1 } as ColDef<ProblemRow>] : []),
  ]
  return [
    ...cols.map((c) => ({ ...c, sortable: false, suppressHeaderMenuButton: true })),
    actionsColumn<ProblemRow>({
      primary: (row) => {
        const m = rowMove(row.status)
        const v = verbs.current
        return m && v ? [{ id: m.to, label: m.label, onClick: () => v.act(row, m.to, m.asks), disabled: () => v.held }] : []
      },
      items: (row) => {
        const v = verbs.current
        return v ? otherMoves(row.status).map((m) => ({ id: m.to, label: m.label, onSelect: () => v.act(row, m.to, true), disabled: !!v.held, description: v.held ?? undefined })) : []
      },
      menuLabel: (row) => `More for ${row.product?.sku ?? row.shipmentName}`,
    }),
  ]
}
