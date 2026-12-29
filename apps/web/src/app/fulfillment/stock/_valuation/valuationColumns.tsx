'use client'

/**
 * ISR v2 ST-11 — the Valuation sheets' columns (boards S10, S10b). Module constants: the grids get stable identities.
 *   Value now    Product (→ the product window) · On hand · Unit cost · Value · Share · Cost layers →
 *   Turnover     Product · Turnover · Days on hand (amber past half a year, with the number) · Against 10× (fast)
 *   As of        Product · Warehouse · On hand <day> · Today · Value <day> (pieces × the cost of one piece on that day, or today's: said)
 *   Cost layers  Received · From · Units in · Left (bar, "6 left of 10") · Unit cost · Value left · Used up
 */
import type { RefObject } from 'react'
import { ArrowRight, Lock } from 'lucide-react'
import { IdentityCell, SkuTag, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../_lib/money'
import { dayWords, dohSlow, dohWords, ratioWords, type AsOfLocRow, type LayerRow, type TurnoverRow, type ValueMark, type ValueRow } from './valuationModel'
import { PastValueCell } from '../_lib/PastValueCell'
import s from './valuation.module.css'

export interface ValuationGridContext {
  productHref: (sku: string) => string
  layersHref: (sku: string) => string
}
type Ctx = { ref: RefObject<ValuationGridContext> }
type Cell<T> = ICellRendererParams<T, unknown, Ctx>

export const DEFAULT_COLDEF = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
export const SORTABLE_COLDEF = { sortable: true, resizable: true, suppressHeaderMenuButton: true }
export const ROW_ID = (p: { data: { id: string } }) => p.data.id

const NO_COST = 'No cost yet: add the cost in the product sheet. Its units are counted, not valued.'

const MARK_WHY: Record<ValueMark, string> = { Deleted: 'The product is deleted, but these pieces still lie in the warehouse', Parent: 'These pieces are booked on the product itself, not on a size' }

function Product({ sku, title, image, mark, ctx }: { sku: string; title: string; image: string | null; mark?: ValueMark | null; ctx: ValuationGridContext }) {
  const titleNode = sku === '—'
    ? <span>{title}</span>
    : <Link href={ctx.productHref(sku)} className="nds-cell-title-link" scroll={false} title={`Open ${title}`} onClick={(e) => e.stopPropagation()}>{title}</Link>
  return <IdentityCell image={image} noImage={image == null} title={titleNode} sub={<><SkuTag>{sku}</SkuTag>{mark && <span title={MARK_WHY[mark]}><Tag tone="neutral">{mark}</Tag></span>}</>} />
}

function ValueProductCell({ data, context }: Cell<ValueRow>) {
  return data ? <Product sku={data.sku} title={data.title} image={data.thumbnailUrl} mark={data.mark} ctx={context.ref.current!} /> : null
}
function CostCell({ data }: Cell<ValueRow>) {
  if (!data) return null
  return data.cost == null ? <span className={s.warn} title={NO_COST}>no cost</span> : <>{moneyWords(data.cost)}</>
}
function ValueCell({ data }: Cell<ValueRow>) {
  if (!data) return null
  return data.value == null ? <span className={s.muted} title={NO_COST}>—</span> : <b>{moneyWords(data.value)}</b>
}
function ShareCell({ data }: Cell<ValueRow>) {
  return !data || data.share == null ? <span className={s.muted}>—</span> : <>{data.share.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</>
}
function LayersCell({ data, context }: Cell<ValueRow>) {
  if (!data) return null
  return <Link href={context.ref.current!.layersHref(data.sku)} className={s.rowLink} scroll={false}>Cost layers <ArrowRight size={13} aria-hidden /></Link>
}

export const VALUE_COLUMNS: ColDef<ValueRow>[] = [
  // 756 px in all: they stand whole in the 774 px beside "By warehouse" on a screen of 1280.
  { colId: 'product', headerName: 'Product', cellRenderer: ValueProductCell, minWidth: 260, flex: 1, lockVisible: true },
  { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand, width: 88, ...numericColumn },
  { colId: 'cost', headerName: 'Unit cost', headerTooltip: 'The product’s unit cost: the same cost the Overview values stock with', cellRenderer: CostCell, width: 104, ...numericColumn },
  { colId: 'value', headerName: 'Value', cellRenderer: ValueCell, width: 112, ...numericColumn },
  { colId: 'share', headerName: 'Share', cellRenderer: ShareCell, width: 80, ...numericColumn },
  { colId: 'layers', headerName: '', cellRenderer: LayersCell, width: 112 },
]

function TurnProductCell({ data, context }: Cell<TurnoverRow>) {
  return data ? <Product sku={data.sku} title={data.title} image={data.thumbnailUrl} ctx={context.ref.current!} /> : null
}
function RatioCell({ data }: Cell<TurnoverRow>) {
  if (!data) return null
  return data.ratio == null ? <span className={s.muted} title={data.why ?? undefined}>—</span> : <b>{ratioWords(data.ratio)}</b>
}
function DohCell({ data }: Cell<TurnoverRow>) {
  if (!data) return null
  if (data.doh == null) return <span className={s.muted} title={data.why ?? undefined}>—</span>
  return <span className={dohSlow(data.doh) ? s.warn : undefined} title={dohSlow(data.doh) ? 'Slow: more than half a year of stock at this pace' : undefined}>{dohWords(data.doh)}</span>
}
function AgainstCell({ data }: Cell<TurnoverRow>) {
  if (!data || data.ratio == null) return null
  const pct = Math.max(0, Math.min(100, (data.ratio / 10) * 100))
  return <span className={s.track} aria-hidden><span className={s.fill} style={{ width: `${pct}%` }} /></span>
}

export const TURNOVER_COLUMNS: ColDef<TurnoverRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: TurnProductCell, minWidth: 240, flex: 1, sortable: false },
  { colId: 'ratio', headerName: 'Turnover', field: 'ratio', cellRenderer: RatioCell, width: 112, ...numericColumn },
  { colId: 'doh', headerName: 'Days on hand', field: 'doh', cellRenderer: DohCell, width: 132, ...numericColumn },
  { colId: 'against', headerName: 'Against 10× (fast)', cellRenderer: AgainstCell, width: 180, sortable: false },
]

function AsOfProductCell({ data, context }: Cell<AsOfLocRow>) {
  return data ? <Product sku={data.sku} title={data.title} image={null} ctx={context.ref.current!} /> : null
}
function WarehouseCell({ data }: Cell<AsOfLocRow>) {
  if (!data) return null
  return data.fba
    ? <span className={s.lockLabel} title="Amazon’s number, read only; never valued here or added"><Lock size={11} aria-hidden /> {data.code}</span>
    : <b>{data.code}</b>
}
function ThenCell({ data }: Cell<AsOfLocRow>) {
  if (!data) return null
  return (
    <span className={s.thenCell}>
      {!data.exact && <span title="The movements cannot explain this product’s number: worked back from today, it may be off."><Tag tone="warning">worked back</Tag></span>}
      <b>{data.then.toLocaleString('en-GB')}</b>
    </span>
  )
}
function AsOfValueCell({ data }: Cell<AsOfLocRow>) {
  if (!data) return null
  return data.fba ? <span className={s.muted} title="Amazon’s number, read only; never valued here">—</span> : <PastValueCell units={data.then} cost={data.cost} />
}

export function asOfColumns(dayLabel: string): ColDef<AsOfLocRow>[] {
  return [
    { colId: 'product', headerName: 'Product', cellRenderer: AsOfProductCell, minWidth: 260, flex: 1 },
    { colId: 'code', headerName: 'Warehouse', cellRenderer: WarehouseCell, width: 160 },
    { colId: 'then', headerName: `On hand ${dayLabel}`, cellRenderer: ThenCell, width: 190, ...numericColumn },
    { colId: 'now', headerName: 'Today', valueGetter: (p) => p.data?.now ?? '—', width: 100, ...numericColumn },
    { colId: 'value', headerName: `Value ${dayLabel}`, headerTooltip: 'Pieces on that day × the cost of one piece on that day, without VAT', cellRenderer: AsOfValueCell, width: 140, ...numericColumn },
  ]
}

function ReceivedCell({ data }: Cell<LayerRow>) {
  return data ? <>{dayWords(data.receivedAt, new Date(data.receivedAt).getUTCFullYear() !== new Date().getUTCFullYear())}</> : null
}
function LeftCell({ data }: Cell<LayerRow>) {
  if (!data) return null
  const pct = data.unitsIn > 0 ? Math.max(0, Math.min(100, (data.left / data.unitsIn) * 100)) : 0
  return (
    <span className={s.units}>
      <span className={s.track} aria-hidden><span className={s.fill} style={{ width: `${pct}%` }} /></span>
      <span><b>{data.left.toLocaleString('en-GB')}</b> left of {data.unitsIn.toLocaleString('en-GB')}</span>
    </span>
  )
}
function UsedCell({ data }: Cell<LayerRow>) {
  return data?.usedUp ? <Tag tone="neutral">Used up</Tag> : null
}

export const LAYER_COLUMNS: ColDef<LayerRow>[] = [
  { colId: 'received', headerName: 'Received', cellRenderer: ReceivedCell, width: 120 },
  { colId: 'from', headerName: 'From', valueGetter: (p) => p.data?.from, minWidth: 200, flex: 1 },
  { colId: 'in', headerName: 'Units in', valueGetter: (p) => p.data?.unitsIn, width: 100, ...numericColumn },
  { colId: 'left', headerName: 'Left', cellRenderer: LeftCell, minWidth: 220, flex: 1 },
  { colId: 'cost', headerName: 'Unit cost', valueGetter: (p) => (p.data ? moneyWords(p.data.unitCost) : ''), width: 120, ...numericColumn },
  { colId: 'valueLeft', headerName: 'Value left', valueGetter: (p) => (p.data ? moneyWords(p.data.valueLeft) : ''), width: 130, ...numericColumn },
  { colId: 'used', headerName: '', cellRenderer: UsedCell, width: 110 },
]

export function columnSpecs<T>(cols: readonly ColDef<T>[]) {
  return cols.map((c) => ({ key: c.colId as string, label: (c.headerName as string) || 'Cost layers link', locked: !!c.lockVisible }))
}
