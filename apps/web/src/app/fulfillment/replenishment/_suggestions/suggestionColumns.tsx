'use client'

/**
 * Replenishment › Suggestions — the grid's columns (board R01): Product · Supply status · Order by · Cover · sales ·
 * Stock · coming · Suggested · value · Supplier · Action (+ Safety stock · EOQ · lead time and ASIN, off by default).
 * Built once; the cells read the page's verbs through a ref, with the row's own data, so they always act on the row they
 * sit in. The page sorts (the Sort chip, multi-sort in `?sorts=`): no column sorts on the client, so a family never
 * breaks apart.
 *
 *   family row   the parent: the size that sets its supply level (X09), worst order-by, SUM of speed, stock, sales, order qty and value,
 *                "Draft PO · n sizes" (the family's SKUs that need an order, in the bulk dialog; a SKU row counts units)
 *   SKU row      Draft PO · 22 (one press, one draft) · Work order · 22 (made in-house) · Set supplier (opens the window on
 *                its Supplier tab) · Raise PO-2655 1 → 22 (on a draft that holds too little) · Open PO-2655 (the drafts
 *                cover the need: the decision sticks, the row is dimmed) + "…" (which also opens a draft that is too small).
 *                With too much stock (Over): Open, and how many pieces are too many. A new SKU has the tag "New" at its speed
 */
import { Fragment, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, Clock, MoreHorizontal, ShoppingCart, Undo2, Wrench } from 'lucide-react'
import { DetailPopover, Menu, type MenuItemDef } from '@/design-system/components'
import { SkuTag, actionsColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams, type RowVerb } from '@/design-system/grid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import {
  costHidden, coverWords, draftHoldWords, euros, foreignWords, holdsTooMuch, moneyOrDash, newWords, noSupplier, openDraftOf, orderByDay, orderByWords, orderStepOf,
  piecesTooMany, qtyReason, raiseWords, round1, rowValueCents, speedWords, supplierWords, tooManyWords, whyEventNote, whyLines,
  type DisplayRow, type Family, type OrderStep, type SuggestionRow,
} from './suggestionsModel'
import { SuggestionSupplyCell } from './supplyParts'
import { poHref } from '../_orders/ordersParams'
import s from './suggestions.module.css'

export interface RowVerbs {
  /** Draft PO / Work order for one SKU (one press, one keyed request). */
  draft: (row: SuggestionRow) => void
  /** The family's SKUs that need an order, in the bulk dialog. */
  draftFamily: (family: Family) => void
  dismiss: (row: SuggestionRow) => void
  /** A dismissed suggestion back in To decide. */
  bringBack: (rows: SuggestionRow[]) => void
  /** The dismissed SKUs of a family on the list. */
  bringBackFamily: (family: Family) => void
  /** Which families are open (the shared child rows). */
  tree: ChildRowsControl<DisplayRow>
  /** The address that opens the `?sku=` window (on a tab). */
  windowHref: (sku: string, tab?: string) => string
  /** An address inside this business, for the action column's links. */
  scoped: (href: string) => string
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
      <RowIdentity
        tree={v.tree}
        row={data}
        image={f.thumbnailUrl}
        title={<span className={s.familyName} title={f.name}>{f.name}</span>}
        sub={<>{f.sku && <SkuTag>{f.sku}</SkuTag>}<span>{f.tooMuch && !f.needing ? `${f.tooMuch} of ${f.variations} over cover` : `${f.needing} of ${f.variations} need stock`}</span></>}
      />
    )
  }
  const r = data.row
  const method = r.fulfillmentMethod === 'FBA' ? 'FBA' : r.isManufactured ? 'Made in-house' : 'Own warehouse'
  // The column holds the SKU and one short word; the whole line is in its title.
  const short = r.fulfillmentMethod === 'FBA' ? 'FBA' : r.isManufactured ? 'Made' : 'Own'
  // Under its family a size says only what is its own; alone on the list it says its whole name.
  const title = data.familyId && r.parentName ? r.name.replace(r.parentName, '').replace(/^\s*[·\-–]\s*/, '') || r.name : r.name
  return (
    <RowIdentity
      tree={v.tree}
      row={data}
      image={r.thumbnailUrl}
      fallbackImage={r.parentThumbnailUrl}
      title={<Link href={v.windowHref(r.sku)} scroll={false} className="nds-cell-title-link" title={`Open ${r.name}`} onClick={own}>{title}</Link>}
      sub={(
        <span className={s.productSub} title={[r.sku, method, channelsWords(r)].filter(Boolean).join(' · ')}>
          <span className={s.mono}>{r.sku}</span>
          <Tag tone={r.fulfillmentMethod === 'FBA' ? 'info' : 'neutral'}>{short}</Tag>
          <span className={s.productChannels}>{channelsWords(r)}</span>
          {channelsWords(r) && <span className={s.productMore} aria-hidden>…</span>}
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
  const days = v.sales ? v.salesDays : 30
  const speed = speedWords(r.velocity, soldOf(v, r), days)
  // A new SKU: the tag stands where the speed stands, because that number can be too low (the hint has it).
  if (r.isNew) return <Stack main={coverWords(r)} sub={<span className={s.newSpeed} title={`${speed}. ${newWords(r.isNew)}`}><Tag tone="success">New</Tag> {soldOf(v, r)} in {days} d</span>} />
  return <Stack main={coverWords(r)} sub={speed} />
}

function comingWords(r: SuggestionRow) {
  const po = (r.openPurchaseOrders ?? []).find(p => p.countsAsSupply !== false && p.remainingUnits > 0) ?? openDraftOf(r)
  const coming = Math.max(0, r.effectiveStock - r.currentStock)
  if (po) {
    return (
      <>+{po.remainingUnits || coming} · <Link href={poHref(po.purchaseOrderId)} className="nds-cell-title-link" title={`Open ${po.poNumber}`} onClick={own}>{po.poNumber}</Link></>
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
    if (f.tooMuch && !f.needing) return <Stack num main={<span className={s.strong}>0</span>} sub={tooManyWords(f.tooMany)} />
    return <Stack num main={<span className={s.strong}>{f.orderQty}</span>} sub={Number.isNaN(f.valueCents) ? 'cost hidden · sum to order' : f.noCost ? `${euros(f.valueCents)} + ${f.noCost} no cost` : `${euros(f.valueCents)} · sum to order`} />
  }
  const r = data.row
  if (holdsTooMuch(r)) return <Stack num main={<span className={s.strong}>0</span>} sub={tooManyWords(piecesTooMany(r))} />
  const held = draftHoldWords(r)
  const value = rowValueCents(r)
  const foreign = foreignWords(r)
  return (
    <Stack
      num
      main={<span className={s.qtyLine}><span className={s.strong}>{r.reorderQuantity}</span><WhyButton r={r} href={v.windowHref(r.sku, 'overview')} /></span>}
      sub={held ?? (value == null ? `${costHidden(r) ? 'cost hidden' : 'no cost'} · ${qtyReason(r)}` : `${moneyOrDash(value)} landed${foreign ? ` ${foreign}` : ''} · ${qtyReason(r)}`)}
    />
  )
}

function SupplierCell({ data }: ICellRendererParams<DisplayRow>) {
  if (!data) return null
  if (data.kind === 'family') return <Stack main={data.family.mixedSuppliers ? 'Several suppliers' : data.family.supplierName ?? '—'} />
  const r = data.row
  if (noSupplier(r)) return <Stack main={<Pill tone="warning">No supplier</Pill>} sub="pick one in the window" />
  // One line: with the days under it, a name on two lines ran out of its row. The whole name is in the hint.
  const name = supplierWords(r)
  return (
    <div className={s.cellStack} title={name}>
      <span className={s.cellMain}>{name}</span>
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

/** The row's one action (the grid's; `RowAction` draws the same on a phone card). */
function rowVerb(r: SuggestionRow, v: RowVerbs): RowVerb<DisplayRow> {
  if (r.dismissed) return { id: 'bringBack', label: 'Bring back', ariaLabel: () => `Bring back ${r.sku}`, onClick: () => v.bringBack([r]), disabled: () => (v.busy.has(r.productId) ? 'Working…' : v.heldReason) }
  if (holdsTooMuch(r)) return { id: 'window', label: 'Open', ariaLabel: () => `Open ${r.sku}`, onClick: () => v.open(r.sku) }
  const step = orderStepOf(r)
  if (step.kind === 'open') return { id: 'open', label: `Open ${step.draft.poNumber}`, href: () => v.scoped(poHref(step.draft.purchaseOrderId)) }
  if (step.kind === 'supplier') return { id: 'supplier', label: 'Set supplier', ariaLabel: () => `Set supplier for ${r.sku}`, onClick: () => v.open(r.sku, 'supplier') }
  const words = orderWords(r, step)
  return {
    id: 'draft', label: words.label, tone: 'primary', onClick: () => v.draft(r),
    ariaLabel: () => words.aria,
    disabled: () => (v.busy.has(r.productId) ? 'Working…' : v.heldReason),
  }
}


/** The words of the press that orders: "Raise PO-2655 1 → 22" · "Order · 22" · "Work order · 22". */
function orderWords(r: SuggestionRow, step: Exclude<OrderStep, { kind: 'open' | 'supplier' }>): { label: string; aria: string } {
  if (step.kind === 'raise') return { label: raiseWords(step.raise), aria: `${raiseWords(step.raise)} for ${r.sku}` }
  return step.kind === 'make' ? { label: `Work order · ${step.ask}`, aria: `Work order for ${step.ask} × ${r.sku}` } : { label: `Order · ${step.ask}`, aria: `Order ${step.ask} × ${r.sku}` }
}

/** Button words that wrap on a narrow card, with the PO number kept in one piece. */
function WholePo({ text, po }: { text: string; po: string }) {
  const [before, after = ''] = text.split(po)
  return <span>{before}<span className={s.wholePo}>{po}</span>{after}</span>
}

/** The phone card's action, 44 px. */
export function RowAction({ r, v }: { r: SuggestionRow; v: RowVerbs }) {
  const step = orderStepOf(r)
  const held = v.busy.has(r.productId) ? 'Working…' : v.heldReason
  if (r.dismissed) return <Button touch heldReason={held} onClick={() => v.bringBack([r])} aria-label={`Bring back ${r.sku}`}><Undo2 size={13} aria-hidden /> Bring back</Button>
  if (holdsTooMuch(r)) return <Button touch asChild><Link href={v.windowHref(r.sku)} scroll={false}>Open {r.sku}</Link></Button>
  if (step.kind === 'open') return <Button touch wrap asChild><Link href={poHref(step.draft.purchaseOrderId)}><WholePo text={`Open ${step.draft.poNumber}`} po={step.draft.poNumber} /></Link></Button>
  if (step.kind === 'supplier') return <Button touch asChild><Link href={v.windowHref(r.sku, 'supplier')} scroll={false}>Set supplier</Link></Button>
  const words = orderWords(r, step)
  return (
    <Button touch wrap variant="primary" heldReason={held} onClick={() => v.draft(r)} aria-label={words.aria}>
      {step.kind === 'raise' ? <WholePo text={words.label} po={step.raise.poNumber} />
        : <>{step.kind === 'make' ? <Wrench size={13} aria-hidden /> : <ShoppingCart size={13} aria-hidden />} {words.label}</>}
    </Button>
  )
}

/** The draft the SKU is on, when the row's own button does not open it. */
function draftItem(r: SuggestionRow, v: RowVerbs): MenuItemDef[] {
  const draft = openDraftOf(r)
  if (!draft || (!r.dismissed && orderStepOf(r).kind === 'open')) return []
  return [{ id: 'po', label: `Open ${draft.poNumber}`, href: v.scoped(poHref(draft.purchaseOrderId)) }]
}

const menuItems = (r: SuggestionRow, v: RowVerbs): MenuItemDef[] => [
  { id: 'open', label: 'Open the window', onSelect: () => v.open(r.sku) },
  ...draftItem(r, v),
  { id: 'forecast', label: 'Forecast and channels', onSelect: () => v.open(r.sku, 'forecast') },
  { id: 'supplier', label: 'Suppliers', onSelect: () => v.open(r.sku, 'supplier') },
  ...(r.dismissed ? [] : [r.recommendationId
    ? { id: 'dismiss', label: 'Dismiss…', onSelect: () => v.dismiss(r), disabled: !!v.heldReason, description: v.heldReason ?? undefined }
    : { id: 'dismiss', label: 'Dismiss…', disabled: true, description: 'This suggestion is not stored yet (a filtered or what-if view): switch back to the plain list to dismiss it.' }]),
]

export function RowMenu({ r, v }: { r: SuggestionRow; v: RowVerbs }) {
  return <Menu touch align="right" label={<MoreHorizontal size={15} aria-hidden />} triggerProps={{ 'aria-label': `More for ${r.sku}` }} items={menuItems(r, v)} />
}

/** The last column, fixed right. It keeps its id, so saved views and Columns still work. */
const actionColumn = (verbs: RefObject<RowVerbs>): ColDef<DisplayRow> => ({
  ...actionsColumn<DisplayRow>({
    primary: (d) => {
      const v = verbs.current
      if (!v) return []
      if (d.kind === 'sku') return [rowVerb(d.row, v)]
      const f = d.family
      if (f.dismissed) {
        return [{
          id: 'bringBack', label: `Bring back · ${f.dismissed}`, onClick: () => v.bringBackFamily(f),
          ariaLabel: () => `Bring back ${f.dismissed} ${f.dismissed === 1 ? 'size' : 'sizes'} of ${f.name}`, disabled: () => v.heldReason,
        }]
      }
      if (f.tooMuch && !f.needing) return []
      return [{
        id: 'family', label: `Order · ${f.needing} ${f.needing === 1 ? 'size' : 'sizes'}`, onClick: () => v.draftFamily(f),
        ariaLabel: () => `Order ${f.needing} ${f.needing === 1 ? 'size' : 'sizes'} of ${f.name}`,
        disabled: () => (f.needing ? v.heldReason : 'No size of this family needs an order'),
      }]
    },
    items: (d) => (d.kind === 'sku' && verbs.current ? menuItems(d.row, verbs.current) : []),
    menuLabel: (d) => `More for ${d.kind === 'sku' ? d.row.sku : d.family.name}`,
  }),
  colId: 'action',
  headerName: 'Action',
})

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

/** A row whose drafts cover the need is dimmed. */
const cellTone: NonNullable<ColDef<DisplayRow>['cellClass']> = (p) =>
  p.data?.kind === 'sku' && orderStepOf(p.data.row).kind === 'open' ? s.dimCell : undefined

export function suggestionColumns(verbs: RefObject<RowVerbs>): ColDef<DisplayRow>[] {
  const p = { verbs }
  const cols: ColDef<DisplayRow>[] = [
    { colId: 'product', headerName: 'Product', minWidth: 258, flex: 1.8, pinned: 'left', lockPinned: true, cellRenderer: ProductCell, cellRendererParams: p, sortable: false },
    // The column keeps its id, so saved views and Columns still work.
    { colId: 'urgency', headerName: 'Supply status', width: 190, minWidth: 176, cellRenderer: SupplyStatusCell, suppressKeyboardEvent: rendererOwnsKeyboard, sortable: false },
    { colId: 'orderBy', headerName: 'Order by', width: 118, cellRenderer: OrderByCell, sortable: false },
    { colId: 'cover', headerName: 'Cover · sales', width: 128, cellRenderer: CoverCell, cellRendererParams: p, sortable: false },
    { colId: 'stock', headerName: 'Stock · coming', width: 178, cellRenderer: StockCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'suggested', headerName: 'Suggested · value', width: 150, cellRenderer: SuggestedCell, cellRendererParams: p, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'supplier', headerName: 'Supplier', minWidth: 200, flex: 1, cellRenderer: SupplierCell, sortable: false },
    { colId: 'math', headerName: 'Safety stock · EOQ', width: 180, cellRenderer: MathCell, sortable: false, hide: true },
    { colId: 'asin', headerName: 'ASIN', width: 130, cellRenderer: AsinCell, sortable: false, hide: true },
  ]
  return [...cols.map(c => ({ ...c, cellClass: cellTone })), actionColumn(verbs)]
}

/** The cells that read page state through the verbs ref (redrawn when it changes). */
export const REF_COLUMNS = ['product', 'cover', 'suggested', 'action']
