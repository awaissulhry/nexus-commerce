'use client'

/**
 * Outbound › Removals — the list's columns: Removal (with the day) · Pieces (the first SKU, "+n more" opens the rest) · State ·
 * Asked · Shipped · Disposed · Cancelled · Parcels · Received by us. Read-only cells; a row opens its window.
 */
import { memo, type RefObject } from 'react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { TYPE_WORDS, askedWords, lineItems, parcelCell, receivedWords, statusTone, type Removal } from './removalsModel'
import s from './removals.module.css'

export interface RemovalVerbs { hrefOf: (r: Removal) => string }
type Cell = ICellRendererParams<Removal> & { verbs: RefObject<RemovalVerbs> }

export const RemovalCell = memo(function RemovalCell({ data, verbs }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<Link href={verbs.current?.hrefOf(data) ?? '#'} className="nds-cell-title-link" scroll={false}>{data.orderId}</Link>} sub={[askedWords(data), data.account].filter(Boolean).join(' · ')} />
})

export const PiecesCell = memo(function PiecesCell({ data }: Cell) {
  return data ? <OrderLine lines={lineItems(data)} /> : null
})

export const StateCell = memo(function StateCell({ data }: { data?: Removal }) {
  return data ? <IdentityCell noImage title={<Tag tone={statusTone(data.status)}>{data.statusWords}</Tag>} sub={TYPE_WORDS[data.type]} /> : null
})

export const ParcelsCell = memo(function ParcelsCell({ data }: { data?: Removal }) {
  if (!data) return null
  const p = parcelCell(data)
  return <IdentityCell noImage title={<span className={s.plain}>{p.words}</span>} sub={p.sub ? <span className={p.todo ? s.todo : undefined}>{p.sub}</span> : undefined} />
})

const number = (colId: string, headerName: string, value: (r: Removal) => number, width: number): ColDef<Removal> => ({
  colId, headerName, valueGetter: (p) => (p.data ? value(p.data) : ''), valueFormatter: (p) => (typeof p.value === 'number' ? p.value.toLocaleString('en-GB') : ''), type: 'rightAligned', minWidth: width, width,
})

export function removalColumns(verbs: RefObject<RemovalVerbs>): ColDef<Removal>[] {
  const cellRendererParams = { verbs }
  return [
    { colId: 'removal', headerName: 'Removal', valueGetter: (p) => p.data?.orderId ?? '', cellRenderer: RemovalCell, cellRendererParams, minWidth: 150, flex: 0.9, lockPosition: 'left' },
    { colId: 'pieces', headerName: 'Pieces', valueGetter: (p) => p.data?.lines[0]?.sku ?? '', cellRenderer: PiecesCell, minWidth: 220, flex: 1.8 },
    { colId: 'state', headerName: 'State', valueGetter: (p) => p.data?.statusWords ?? '', cellRenderer: StateCell, minWidth: 144, flex: 0.8 },
    number('asked', 'Asked', (r) => r.total.asked, 76),
    number('shipped', 'Shipped', (r) => r.total.shipped, 84),
    number('disposed', 'Disposed', (r) => r.total.disposed, 88),
    number('cancelled', 'Cancelled', (r) => r.total.cancelled, 92),
    { colId: 'parcels', headerName: 'Parcels', valueGetter: (p) => (p.data ? parcelCell(p.data).words : ''), cellRenderer: ParcelsCell, minWidth: 124, flex: 0.7 },
    { colId: 'received', headerName: 'Received by us', valueGetter: (p) => (p.data ? receivedWords(p.data) : ''), type: 'rightAligned', minWidth: 118, width: 118 },
  ]
}
export const REMOVAL_DEFAULT_COLDEF: ColDef<Removal> = { suppressHeaderMenuButton: true, sortable: false }
