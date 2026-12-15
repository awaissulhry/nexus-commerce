'use client'

/**
 * Replenishment › Suggestions — the grid's columns (board R01): Product · Supply status · Order by · Cover · sales ·
 * Stock · coming · Suggested · value · Supplier · Action (+ Safety stock · EOQ · lead time and ASIN, off by default).
 * Built once; the cells read the page's verbs through a ref, with the row's own data, so they always act on the row they
 * sit in. The page sorts (the Sort chip, multi-sort in `?sorts=`): no column sorts on the client, so a family never
 * breaks apart.
 *
 *   family row   the parent: the size that sets its supply level (X09), worst order-by, SUM of speed, stock, sales, order qty and value,
 *                "Draft PO · n" (the family's SKUs that need an order, in the bulk dialog)
 *   SKU row      Draft PO (one press, one draft) · Work order (made in-house) · Set supplier (opens the window on its
 *                Supplier tab) · Open PO-2655 (already on a draft: the decision sticks, the row is dimmed) + "…"
 */
import { Fragment, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Clock, MoreHorizontal, ShoppingCart, Wrench } from 'lucide-react'
import { DetailPopover, Menu } from '@/design-system/components'
import { IdentityCell, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import {
  coverWords, euros, foreignWords, moneyOrDash, noSupplier, openDraftOf, orderByDay, orderByWords,
  qtyReason, round1, rowValueCents, speedWords, supplierWords, whyEventNote, whyLines,
  type DisplayRow, type Family, type SuggestionRow,
} from './suggestionsModel'
import { SuggestionSupplyCell } from './supplyParts'
import s from './suggestions.module.css'

export interface RowVerbs {
  /** Draft PO / Work order for one SKU (one press, one keyed request). */
  draft: (row: SuggestionRow) => void
  /** The family's SKUs that need an order, in the bulk dialog. */
  draftFamily: (family: Family) => void
  dismiss: (row: SuggestionRow) => void
  toggleFamily: (familyId: string) => void
  /** The address that opens the `?sku=` window (on a tab). */
  windowHref: (sku: string, tab?: string) => string
  /** Opens the `?sku=` window (on a tab) over the list. */
  open: (sku: string, tab?: string) => void
  /** A product id whose write is running. */
  busy: ReadonlySet<string>
  /** The person may not draft (or a write runs): the reason, else null. */
  heldReason: string | null
  /** The Sales column's window, days. */
  salesDays: number
  /** Units sold per SKU in that window (only when it is not 30 d); null = use the read's 30 d. */
  sales: Readonly<Record<string, number>> | null
}

type Cell = ICellRendererParams<DisplayRow> & { verbs: RefObject<RowVerbs> }

/** A control in a cell acts alone: the click never reaches the row. */
const own = (e: MouseEvent) => e.stopPropagation()

const soldOf = (v: RowVerbs, r: SuggestionRow) => (v.sales ? v.sales[r.sku] ?? 0 : r.unitsSold30d)

function Stack({ main, sub, num }: { main: ReactNode; sub?: ReactNode; num?: boolean }) {
  return (
    <div className={`${s.cellStack}${num ? ` ${s.num}` : ''}`}>
      <span className={s.cellMain}>{main}</span>
      {sub != null && <span className={s.cellSub}>{sub}</span>}
    </div>
  )
}

function channelsWords(r: SuggestionRow): string {
  const by = new Map<string, Set<string>>()
  for (const c of r.channelCover ?? []) {
    const name = c.channel === 'AMAZON' ? 'Amazon' : c.channel === 'EBAY' ? 'eBay' : c.channel.charAt(0) + c.channel.slice(1).toLowerCase()
    if (!by.has(name)) by.set(name, new Set())
    if (c.marketplace && c.marketplace !== 'GLOBAL') by.get(name)!.add(c.marketplace)
  }
  return [...by.entries()].map(([n, m]) => (m.size ? `${n} ${[...m].join(' · ')}` : n)).join(' · ')
}

function ProductCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  if (data.kind === 'family') {
    const f = data.family
    return (
      <div className={s.familyName}>
        <Button size="xs" variant="quiet" className="icon" aria-label={`${data.expanded ? 'Fold' : 'Unfold'} ${f.name}`} aria-expanded={data.expanded} onClick={(e) => { own(e); v.toggleFamily(f.id) }}>
          {data.expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </Button>
        <IdentityCell image={f.thumbnailUrl} title={f.name} sub={`${f.needing} of ${f.variations} sizes need stock`} />
      </div>
    )
  }
  const r = data.row
  const method = r.fulfillmentMethod === 'FBA' ? 'FBA' : r.isManufactured ? 'Made in-house' : 'Own warehouse'
  // The column holds the SKU and one short word; the whole line is in its title.
  const short = r.fulfillmentMethod === 'FBA' ? 'FBA' : r.isManufactured ? 'Made' : 'Own'
  const title = r.parentId && r.parentName ? r.name.replace(r.parentName, '').replace(/^\s*[·\-–]\s*/, '') || r.name : r.name
  return (
    <IdentityCell
      image={r.thumbnailUrl ?? r.parentThumbnailUrl ?? null}
      title={<Link href={v.windowHref(r.sku)} scroll={false} className="nds-cell-title-link" title="Open the SKU window" onClick={own}>{title}</Link>}
      sub={(
        <span className={s.productSub} title={[r.sku, method, channelsWords(r)].filter(Boolean).join(' · ')}>
          <span className={s.mono}>{r.sku}</span>
          <Tag tone={r.fulfillmentMethod === 'FBA' ? 'info' : 'neutral'}>{short}</Tag>
          <span className={s.productChannels}>{channelsWords(r)}</span>
        </span>
      )}
    />
  )
}

/** X09: level + cover, then what the other pages do about the SKU (the cell's one link). */
function SupplyStatusCell({ data }: ICellRendererParams<DisplayRow>) {
  return <SuggestionSupplyCell data={data} />
}

function OrderByMark({ days, words }: { days: number | null | undefined; words: string }) {
  if (days != null && days < 0) return <span className={s.late}><AlertTriangle size={13} aria-hidden />{words}</span>
  if (days != null && days <= 7) return <span className={s.soon}><Clock size={13} aria-hidden />{words}</span>
  return <span>{words}</span>
}

function OrderByCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data) return null
  if (data.kind === 'family') {
    const d = data.family.worstOrderBy
    return <Stack main={d == null ? '—' : d < 0 ? `worst ${Math.abs(d)} d late` : `soonest in ${d} d`} />
  }
  const r = data.row
  return <Stack main={<OrderByMark days={r.orderByInDays} words={orderByWords(r)} />} sub={orderByDay(r) ?? undefined} />
}

function CoverCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  if (data.kind === 'family') {
    const f = data.family
    return <Stack main={`${round1(f.velocity)} a day`} sub={`${f.childIds.length} sizes · ${f.sold} in 30 d`} />
  }
  const r = data.row
  return <Stack main={coverWords(r)} sub={speedWords(r.velocity, soldOf(v, r), v.sales ? v.salesDays : 30)} />
}

function comingWords(r: SuggestionRow) {
  const po = (r.openPurchaseOrders ?? []).find(p => p.countsAsSupply !== false && p.remainingUnits > 0) ?? openDraftOf(r)
  const coming = Math.max(0, r.effectiveStock - r.currentStock)
  if (po) {
    return (
      <>+{po.remainingUnits || coming} · <Link href={`/fulfillment/purchase-orders/${encodeURIComponent(po.purchaseOrderId)}`} className="nds-cell-title-link" title={`Open ${po.poNumber}`} onClick={own}>{po.poNumber}</Link></>
    )
  }
  if (coming > 0) return `+${coming} · inbound`
  return 'none coming'
}

function StockCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data) return null
  if (data.kind === 'family') return <Stack num main={data.family.stock} sub="all sizes" />
  const r = data.row
  const where = r.fbaStock > 0 ? `Own ${r.fbmStock} · FBA ${r.fbaStock}` : null
  return <Stack num main={r.currentStock} sub={where ? <>{where} · {comingWords(r)}</> : comingWords(r)} />
}

function WhyButton({ r, href }: { r: SuggestionRow; href: string }) {
  const note = whyEventNote(r)
  return (
    <span onClick={own}>
      <DetailPopover trigger="Why?" triggerLabel={`Why ${r.reorderQuantity} for ${r.sku}`} label={`Why ${r.reorderQuantity} · ${r.sku}`}>
        <div className={s.popBody}>
          <span className={s.popTitle}>Why {r.reorderQuantity} · {r.sku}</span>
          <dl className={s.why}>
            {whyLines(r).map((l, i) => (
              <Fragment key={i}>
                <dt className={l.strong ? s.whyStrong : undefined}>{l.words}</dt>
                <dd className={l.strong ? s.whyStrong : undefined}>{l.value}</dd>
              </Fragment>
            ))}
          </dl>
          {note && <p className={s.whyNote}>{note}</p>}
          <Link href={href} scroll={false} className="nds-cell-title-link">Open the window</Link>
        </div>
      </DetailPopover>
    </span>
  )
}

function SuggestedCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  if (data.kind === 'family') {
    const f = data.family
    return <Stack num main={<span className={s.strong}>{f.orderQty}</span>} sub={`${euros(f.valueCents)}${f.noCost ? ` + ${f.noCost} no cost` : ''} · sum to order`} />
  }
  const r = data.row
  const draft = openDraftOf(r)
  const value = rowValueCents(r)
  const foreign = foreignWords(r)
  return (
    <Stack
      num
      main={<span className={s.qtyLine}><span className={s.strong}>{r.reorderQuantity}</span><WhyButton r={r} href={v.windowHref(r.sku, 'overview')} /></span>}
      sub={draft ? `In ${draft.poNumber}` : value == null ? `no cost · ${qtyReason(r)}` : `${moneyOrDash(value)} landed${foreign ? ` ${foreign}` : ''} · ${qtyReason(r)}`}
    />
  )
}

function SupplierCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data) return null
  if (data.kind === 'family') return <Stack main={data.family.mixedSuppliers ? 'Several suppliers' : data.family.supplierName ?? '—'} />
  const r = data.row
  if (noSupplier(r)) return <Stack main={<Pill tone="warning">No supplier</Pill>} sub="pick one in the window" />
  // R01: the supplier's whole name, on two lines when it needs them (never "Shenzhen…").
  const name = supplierWords(r)
  return (
    <div className={s.cellStack} title={name}>
      <span className={s.clamp2}>{name}</span>
      <span className={s.cellSub}>{r.isManufactured ? 'work order' : `lead time ${r.leadTimeDays} d`}</span>
    </div>
  )
}

function MathCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data || data.kind !== 'sku') return null
  const r = data.row
  return <Stack main={`SS ${r.safetyStockUnits ?? '—'} · EOQ ${r.eoqUnits ?? '—'}`} sub={`lead time ${r.leadTimeDays} d${r.moq ? ` · MOQ ${r.moq}` : ''}${r.casePack ? ` · case ${r.casePack}` : ''}`} />
}

function AsinCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data || data.kind !== 'sku') return null
  return <Stack main={<span className={s.mono}>{data.row.amazonAsin ?? '—'}</span>} />
}

/** The row's one action, as the board draws it; the card on a phone draws the same. */
export function RowAction({ r, v, touch }: { r: SuggestionRow; v: RowVerbs; touch?: boolean }) {
  const draft = openDraftOf(r)
  const held = v.busy.has(r.productId) ? 'Working…' : v.heldReason
  if (draft) {
    return <Button size={touch ? 'md' : 'sm'} touch={touch} asChild><Link href={`/fulfillment/purchase-orders/${encodeURIComponent(draft.purchaseOrderId)}`} onClick={own}>Open {draft.poNumber}</Link></Button>
  }
  if (noSupplier(r)) {
    return <Button size={touch ? 'md' : 'sm'} touch={touch} asChild><Link href={v.windowHref(r.sku, 'supplier')} scroll={false} onClick={own}>Set supplier</Link></Button>
  }
  const make = r.isManufactured
  return (
    <Button size={touch ? 'md' : 'sm'} touch={touch} variant="primary" heldReason={held} onClick={(e) => { own(e); v.draft(r) }}
      aria-label={`${make ? 'Work order' : 'Draft PO'} for ${r.reorderQuantity} × ${r.sku}`}>
      {make ? <Wrench size={13} aria-hidden /> : <ShoppingCart size={13} aria-hidden />} {make ? 'Work order' : 'Draft PO'}{touch ? ` · ${r.reorderQuantity}` : ''}
    </Button>
  )
}

export function RowMenu({ r, v, touch }: { r: SuggestionRow; v: RowVerbs; touch?: boolean }) {
  return (
    <span onClick={own}>
      <Menu
        touch={touch}
        align="right"
        label={<MoreHorizontal size={15} aria-hidden />}
        triggerProps={{ 'aria-label': `More for ${r.sku}` }}
        items={[
          { id: 'open', label: 'Open the window', onSelect: () => v.open(r.sku) },
          { id: 'forecast', label: 'Forecast and channels', onSelect: () => v.open(r.sku, 'forecast') },
          { id: 'supplier', label: 'Suppliers', onSelect: () => v.open(r.sku, 'supplier') },
          r.recommendationId
            ? { id: 'dismiss', label: 'Dismiss…', onSelect: () => v.dismiss(r), disabled: !!v.heldReason, description: v.heldReason ?? undefined }
            : { id: 'dismiss', label: 'Dismiss…', disabled: true, description: 'This suggestion is not stored yet (a filtered or what-if view): switch back to the plain list to dismiss it.' },
        ]}
      />
    </span>
  )
}

function ActionCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  if (data.kind === 'family') {
    const f = data.family
    return (
      <div className={s.actionCell}>
        <Button size="sm" heldReason={f.needing ? v.heldReason : 'No size of this family needs an order'} onClick={(e) => { own(e); v.draftFamily(f) }}>
          Draft PO · {f.needing}
        </Button>
      </div>
    )
  }
  return (
    <div className={s.actionCell}>
      <RowAction r={data.row} v={v} />
      <RowMenu r={data.row} v={v} />
    </div>
  )
}

/** Every column the Columns dialog lists, in order; `locked` ones cannot be hidden. */
export const COLUMN_SPECS = [
  { key: 'product', label: 'Product', locked: true },
  { key: 'urgency', label: 'Supply status' },
  { key: 'orderBy', label: 'Order by' },
  { key: 'cover', label: 'Cover · sales' },
  { key: 'stock', label: 'On hand · on the way' },
  { key: 'suggested', label: 'Suggested · value' },
  { key: 'supplier', label: 'Supplier' },
  { key: 'math', label: 'Safety stock, EOQ, lead time' },
  { key: 'asin', label: 'ASIN' },
  { key: 'action', label: 'Action', locked: true },
] as const

export const DEFAULT_VISIBLE = ['product', 'urgency', 'orderBy', 'cover', 'stock', 'suggested', 'supplier', 'action']

/** The family row's ground and the dimmed row on a draft, per cell (the DS grid has no row tone yet). */
const cellTone: NonNullable<ColDef<DisplayRow>['cellClass']> = (p) =>
  p.data?.kind === 'family' ? s.familyCell : p.data?.kind === 'sku' && openDraftOf(p.data.row) ? s.dimCell : undefined

export function suggestionColumns(verbs: RefObject<RowVerbs>): ColDef<DisplayRow>[] {
  const p = { verbs }
  const cols: ColDef<DisplayRow>[] = [
    { colId: 'product', headerName: 'Product', minWidth: 225, flex: 1.8, pinned: 'left', lockPinned: true, cellRenderer: ProductCell, cellRendererParams: p, sortable: false },
    // The column keeps its id, so saved views and Columns still work.
    { colId: 'urgency', headerName: 'Supply status', width: 188, minWidth: 176, cellRenderer: SupplyStatusCell, suppressKeyboardEvent: rendererOwnsKeyboard, sortable: false },
    { colId: 'orderBy', headerName: 'Order by', width: 118, cellRenderer: OrderByCell, sortable: false },
    { colId: 'cover', headerName: 'Cover · sales', width: 135, cellRenderer: CoverCell, cellRendererParams: p, sortable: false },
    { colId: 'stock', headerName: 'Stock · coming', width: 145, cellRenderer: StockCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'suggested', headerName: 'Suggested · value', width: 150, cellRenderer: SuggestedCell, cellRendererParams: p, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'supplier', headerName: 'Supplier', minWidth: 140, flex: 1, cellRenderer: SupplierCell, sortable: false },
    { colId: 'math', headerName: 'Safety stock · EOQ', width: 180, cellRenderer: MathCell, sortable: false, hide: true },
    { colId: 'asin', headerName: 'ASIN', width: 130, cellRenderer: AsinCell, sortable: false, hide: true },
    { colId: 'action', headerName: 'Action', width: 172, pinned: 'right', lockPinned: true, cellRenderer: ActionCell, cellRendererParams: p, sortable: false },
  ]
  return cols.map(c => ({ ...c, cellClass: cellTone }))
}

/** The cells that read page state through the verbs ref (redrawn when it changes). */
export const REF_COLUMNS = ['product', 'cover', 'suggested', 'action']
