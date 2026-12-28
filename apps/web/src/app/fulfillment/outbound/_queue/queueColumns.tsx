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
 *   Ship by         the time (a bar when it is today or late); under it why a person must look at the order first (AskLine)
 *   Stock           Ready / Short n / Not linked; on Waiting for stock a "Holds" link to Stock › Holds (new tab)
 *   Carrier · rate  no shipment yet → the button "Price" (one live read for this order), then its answer; On hold → the held shipment's
 *                   rate (RateChip, queue form), "Reading…", "No rate" (why in the tip) or "Needs a carrier" (O06)
 *   Action          Create shipment / "Create anyway…" (short: asks first) · Wake (snoozed) · Release (On hold, with a parcel or without); on
 *                   every tab but On hold a short order adds "Ship what we have" (board O03; asks first, like the bulk bar)
 */
import { memo, type MouseEvent, type ReactElement, type RefObject } from 'react'
import { CircleCheck } from 'lucide-react'
import { CountMeter } from '@/design-system/charts/count-meter'
import { DueCell } from '@/design-system/components/DueCell'
import { DUE_BAR_WORDS } from '../../_lib/ageWords'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, InfoTip, Pill, Tag, Tooltip } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../_lib/money'
import { crossLinkHref } from '../../_area/links'
import { standsLine } from '../../_lib/standsStill'
import { whenInSentence, whenWords } from '../../_lib/whenWords'
import { AskLine } from '../_ui/AskLine'
import { OrderLine } from '../_ui/OrderLine'
import { OrderTags, TipTag } from '../_ui/OrderTags'
import { RateChip } from '../_ui/RateChip'
import { PART_SHIP_LABEL } from './PartShipButton'
import {
  HOLDS_LINK_TITLE, NEEDS_CARRIER, NO_SENDCLOUD, PRICE, PRICE_TIP, REST_HERE, STOCK_LINES_SHOWN, createWords, holdKindOf, holdOf, restIsHere,
  holdsLinkShown, itemsWords, queueLines, rateCellOf, shipByHasBar, shipByPlainWords, shipToCountryOfRow, stockWords,
  type BulkRate, type PriceRead, type QueueOrder,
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
  /** The prices a person asked for on the other tabs, by order id. */
  prices?: ReadonlyMap<string, PriceRead>
  /** Ask the carriers for one order's price. */
  askPrice?: (id: string) => void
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
          payment={data.payment}
        />
      )}
    />
  )
}

const CustomerCell = memo(function CustomerCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  const why = askShown(data)
  const mail = data.customerEmail ? <span className={`${s.cut}${why ? ` ${s.mailBeforeWhy}` : ''}`} title={data.customerEmail}>{data.customerEmail}</span> : undefined
  // On a tablet the column "Ship by", with why a person must look first, stands behind the pinned button: there the reason takes the place of the e-mail.
  return <IdentityCell noImage title={data.customerName || 'No name'} sub={why ? <>{mail}<span className={s.whyOnTablet}><AskLine why={why} /></span></> : mail} />
})

const ItemsCell = memo(function ItemsCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  return <div title={itemsWords(data)}><OrderLine form="queue" lines={queueLines(data)} /></div>
})

function StockCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const hold = holdOf(data)
  // The reason first: the column is narrow, and the time stands behind it (the whole line in its title).
  const waits = hold ? `${hold.reason ?? 'No reason given'}${!data.hold && data.snoozedUntil ? ` · until ${whenInSentence(data.snoozedUntil)}` : ''}` : data.snoozedUntil || data.wait ? stockDetailOf(data) : null
  return (
    <IdentityCell
      noImage
      title={(
        <span className={s.stockMark}>
          <StockMark row={data} />
          {holdsLinkShown(data, v.tab) && (
            <Link href={crossLinkHref('stockHolds')} className="nds-cell-title-link" target="_blank" rel="noopener" title={HOLDS_LINK_TITLE} onClick={ownClick}>Holds</Link>
          )}
        </span>
      )}
      sub={waits ? <SubLine text={waits} /> : extraShortLine(data)}
    />
  )
}

/**
 * The stock at a glance (visual pass P1 §3.1, boards O02 / O03): a check when stock covers every line; a short line as
 * cells "0 of 2 · SKU" (a line with no product: "Not linked · SKU"); a held order adds its hold kind as a Pill (the full
 * reason in its tooltip). The cell and the phone card draw the same mark.
 */
export function StockMark({ row }: { row: QueueOrder }) {
  const hold = holdOf(row)
  const first = row.stockState === 'SHORT' ? row.shortLines[0] : undefined
  return (
    <>
      {row.stockState === 'READY' || !first ? (
        <span className={s.stockOk} role="img" aria-label="Stock covers every line" title="Stock covers every line"><CircleCheck size={16} aria-hidden /></span>
      ) : (
        <ShortLine line={first} title={stockWords(row).detail} />
      )}
      {hold && (restIsHere(row) ? (
        <Tooltip label={REST_HERE.line}><Pill tone="success" dot tabIndex={0} aria-label={REST_HERE.line}>{REST_HERE.word}</Pill></Tooltip>
      ) : (
        <Tooltip label={hold.reason ?? 'Held, no reason given'}>
          <Pill tone="warning" dot tabIndex={0} aria-label={`On hold: ${hold.reason ?? 'no reason given'}`}>{holdKindOf(hold.reason)}</Pill>
        </Tooltip>
      ))}
    </>
  )
}

function ShortLine({ line, title }: { line: QueueOrder['shortLines'][number]; title: string }) {
  if (line.reason === 'UNLINKED') {
    return <span className={s.shortLine} title={title}><Tag tone="warning">Not linked</Tag><span className={s.cut}>{line.sku}</span></span>
  }
  return (
    <span className={s.shortLine} title={title}>
      <CountMeter className={s.meter} size="sm" tone="neutral" label={`${line.sku} in stock`} value={line.have} max={line.need} />
      <span className={s.cut}>· {line.sku}</span>
    </span>
  )
}

/** The second short line under the first ("+n" past two lines; every line in the title). */
function extraShortLine(row: QueueOrder) {
  if (row.stockState !== 'SHORT' || row.shortLines.length < 2) return undefined
  const more = row.shortLines.length - STOCK_LINES_SHOWN
  return (
    <span className={s.stockMark}>
      <ShortLine line={row.shortLines[1]} title={stockWords(row).detail} />
      {more > 0 && <span className="nds-cell-muted" title={stockWords(row).detail}>+{more}</span>}
    </span>
  )
}

/** A sub-line that cuts with "…"; the whole text in its title. */
function SubLine({ text }: { text: string }) {
  return <span className={s.cut} title={text}>{text}</span>
}

const ShipByCell = memo(function ShipByCell({ data }: ICellRendererParams<QueueOrder>) {
  if (!data) return null
  const why = askShown(data)
  return <IdentityCell noImage title={<ShipByMark row={data} />} sub={why ? <AskLine why={why} /> : undefined} />
})

/**
 * Ship by (visual pass P1 §3.1, board O02): overdue and due today draw the DueCell bar in R-V2's words ("Late 21 h", "Today, 3 h left"); later
 * the plain words ("Tomorrow 18:00", "Sat 12 Dec", "No ship-by date"). The whole date in the title.
 */
export function ShipByMark({ row, now = Date.now() }: { row: Pick<QueueOrder, 'shipByDate' | 'urgency'>; now?: number }) {
  if (row.shipByDate && shipByHasBar(row.urgency)) {
    return <span title={whenWords(row.shipByDate)}><DueCell variant="bar" value={{ due: row.shipByDate }} now={now} lateInHours labels={DUE_BAR_WORDS} /></span>
  }
  const words = shipByPlainWords(row.shipByDate, now)
  return <span className={row.shipByDate ? undefined : 'nds-cell-muted'} title={row.shipByDate ? whenWords(row.shipByDate) : undefined}>{words}</span>
}

/** Carrier · rate: what a label for this order would cost. On hold it is read with the page; an order without a shipment asks on a press. */
function RateCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const cell = rateCellOf(data, v.carrierConnected, v.rates, v.prices)
  if (cell.kind === 'ask') return <IdentityCell noImage title={<Button variant="link" size="sm" inline title={PRICE_TIP} aria-label={`${PRICE} of a label for ${data.channelOrderId}`} heldReason={v.heldReason ?? cell.held} onClick={(e) => { ownClick(e); v.askPrice?.(data.id) }}>{PRICE}</Button>} />
  if (cell.kind === 'price') {
    const price = moneyWords(cell.amount.value, cell.amount.currency)
    return <IdentityCell noImage title={price} titleAttr={price} sub={<InfoTip tip={cell.tip}><span className={s.priceSub} tabIndex={0} role="note" aria-label={cell.tip}>{cell.service}</span></InfoTip>} />
  }
  if (cell.kind === 'needs-carrier') return <IdentityCell noImage title={<Tag tone="warning">{NEEDS_CARRIER}</Tag>} sub={<SubLine text={NO_SENDCLOUD} />} />
  if (cell.kind === 'reading') return <IdentityCell noImage title={<span className="nds-cell-muted" role="status">Reading…</span>} />
  if (cell.kind === 'no-rate') {
    const again = cell.again && <Button variant="link" size="sm" inline heldReason={v.heldReason} aria-label={`Ask again for the price of ${data.channelOrderId}`} onClick={(e) => { ownClick(e); v.askPrice?.(data.id) }}>Ask again</Button>
    return <IdentityCell noImage title={<TipTag tone="neutral" label="No rate" tip={cell.why} />} sub={again || undefined} />
  }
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
      {act.create ? <Button size="sm" variant="primary" onClick={() => v.create(data.id)} heldReason={createHeld} aria-label={words.label} title={createHeld ? undefined : words.label}>{words.word}</Button> : null}
      {act.partShip ? <> <Button size="sm" onClick={() => v.partShip(data.id)} heldReason={held}>{PART_SHIP_LABEL}</Button></> : null}
      {act.wake ? <> <Button size="sm" onClick={() => v.wake(data.id)} heldReason={held}>{data.wait ? 'Release' : 'Wake'}</Button></> : null}
    </span>
  )
}

/** Why the row's buttons wait (no permission, access read, a run): the page's reason, else "Working…" while its call runs. */
export function rowHeld(v: Pick<RowVerbs, 'heldReason' | 'busy'>, id: string): string | undefined {
  return v.heldReason ?? (v.busy.has(id) ? 'Working…' : undefined)
}

/** These have no end time and no way out in the list: a cancel, or a change of the size, that is open at the channel. */
const NO_END = new Set(['CANCEL', 'CHANGE'])
/**
 * Why a person must look at this order first, for the second line under the ship-by time (free on every row, so nothing moves) and for the card.
 * A cancel or a change that is open says so in the Stock line already.
 */
export const askShown = (row: Pick<QueueOrder, 'askFirst' | 'wait'>): string | null => (row.wait && NO_END.has(row.wait.kind) ? null : row.askFirst ?? null)
/**
 * The row's own buttons, for the Action column and the phone card alike: On hold → Release alone; else Create shipment,
 * "Ship what we have" for a short order (every tab but On hold) and Wake for a snoozed one; a parcel that waits → Release
 * alone.
 */
export function rowActionsOf(row: Pick<QueueOrder, 'hold' | 'snoozedUntil' | 'stockState' | 'wait'>, tab: ShipQueueTab): { create: boolean; partShip: boolean; wake: boolean; release: boolean } {
  if (row.hold !== undefined) return { create: false, partShip: false, wake: false, release: true }
  // The server makes no shipment while the parcel waits: the one button is the way out.
  // A cancel that is open at the channel has no way out here: only its answer ends it (the order window says so).
  if (row.wait) return { create: false, partShip: false, wake: !NO_END.has(row.wait.kind), release: false }
  return { create: true, partShip: partShipShown(row, tab), wake: !!row.snoozedUntil, release: false }
}

/** The Stock line under the tag (column and card): "Held: <reason>", "Held until …: <reason>" (a person holds the order itself), "Snoozed until …", else the stock words' detail. */
export function stockDetailOf(row: Pick<QueueOrder, 'hold' | 'snoozedUntil' | 'stockState' | 'shortLines' | 'shortUnits' | 'wait'>): string {
  if (restIsHere(row)) return REST_HERE.line
  const hold = holdOf(row)
  if (hold) return `Held${!row.hold && row.snoozedUntil ? ` until ${whenInSentence(row.snoozedUntil)}` : ''}: ${hold.reason ?? 'no reason given'}`
  if (row.wait) return standsLine({ until: NO_END.has(row.wait.kind) ? null : row.snoozedUntil, reason: row.wait.reason })
  if (row.snoozedUntil) return `Snoozed until ${whenInSentence(row.snoozedUntil)}`
  return stockWords(row).detail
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
export const RATE_WIDTH = { one: 100, held: 195 } as const
/** Defaults an earlier page set (148: "Create shipment first", now one dimmed "—"): still a default. */
const OLD_RATE_DEFAULTS = [148]
export function rateWidthToSet(tab: ShipQueueTab, current: number): number | null {
  const isDefault = [...Object.values(RATE_WIDTH), ...OLD_RATE_DEFAULTS].some((w) => Math.abs(w - current) < 1)
  const next = tab === 'held' ? RATE_WIDTH.held : RATE_WIDTH.one
  return isDefault && Math.abs(next - current) >= 1 ? next : null
}

/**
 * The Stock column's default width per tab (visual pass, boards O02 / O03 / O02 On hold, at 1440): Ready shows a check
 * alone, 64 px; Waiting the cells "0 of 2 · MOSS-BOOT-BRN-43" + Holds, 260 px (whole, fix batch V); On hold a check + the
 * hold Pill, 120 px; Snoozed adds "Snoozed until Sat 12 Dec 00:37" under the mark, 184 px. A width a person or a saved view
 * set is kept.
 */
export const STOCK_WIDTH = { ready: 64, waiting: 260, held: 200, snoozed: 184, unpaid: 64 } as const
/** Defaults an earlier page set (Waiting 220 cut the SKU to "MOSS-BO…"): still a default. */
const OLD_STOCK_DEFAULTS = [120, 220]
export function stockWidthToSet(tab: ShipQueueTab, current: number): number | null {
  const isDefault = [...Object.values(STOCK_WIDTH), ...OLD_STOCK_DEFAULTS].some((w) => Math.abs(w - current) < 1)
  const next = STOCK_WIDTH[tab]
  return isDefault && Math.abs(next - current) >= 1 ? next : null
}

/**
 * Ship by: 176 ("Today, 3h left" + the DueCell bar); its minimum too, so an older saved 124 opens at 176. Where there is room it takes a part
 * of it, up to 240: "The buyer wants size 43, not 42" under the time needs 190, and at 1440 it ended in "…" beside empty places.
 */
export const SHIP_BY_WIDTH = 176

/** The columns, built once. `verbs` is read when a cell draws; no colDef carries page state (see `live`). */
export function shipQueueColumns(verbs: RefObject<RowVerbs>): ColDef<QueueOrder>[] {
  // No header ⋮ menu on any column (lead L5, 2026-12-11): board O02 draws none and no other Outbound grid has one.
  return queueColumnList(verbs).map((c) => ({ ...c, suppressHeaderMenuButton: true }))
}

function queueColumnList(verbs: RefObject<RowVerbs>): ColDef<QueueOrder>[] {
  // Widths at 1440 (board O02, visual pass 2026-12-14): the grid has 1372 px, the tick 43. Fixed where a word must stay
  // whole — Order 196 ("Amazon DE · FBM · Business"), Ship by 176 ("Today, 3h left" + the 48 px DueCell bar), Value 96
  // ("€1,347.00"). Stock follows the tab (STOCK_WIDTH: 64 a check, 260 Waiting, 200 On hold with its reason, 184 Snoozed), the rate too
  // (RATE_WIDTH: 100 a dimmed "—", 195 On hold), Action as well (actionWidthFor). Items and Buyer share what is left (flex
  // 1 : 0.6), ~293 / 176 on Ready. Their minimums 240 / 150 keep a product name, its SKU and an e-mail whole (fix batch V,
  // board O03): on Waiting for stock, where Stock and Action are wide, the grid scrolls sideways rather than cut them.
  return [
    {
      colId: 'order', headerName: 'Order', field: 'channelOrderId', cellRenderer: live(OrderCell, verbs, 'QueueOrderCell'), minWidth: 196, width: 196,
      sortable: false, lockPosition: 'left',
    },
    { colId: 'customer', headerName: 'Customer', field: 'customerName', cellRenderer: CustomerCell, minWidth: 108, flex: 0.6, sortable: false },
    {
      colId: 'shipTo', headerName: 'Ship to', valueGetter: (p) => (p.data ? shipToCountryOfRow(p.data) || '—' : ''), minWidth: 64, width: 64,
      sortable: false, suppressHeaderMenuButton: true,
    },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => (p.data ? itemsWords(p.data) : ''), cellRenderer: ItemsCell, minWidth: 200, flex: 1, sortable: false },
    {
      colId: 'stock', headerName: 'Stock', valueGetter: (p) => p.data?.stockState ?? '', cellRenderer: live(StockCell, verbs, 'QueueStockCell'),
      // The mark has a tip, and a cell with a tip does not cut its lines: a long reason of a hold ran over the value and the ship-by time beside it.
      cellClass: 'nds-ag-cell-clip', minWidth: STOCK_WIDTH.ready, width: STOCK_WIDTH.ready, sortable: false,
    },
    {
      colId: 'value', headerName: 'Value', valueGetter: (p) => (p.data ? moneyWords(p.data.totalPrice, p.data.currencyCode) : ''),
      // 108: "€12,347.00" and "CHF 1,347.00" stay whole.
      minWidth: 108, width: 108, sortable: false, type: 'rightAligned', suppressHeaderMenuButton: true,
    },
    { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.shipByDate ?? '', cellRenderer: ShipByCell, minWidth: SHIP_BY_WIDTH, maxWidth: 240, flex: 0.75, sortable: false },
    { colId: 'rate', headerName: 'Carrier · rate', cellRenderer: live(RateCell, verbs, 'QueueRateCell'), minWidth: RATE_WIDTH.one, width: RATE_WIDTH.one, sortable: false },
    {
      colId: 'action', headerName: 'Action', cellRenderer: live(ActionCell, verbs, 'QueueActionCell'), minWidth: ACTION_WIDTH.held, width: ACTION_WIDTH.one,
      // Always in sight, as in Shipments: on a small screen (and on Waiting for stock) the row's button slid out at the right.
      pinned: 'right', sortable: false, resizable: false, suppressHeaderMenuButton: true,
    },
  ]
}
