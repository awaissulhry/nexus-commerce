'use client'

/**
 * Outbound › Ship queue — the grid's columns (plan U2, P3 §3.1; board O02ShipQueue): Order · Buyer · Ship to · Items ·
 * Stock · Value · Ship by · Carrier · rate · Action. Built once (no row data, no page state in them); the cells read the
 * page's verbs and reads through a ref, with the row's own id, so they always act on the row they sit in. The server
 * sorts (the Sort filter): no column sorts on the client.
 *
 *   Order           the order number (a link that opens the order, as the row does) over OrderTags (channel + market,
 *                   FBM / Own warehouse, Prime, Business)
 *   Items           OrderLine, queue form (photo · first title "+n more" · "SKU × qty · variant")
 *   Stock           Ready / Short n / Not linked; on Waiting for stock a "Holds" link to Stock › Holds (new tab)
 *   Carrier · rate  no shipment yet → "Create shipment first" (its tip by keyboard too); On hold → the held shipment's
 *                   rate (RateChip, queue form), "Reading…", "No rate" (why in the tip) or "Needs a carrier" (O06)
 *   Action          Create shipment / "Create anyway…" (short: asks first) · Wake (snoozed) · Release (On hold); on
 *                   every tab but On hold a short order adds "Ship what we have" (board O03; asks first, like the bulk bar)
 */
import { memo, type MouseEvent, type ReactElement, type RefObject } from 'react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../_lib/money'
import { crossLinkHref } from '../_lib/outboundLinks'
import { whenInSentence, whenWords } from '../_lib/whenWords'
import { OrderLine } from '../_ui/OrderLine'
import { OrderTags, TipTag } from '../_ui/OrderTags'
import { RateChip } from '../_ui/RateChip'
import { PART_SHIP_LABEL } from './PartShipButton'
import {
  CREATE_FIRST, CREATE_FIRST_TIP, HOLDS_LINK_TITLE, NEEDS_CARRIER, NO_SENDCLOUD, createWords, holdsLinkShown, itemsWords,
  queueLines, rateCellOf, shipByWords, shipToCountryOfRow, stockWords, urgencyOfRow, type BulkRate, type QueueOrder,
} from './queueModel'
import type { ShipQueueTab } from '../_lib/outboundParams'
import s from './queue.module.css'

export interface RowVerbs {
  create: (id: string) => void
  release: (id: string) => void
  wake: (id: string) => void
  /** "Ship what we have" for one short order (Waiting for stock): the same confirm as the bulk bar. */
  partShip: (id: string) => void
  /** The address that opens this order in the popup over the queue. */
  orderHref: (id: string) => string
  /** Ids whose call is running (their button waits). */
  busy: ReadonlySet<string>
  /** The person may not change the queue: the reason, else null. */
  heldReason: string | null
  /** Create waits (a label is being bought from the "Shipment created" banner): the reason, else null. */
  createHeld?: string | null
  /** The tab shown (the Holds link shows on Waiting for stock only). */
  tab: ShipQueueTab
  /** An active Sendcloud-type carrier exists; null while unknown. */
  carrierConnected: boolean | null
  /** The On hold tab's rates by shipment id (bulk-rates), or null while none is read. */
  rates: ReadonlyMap<string, BulkRate> | null
}

type Cell = ICellRendererParams<QueueOrder> & { verbs: RefObject<RowVerbs> }

/** A link in a cell acts alone: the click never reaches the row (which would open the order a second time). */
const ownClick = (e: MouseEvent) => e.stopPropagation()

function OrderCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  return (
    <IdentityCell
      noImage
      title={<Link href={v.orderHref(data.id)} className="nds-cell-title-link" title="Open the order" scroll={false} onClick={ownClick}>{data.channelOrderId}</Link>}
      sub={(
        <OrderTags
          channel={data.channel}
          market={data.marketplace}
          fulfilment={data.fulfilment ?? null}
          prime={!!data.isPrime}
          business={!!data.isBusinessOrder}
        />
      )}
    />
  )
}

const CustomerCell = memo(function CustomerCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  return <IdentityCell noImage title={data.customerName || 'No name'} sub={data.customerEmail ? <span className={s.cut} title={data.customerEmail}>{data.customerEmail}</span> : undefined} />
})

const ItemsCell = memo(function ItemsCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  return <div title={itemsWords(data)}><OrderLine form="queue" lines={queueLines(data)} /></div>
})

function StockCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const stock = stockWords(data)
  const sub = stockDetailOf(data)
  return (
    <IdentityCell
      noImage
      title={(
        <>
          <Tag tone={stock.tone} title={stock.detail}>{stock.label}</Tag>
          {holdsLinkShown(data, v.tab) && (
            <Link href={crossLinkHref('stockHolds')} className="nds-cell-title-link" target="_blank" rel="noopener" title={HOLDS_LINK_TITLE} onClick={ownClick}>Holds</Link>
          )}
        </>
      )}
      sub={<SubLine text={sub} parts={stockSubParts(data)} />}
    />
  )
}

/** A sub-line: the meaning after the name stays whole (`parts`), else the line cuts with "…"; the whole text in its title. */
function SubLine({ text, parts }: { text: string; parts?: { head: string; tail: string } | null }) {
  if (!parts) return <span className={s.cut} title={text}>{text}</span>
  return <span className={s.keepTail} title={text}><span className={s.head}>{parts.head}</span><span className={s.tail}>{parts.tail}</span></span>
}

const ShipByCell = memo(function ShipByCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  const urgency = urgencyOfRow(data.urgency)
  return (
    <IdentityCell
      noImage
      title={<Tag tone={urgency.tone} title={urgency.label}>{urgency.label}</Tag>}
      sub={<span className={s.cut} title={whenWords(data.shipByDate)}>{shipByWords(data.shipByDate, Date.now())}</span>}
    />
  )
})

/** Carrier · rate: what a label for this order would cost, once it has a shipment (On hold). */
function RateCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const cell = rateCellOf(data, v.carrierConnected, v.rates)
  if (cell.kind === 'create-first') return <IdentityCell noImage title={<TipTag tone="neutral" label={CREATE_FIRST} tip={CREATE_FIRST_TIP} />} />
  if (cell.kind === 'needs-carrier') return <IdentityCell noImage title={<Tag tone="warning">{NEEDS_CARRIER}</Tag>} sub={<SubLine text={NO_SENDCLOUD} />} />
  if (cell.kind === 'reading') return <IdentityCell noImage title={<span className="nds-cell-muted" role="status">Reading…</span>} />
  if (cell.kind === 'no-rate') return <IdentityCell noImage title={<TipTag tone="neutral" label="No rate" tip={cell.why} />} />
  return <RateChip form="queue" amount={cell.amount} service={cell.service} carrier={cell.carrier} warehouse={cell.warehouse} why={{ kind: 'cheapest' }} />
}

/** Create shipment (Ready, Waiting, Snoozed), Release (On hold) or Wake (a snoozed order): the row's own id. */
function ActionCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const act = rowActionsOf(data, v.tab)
  const held = rowHeld(v, data.id)
  if (act.release) {
    return <Button size="sm" onClick={() => v.release(data.id)} heldReason={held}>Release</Button>
  }
  const words = createWords(data)
  const createHeld = held ?? v.createHeld ?? undefined
  return (
    <span>
      <Button size="sm" variant="primary" onClick={() => v.create(data.id)} heldReason={createHeld} aria-label={words.label} title={createHeld ? undefined : words.label}>{words.word}</Button>
      {act.partShip ? <> <Button size="sm" onClick={() => v.partShip(data.id)} heldReason={held}>{PART_SHIP_LABEL}</Button></> : null}
      {act.wake ? <> <Button size="sm" onClick={() => v.wake(data.id)} heldReason={held}>Wake</Button></> : null}
    </span>
  )
}

/** Why the row's buttons wait (no permission, access read, a run): the page's reason, else "Working…" while its call runs. */
export function rowHeld(v: Pick<RowVerbs, 'heldReason' | 'busy'>, id: string): string | undefined {
  return v.heldReason ?? (v.busy.has(id) ? 'Working…' : undefined)
}

/**
 * The row's own buttons, for the Action column and the phone card alike: On hold → Release alone; else Create shipment,
 * "Ship what we have" for a short order (every tab but On hold) and Wake for a snoozed one.
 */
export function rowActionsOf(row: Pick<QueueOrder, 'hold' | 'snoozedUntil' | 'stockState'>, tab: ShipQueueTab): { create: boolean; partShip: boolean; wake: boolean; release: boolean } {
  if (row.hold !== undefined) return { create: false, partShip: false, wake: false, release: true }
  return { create: true, partShip: partShipShown(row, tab), wake: !!row.snoozedUntil, release: false }
}

/** The Stock line under the tag (column and card): "Held: <reason>", "Snoozed until …", else the stock words' detail. */
export function stockDetailOf(row: Pick<QueueOrder, 'hold' | 'snoozedUntil' | 'stockState' | 'shortLines' | 'shortUnits'>): string {
  if (row.hold) return `Held: ${row.hold.reason ?? 'no reason given'}`
  if (row.snoozedUntil) return `Snoozed until ${whenInSentence(row.snoozedUntil)}`
  return stockWords(row).detail
}

/**
 * The Stock line split where its meaning must stay whole (board O03 "MOSS-BOOT-BRN-43: need 2, have 0"): the first short
 * line's SKU (it cuts first) and its words ("need 2, have 0", "no product linked", + "· n more" for more lines). Null when
 * the line is one run of words (Ready, Held: …, Snoozed until …): that cuts with "…" and its title.
 */
export function stockSubParts(row: Pick<QueueOrder, 'hold' | 'snoozedUntil' | 'stockState' | 'shortLines'>): { head: string; tail: string } | null {
  if (row.hold || row.snoozedUntil || row.stockState !== 'SHORT') return null
  const first = row.shortLines[0]
  if (!first) return null
  const words = first.reason === 'UNLINKED' ? 'no product linked' : `need ${first.need}, have ${first.have}`
  const more = row.shortLines.length - 1
  // A no-break space: a plain one at the start of the flex item would be dropped.
  return { head: `${first.sku}:`, tail: `\u00a0${words}${more > 0 ? ` · ${more} more` : ''}` }
}

/**
 * A cell that reads page state, bound to the LIVE ref. Never through `cellRendererParams`: AG Grid deep-copies plain
 * objects of a colDef (`_mergeDeep`), so a `{ verbs }` there hands each cell a frozen COPY of the ref (stale verbs, stale
 * rates, a Create that skips the short-stock confirm). The closure keeps the ref itself.
 */
function live(Render: (p: Cell) => ReactElement | null, verbs: RefObject<RowVerbs>, name: string) {
  const Bound = (p: ICellRendererParams<QueueOrder>) => <Render {...p} verbs={verbs} />
  Bound.displayName = name
  return Bound
}

/** The row's "Ship what we have" (board O03): a short order on every tab but On hold (Snoozed short rows too). */
export function partShipShown(row: Pick<QueueOrder, 'stockState'>, tab: ShipQueueTab): boolean {
  return tab !== 'held' && row.stockState === 'SHORT'
}

/**
 * The Action column's default width per tab, as boards O02 / O03 size it (measured at 1440, 2026-12-11): one button
 * (Create shipment, Release) needs 150 px; Waiting for stock holds "Create anyway…" + "Ship what we have", 292 px (the
 * Carrier · rate column it hides gives the room); Snoozed holds Create shipment + Wake, 206 px, and grows to 352 px only
 * while a row on the page is short ("Create anyway…" + "Ship what we have" + Wake), as the board's table grows with its
 * widest cell. A width that is not one of these defaults (or an earlier default, OLD_DEFAULTS) came from a person (or a
 * saved view) and is kept.
 */
export const ACTION_WIDTH = { one: 150, held: 94, snoozed: 206, snoozedShort: 352, waiting: 292 } as const
/** Defaults an earlier page set (Waiting 280 and Snoozed 340 cut or scrolled the buttons): still a default. */
const OLD_DEFAULTS = [280, 340]
export function actionWidthFor(tab: ShipQueueTab, shortOnPage = false): number {
  if (tab === 'snoozed') return shortOnPage ? ACTION_WIDTH.snoozedShort : ACTION_WIDTH.snoozed
  if (tab === 'held') return ACTION_WIDTH.held
  return tab === 'waiting' ? ACTION_WIDTH.waiting : ACTION_WIDTH.one
}
/** The width to set on a tab or page change, or null: only while the column still has a default width. */
export function actionWidthToSet(tab: ShipQueueTab, current: number, shortOnPage = false): number | null {
  const isDefault = [...Object.values(ACTION_WIDTH), ...OLD_DEFAULTS].some((w) => Math.abs(w - current) < 1)
  const next = actionWidthFor(tab, shortOnPage)
  return isDefault && Math.abs(next - current) >= 1 ? next : null
}

/**
 * The Carrier · rate column's default width per tab (board O02b, measured at 1440): On hold shows the rate itself
 * ("€4.50 · BRT 0–2kg Standard" over "carrier · IT-MAIN"), 195 px, while its Action holds Release alone (94 px); the
 * other tabs say "Create shipment first", 148 px. A width a person or a saved view set is kept.
 */
export const RATE_WIDTH = { one: 148, held: 195 } as const
export function rateWidthToSet(tab: ShipQueueTab, current: number): number | null {
  const isDefault = Object.values(RATE_WIDTH).some((w) => Math.abs(w - current) < 1)
  const next = tab === 'held' ? RATE_WIDTH.held : RATE_WIDTH.one
  return isDefault && Math.abs(next - current) >= 1 ? next : null
}

/** The columns, built once. `verbs` is read when a cell draws; no colDef carries page state (see `live`). */
export function shipQueueColumns(verbs: RefObject<RowVerbs>): ColDef<QueueOrder>[] {
  // No header ⋮ menu on any column (lead L5, 2026-12-11): board O02 draws none and no other Outbound grid has one.
  return queueColumnList(verbs).map((c) => ({ ...c, suppressHeaderMenuButton: true }))
}

function queueColumnList(verbs: RefObject<RowVerbs>): ColDef<QueueOrder>[] {
  // Widths at 1440 (board O02, measured 2026-12-11): the grid has 1372 px, the tick 43, the nine columns 1329. Fixed
  // where a word must stay whole — Order 196 ("Amazon DE · FBM · Business"), Stock 184 ("Snoozed until Sat 12 Dec 00:37", R5),
  // Ship by 124 ("No ship-by date", the longest tag), the rate 148 ("Create shipment first"). Action follows the tab (actionWidthFor: 150, 292 on
  // Waiting, 206 / 352 on Snoozed, set by ShipQueueClient). Items and Buyer share what is left, Items first (flex 1 : 0.6): ~229 / 138
  // at 1440 with one action button, their minimums 185 / 140 (Snoozed hides Carrier · rate, so they get its room) (Value 96 keeps "€1,347.00" whole).
  return [
    {
      colId: 'order', headerName: 'Order', field: 'channelOrderId', cellRenderer: live(OrderCell, verbs, 'QueueOrderCell'), minWidth: 196, width: 196,
      sortable: false, lockPosition: 'left',
    },
    { colId: 'customer', headerName: 'Buyer', field: 'customerName', cellRenderer: CustomerCell, minWidth: 140, flex: 0.6, sortable: false },
    {
      colId: 'shipTo', headerName: 'Ship to', valueGetter: (p) => (p.data ? shipToCountryOfRow(p.data) || '—' : ''), minWidth: 64, width: 64,
      sortable: false, suppressHeaderMenuButton: true,
    },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => (p.data ? itemsWords(p.data) : ''), cellRenderer: ItemsCell, minWidth: 185, flex: 1, sortable: false },
    {
      colId: 'stock', headerName: 'Stock', valueGetter: (p) => p.data?.stockState ?? '', cellRenderer: live(StockCell, verbs, 'QueueStockCell'),
      minWidth: 184, width: 184, sortable: false,
    },
    {
      colId: 'value', headerName: 'Value', valueGetter: (p) => (p.data ? moneyWords(p.data.totalPrice, p.data.currencyCode) : ''),
      // 96: the widest value the board draws ("€1,347.00") stays whole.
      minWidth: 96, width: 96, sortable: false, type: 'rightAligned', suppressHeaderMenuButton: true,
    },
    { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.shipByDate ?? '', cellRenderer: ShipByCell, minWidth: 124, width: 124, sortable: false },
    { colId: 'rate', headerName: 'Carrier · rate', cellRenderer: live(RateCell, verbs, 'QueueRateCell'), minWidth: RATE_WIDTH.one, width: RATE_WIDTH.one, sortable: false },
    {
      colId: 'action', headerName: 'Action', cellRenderer: live(ActionCell, verbs, 'QueueActionCell'), minWidth: ACTION_WIDTH.held, width: ACTION_WIDTH.one,
      sortable: false, resizable: false, suppressHeaderMenuButton: true,
    },
  ]
}
