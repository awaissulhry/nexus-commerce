import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { OrderChip } from '@nexus/factory-domain/sales/portal-orders/status'
import type { OrderRow, OrdersRead, PortalCell, SheetLine, SheetWaitKind } from '../api'
import { lifeOf, pageOf, rowNameOf, rowTitleOf, waitChipsOf, type RowPage, type WaitChip } from './model'
// owb-po7b: S2's ONE sheet part's fixed types (no index.ts: imported from its files), the base's status → life map, the own columns.
import type { OrdersSheetOrder, SheetAsk, SheetChip, SheetColumnId, SheetDepartmentStep } from '../../../../lib/orders-sheet/model'
import { lifeOfStatus, type OrderStatusCode } from '../../../../lib/order-cells/model'
import { sheetPairOf } from '../../../../lib/orders-sheet/rows' // owr-s2-40 (D3 a): the read's front + back pair as the part's
import type { OwnColumn } from '../../../../lib/order-lines/schema'
import type { RequestRow, RequestStateCode } from '../../requests/api' // owb-po-f4b: a request written like an e-mail, a row of the Sheet
import { matchesSearch, requestOrder, stateTone } from '../../requests/model'
import { piecesOfRow, requestsOf } from '../list-view-model' // next round 2026-12-18: piecesOfRow (the pieces that stay)
import type { CustomerGroup } from '../../../../lib/order-groups/groups'
import { waitsChipOf } from '../../../../lib/order-waits/chip' // N14 (Session 3 PR 2)
import { waitsWordsFor } from '../../../../lib/order-waits/words'
import { IN_WORK } from './in-work'

/**
 * owb-po7.1 — the portal sheet read → the sheet's rows: ONE P row per order (an ORDER, a sent REQUEST or a DRAFT) and ONE C row per line
 * under it. The shape the ONE sheet part (S2's `lib/orders-sheet`, kind `portal`) is fed; until that part is on main the rows are this
 * page's own, and the mount maps them one to one. NEVER a price: no price, amount, net or currency key leaves here (the orders sheet has
 * no price column for anybody). The office-ticked portal columns (`values`) are kept on the P row, as the list and the Excel keep them.
 */

export type SheetRowKind = 'ORDER' | 'REQUEST' | 'DRAFT'

export interface SheetParentRow {
  readonly row: 'P'
  readonly key: string
  readonly id: string
  readonly kind: SheetRowKind
  readonly page: RowPage | null
  /** The subject, else the PO; null: the host says "No subject yet". */
  readonly subject: string | null
  /** The customer's own number ("Your order 12") — an order's, and owr-s2-22 a sent order's (given at its Send); never an office series. */
  readonly yourNumber: string | null
  /** The first line's model in words (Product). */
  readonly product: string | null
  readonly wanted: string | null
  readonly promised: string | null
  readonly life: OrderLife | null
  readonly waits: readonly WaitChip[]
  readonly pieces: number
  readonly ownColumnIds: readonly string[]
  /** The office-ticked portal columns' cells, by column id (kept as today). */
  readonly values: Readonly<Record<string, PortalCell>>
  readonly may: NonNullable<OrderRow['may']> | null
  readonly version: number | null
}

export interface SheetChildRow {
  readonly row: 'C'
  readonly key: string
  readonly parentId: string
  readonly lineId: string
  readonly seq: number
  readonly model: SheetLine['model']
  readonly material: string | null
  readonly sizes: string | null
  readonly pieces: number
  readonly ownValues: SheetLine['ownValues']
}

export type SheetRow = SheetParentRow | SheetChildRow

/** One order's P row and its C rows. */
export function sheetRowsOfOrder(order: OrderRow, locale: 'it' | 'en'): SheetRow[] {
  const lines = order.lines ?? []
  const first = lines[0]
  const parent: SheetParentRow = {
    row: 'P',
    key: `P:${order.id}`,
    id: order.id,
    kind: order.kind,
    page: pageOf(order),
    subject: rowTitleOf(order),
    yourNumber: order.yourNumber ? order.yourNumber.words[locale] : null,
    product: first ? first.model.words : null,
    wanted: order.requestedDate,
    promised: order.promiseDate,
    life: lifeOf(order),
    waits: waitChipsOf(order.waits),
    pieces: piecesOfRow(order.pieces),
    ownColumnIds: order.ownColumnIds ?? [],
    values: order.values ?? {},
    may: order.may ?? null,
    version: order.version ?? null,
  }
  const children: SheetChildRow[] = lines.map((line) => ({
    row: 'C',
    key: `C:${order.id}:${line.id}`,
    parentId: order.id,
    lineId: line.id,
    seq: line.seq,
    model: line.model,
    material: line.material,
    sizes: line.sizes,
    pieces: line.pieces,
    ownValues: line.ownValues,
  }))
  return [parent, ...children]
}

/** Every row of the read, in its order (the drafts where the read puts them; the host hides withdrawn rows behind their chip). */
export const sheetRowsOf = (read: Pick<OrdersRead, 'items'>, locale: 'it' | 'en'): SheetRow[] => read.items.flatMap((order) => sheetRowsOfOrder(order, locale))

// ---- owb-po7b (po7.1, the mount): the read → S2's ONE sheet part (`lib/orders-sheet`, kind `portal`) ------------------------------
// The part's types are FIXED (lib/orders-sheet/model.ts): an order (ORDER, or a Draft / Sent request) with its lines; no price field
// anywhere. Each "Waits · news" chip is a door the page resolves (`chat:` / `design:` / `open:` + the row's key). A draft's own lines are
// typed in place (DRAFT); every other row reads (the order page asks for a change after Confirm).

/** The portal sheet's columns, in the design's order (§ 5b): no Customer, no price column for anybody. */
export const PORTAL_SHEET_COLUMNS: readonly SheetColumnId[] = Object.freeze(['what', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act'])
/** owr-s2-3 (P12): where Customise keeps the columns a person picked (this browser only). */
export const PORTAL_COLUMNS_KEY = 'fw.portal-sheet.columns'

/** The tabs of the Orders page, in their order: what is being made first; the customer's drafts have their own. */
export const PORTAL_SHEET_FILTERS = ['OPEN', 'SHIPPED', 'DELIVERED', 'DRAFT', 'ALL'] as const
export type PortalSheetFilter = (typeof PORTAL_SHEET_FILTERS)[number]
export const isPortalSheetFilter = (value: string | null | undefined): value is PortalSheetFilter => (PORTAL_SHEET_FILTERS as readonly string[]).includes(value ?? '')

/**
 * The Export file's chip (B-TH-246: "the group shown"): the tab the person sees, as the server's chip of the same name. Under All every
 * order and Sent order, delivered and cancelled too, as the tab shows them (the requests written to us and the drafts are never in the file).
 */
export const fileChipOf = (tab: PortalSheetFilter): OrderChip => (tab === 'DRAFT' ? 'ALL' : tab)

const WAIT_ICON: Readonly<Record<SheetWaitKind, string>> = { NEW_MESSAGES: 'message-circle', DESIGN_APPROVAL: 'image', SEND_LABEL: 'truck', ASKED: 'hourglass', OPEN_DETAILS: 'hourglass' /* owb-po-lm2: the prototype's "n open" */, LATE: 'clock' }

/** A door target of a chip, as the page reads it back (`parseTarget` of lib/orders-sheet/rows). */
export const waitTargetOf = (door: WaitChip['door'], key: string): string => `${door === 'chat' ? 'chat' : door === 'design' ? 'design' : 'open'}:${key}`

/** The line's key in the sheet (unique across the grid): the order's id and the line's. */
export const sheetLineKeyOf = (orderId: string, lineId: string): string => `${orderId}:${lineId}`
/** The line's id back from its key. */
export const lineIdOfKey = (key: string): string => key.slice(key.indexOf(':') + 1)

export interface SheetOrdersContext {
  readonly locale: 'it' | 'en'
  /** The page's words (`portal-ordering` › `ordersSheet`). */
  readonly t: (key: string, params?: Readonly<Record<string, string | number>>) => string
  /** The own columns the page's rows use (the read's `ownColumns`). */
  readonly ownColumns: readonly OwnColumn[]
  /** owr-s2-3 (P14): the person may ask a change after Confirm (portal.salesOrders.ask, not an office preview). Absent: no. */
  readonly mayAsk?: boolean
  /** owr-s2-3 (P5): the person may order (portal.orderRequests.manage, not a preview): a sent order's "x" withdraws it. Absent: no. */
  readonly mayOrder?: boolean
  /**
   * owr-portal-fa (H2; prototype sheet.js:91 — a draft's main button is "Send…" for every portal person): the person keeps drafts
   * (portal.orderDrafts.edit, not a preview) — Send… shows on every draft; who may not order reads in its window who sends it (sheet.js:143).
   * Absent: the server's `may.send` only.
   */
  readonly keepsDrafts?: boolean
  /** N15 (Session 3 PR 2): this person marks rows for themselves (false in the office's preview of the portal). Absent: no. */
  readonly mayMark?: boolean
}

/** owr-s2-3 (P14): the lives an order is asked a change in (after Confirm, before it leaves): the ask cells and "Ask the factory to cancel". */
export const ASKABLE_LIVES: readonly OrderLife[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP'])

/**
 * owr-s2-3 (P15; prototype sheet.js newsChips): the row's "Waits · news" chips in the design's order — the new messages, "Remake of
 * order 13" (violet, a door to that order), "Designer helps" (pink, a door to the chat), then what waits (the design's yes, the label,
 * the asks, the open details, late).
 * N14, N15 (owner round 2026-12-17, Session 3 PR 2; picture 12): first "N for you" (the order with its window open) and, apart from it,
 * "N asked by you" (grey), then what the factory did since this person last opened it: "Order confirmed" · "n new file" · "n new".
 */
export function sheetChipsOf(order: Pick<OrderRow, 'waits' | 'remakeOf' | 'designerHelps' | 'news' | 'waitCounts'>, key: string, open: boolean, ctx: Pick<SheetOrdersContext, 'locale' | 't'>): SheetChip[] {
  const chipOf = (chip: WaitChip): SheetChip => ({
    tone: chip.tone,
    icon: WAIT_ICON[chip.kind],
    words: ctx.t(`ordersSheet.${chip.key}`, { count: chip.count ?? 1 }),
    door: open ? { kind: chip.door === 'design' ? 'window' : 'page', target: waitTargetOf(chip.door, key) } : null,
  })
  const waits = waitChipsOf(order.waits)
  const told = order.news
  const newsOf = (words: string, tip: string, icon: string, act: 'open' | 'files' | 'chat', count = 1): SheetChip => ({ tone: 'info', icon, mark: 'news', words: ctx.t(`ordersSheet.news.${words}`, { count }), hint: ctx.t(`ordersSheet.news.${tip}`, { count }), door: open ? { kind: 'page', target: `${act}:${key}` } : null })
  // An answer without the news: the chat's unread count, as before.
  const messages = told
    ? [
        ...(told.newOrder ? [newsOf('confirmed', 'confirmedTip', 'check-check', 'open')] : []),
        ...(told.newFiles > 0 ? [newsOf('files', 'filesTip', 'file-text', 'files', told.newFiles)] : []),
        ...(told.newMessages > 0 ? [newsOf('messages', 'messagesTip', 'message-circle', 'chat', told.newMessages)] : []),
      ]
    : waits.filter((chip) => chip.kind === 'NEW_MESSAGES').map(chipOf)
  const you = waitsChipOf(order.waitCounts, waitsWordsFor(ctx.locale, 'outside'), open ? `waits:${key}` : null, 'portal') // next round B1: else "N wait on the factory"
  const asked = waits.filter((chip) => chip.kind === 'ASKED').map(chipOf)
  const own: SheetChip[] = [
    ...(order.remakeOf ? [{ tone: 'neutral' as const, hue: 'violet' as const, icon: 'undo-2', words: ctx.t('ordersSheet.remakeOf', { number: order.remakeOf.yourNumber.words[ctx.locale] }), hint: ctx.t('ordersSheet.remakeOfTip'), door: { kind: 'page' as const, target: `remake:${key}` } }] : []),
    ...(order.designerHelps ? [{ tone: 'neutral' as const, hue: 'pink' as const, icon: 'image', words: ctx.t('ordersSheet.designerHelps'), hint: ctx.t('ordersSheet.designerHelpsTip'), door: open ? { kind: 'page' as const, target: `chat:${key}` } : null }] : []),
  ]
  return [...you, ...asked, ...messages, ...own, ...waits.filter((chip) => chip.kind !== 'NEW_MESSAGES' && chip.kind !== 'ASKED').map(chipOf)]
}

/** owr-s2-3 (P14): a line's open asks as the part draws them ("⌛ to" beside the value now). */
export const sheetAsksOf = (line: Pick<SheetLine, 'asks'>): SheetAsk[] => (line.asks ?? []).map((ask) => ({ requestId: ask.askId, column: ask.column, from: ask.from, to: ask.to }))

/** One row of the read as the part's order (an older answer without a life word: from its customer status). */
export function sheetOrderOf(order: OrderRow, ctx: SheetOrdersContext): OrdersSheetOrder {
  const page = pageOf(order)
  const key = order.id
  const draft = order.kind === 'DRAFT'
  const columns = new Map(ctx.ownColumns.map((column) => [column.id, column]))
  const chips = sheetChipsOf(order, key, page !== null, ctx)
  const life = lifeOf(order) ?? lifeOfStatus(order.status as OrderStatusCode).life
  // owr-s2-3 (P14): after Confirm and before it leaves, a person who may ask types an ask in a cell and asks to cancel from the "x".
  const askable = order.kind === 'ORDER' && ASKABLE_LIVES.includes(life) && (ctx.mayAsk ?? false)
  const name = rowNameOf(order, ctx.locale)
  return {
    key,
    record: { kind: order.kind === 'ORDER' ? 'ORDER' : 'REQUEST', id: page?.id ?? order.id, version: order.version ?? 0 },
    // owb-po-lm2d (settle 3): a draft has no number (the part says Draft). owr-s2-22 (design core.js:352 `portalNo`): a sent order says its
    // own "Your order 7" (the read's `yourNumber`); one sent before the number existed: "Your order". owr-s2-31 (look S2-23b): the ONE
    // rule Home names its cards with too (`rowNameOf`).
    number: name.kind === 'NUMBER' ? name.words : name.kind === 'YOUR_ORDER' ? ctx.t('ordersSheet.yourOrder') : null,
    subject: rowTitleOf(order),
    customer: null,
    life,
    wantedFor: order.requestedDate,
    promised: order.promiseDate,
    daysLate: null,
    where: null,
    stageWord: order.stage?.[ctx.locale] ?? null,
    refused: order.lifeNote?.kind === 'REFUSED',
    picture: null,
    pair: sheetPairOf(order.pictures), // owr-s2-40 (D3 a): the first product line's front + back, while no picture of its own is chosen
    // owb-po-lm7 (S2's dot strip, #2229): an order's departments; owr-s2-3 (P8, owr-s2-1): a draft's and a sent order's too (every
    // department still to come: the route of its lines' products).
    departments: (order.departments ?? []).map((step) => ({ no: step.no, state: DEPARTMENT_STATE[step.state] })),
    chips,
    unread: order.unread ?? false, // N15 (Session 3 PR 2): bold on a soft tint
    snippet: order.snippet ?? null, // N32: the grey second line under the subject
    pieces: piecesOfRow(order.pieces),
    may: {
      open: page !== null,
      send: draft && ((order.may?.send ?? false) || (ctx.keepsDrafts ?? false)),
      deleteDraft: draft && (order.may?.delete ?? false),
      // owr-s2-3 (P5): a sent order the factory has not decided is withdrawn from its "x" (POST …/withdraw: kept under "Withdrawn"); a
      // draft has no Withdraw on the server — its bin deletes it.
      // PR-16: never on one withdrawn or refused already (kept under ‹Withdrawn›: open only), nor on one answered with a quote.
      withdraw: order.kind === 'REQUEST' && life !== 'WITHDRAWN' && order.lifeNote?.kind !== 'QUOTE' && (ctx.mayOrder ?? false),
      askCancel: askable,
      editLines: draft && (order.may?.edit ?? false) ? 'DRAFT' : askable ? 'ASK' : null,
      ...((ctx.mayMark ?? false) && !draft && page !== null ? { mark: true } : {}), // N15: Mark as not read / as read (never in the office's preview)
    },
    lines: (order.lines ?? []).map((line) => ({
      key: sheetLineKeyOf(order.id, line.id),
      id: line.id,
      seq: line.seq,
      kind: line.model.kind === 'OWN' || line.model.kind === 'RANGE' ? 'CATALOGUE' : 'DESCRIBED',
      product: line.product ?? null, // session 2 PR 2 (N13): a line that names a product shows it, never "Other"
      text: line.model.words,
      material: line.material,
      sizes: line.sizes,
      sizeFileId: null,
      pieces: line.pieces,
      own: Object.values(line.ownValues).flatMap((value) => {
        const column = columns.get(value.columnId)
        return column ? [{ columnId: column.id, name: column.name, kind: column.kind, value: value.value }] : []
      }),
      asks: sheetAsksOf(line),
      picture: line.picture?.small ? { url: line.picture.small.url } : null, // owb-po-lm7: the C row's picture (null: the kind mark)
      pair: sheetPairOf(line.pictures), // owr-s2-40 (D3 a): the piece's front + back in its colour
    })),
  }
}

/**
 * owb-po-lm2d — ONE count rule for the tabs and the rows (drafts + sent requests + orders): the Sheet reads every row once (chip ALL) and a
 * tab holds the rows of its life words — In work: Sent…Ready to ship · Shipped: Shipped, At our warehouse · Delivered · Drafts.
 */
export function tabHolds(filter: PortalSheetFilter, life: OrderLife): boolean {
  if (filter === 'OPEN') return IN_WORK.includes(life)
  if (filter === 'SHIPPED') return life === 'SHIPPED' || life === 'AT_OUR_WAREHOUSE'
  if (filter === 'DELIVERED') return life === 'DELIVERED'
  if (filter === 'DRAFT') return life === 'DRAFT'
  return true
}

/** owb-po-lm7: the read's department states in the part's words. */
const DEPARTMENT_STATE: Readonly<Record<'DONE' | 'NOW' | 'TO_COME', SheetDepartmentStep['state']>> = { DONE: 'done', NOW: 'now', TO_COME: 'later' }

/** Every row of the read as the part's orders: withdrawn ones only when their chip is on; one the factory refused is always there. */
export const sheetOrdersOf = (items: readonly OrderRow[], ctx: SheetOrdersContext, showWithdrawn: boolean): OrdersSheetOrder[] =>
  items.filter((order) => showWithdrawn || order.life !== 'WITHDRAWN' || order.lifeNote?.kind === 'REFUSED').map((order) => sheetOrderOf(order, ctx))

// ---- owb-po-f4b (F3 browser stop th1b/th7: a door lost by po7b): a request written like an e-mail (GET /portal/inquiries) is a row of
// the Sheet as it is of the List — a P row with no lines: "Your request 7" (never the office's INQ- number), its subject, the date wanted,
// its pieces, its state's words as the news chip (amber when it needs the customer) whose door — like Open — is the request's page. It
// is never typed (no `may`), and its picture is never read (its key and record id carry `inquiry:`; the page's picture read skips them).

/** The key (and the record id) of a request row: never an order's or a draft's. */
export const INQUIRY_KEY = 'inquiry:'
export const isInquiryKey = (key: string): boolean => key.startsWith(INQUIRY_KEY)
export const inquiryIdOfKey = (key: string): string => key.slice(INQUIRY_KEY.length)

/** The request's state as a life word: open ones are with the factory (Sent), an order made is Confirmed, the rest are closed. */
export function inquiryLifeOf(code: RequestStateCode): OrderLife {
  if (code === 'ORDER_CONFIRMED') return 'CONFIRMED'
  if (code === 'DECLINED' || code === 'CLOSED' || code === 'WITHDRAWN') return 'WITHDRAWN'
  return 'SENT'
}

export function sheetOrderOfInquiry(request: RequestRow, ctx: Pick<SheetOrdersContext, 'locale' | 't'>): OrdersSheetOrder {
  const key = `${INQUIRY_KEY}${request.id}`
  return {
    key,
    record: { kind: 'REQUEST', id: key, version: 0 },
    number: request.yourNumber ? request.yourNumber.words[ctx.locale] : ctx.t('ordersSheet.request'),
    subject: request.subject.trim() === '' ? null : request.subject,
    customer: null,
    life: inquiryLifeOf(request.state.code),
    wantedFor: request.wantedDate,
    promised: null,
    daysLate: null,
    where: null,
    picture: null,
    departments: [],
    chips: [{ tone: request.state.open ? (request.state.needsYou ? 'warning' : stateTone(request.state.code)) : 'neutral', icon: request.state.needsYou ? 'hourglass' : 'mail', words: request.state.words[ctx.locale], door: { kind: 'page', target: `open:${key}` } }],
    pieces: request.pieces,
    may: { open: true, send: false, deleteDraft: false, withdraw: false, askCancel: false, editLines: null, pick: false, picture: false }, // owb-of-lm26: no tick box, no picture to choose
    lines: [],
  }
}

/** The requests the List shows for the group and the search (the one that needs you on top), as the Sheet's rows. */
export const sheetOrdersOfInquiries = (group: CustomerGroup | null, q: string, requests: readonly RequestRow[], ctx: Pick<SheetOrdersContext, 'locale' | 't'>, showWithdrawn: boolean): OrdersSheetOrder[] =>
  requestOrder(requestsOf(group, requests).filter((row) => matchesSearch(row, q, ctx.locale)))
    .map((request) => sheetOrderOfInquiry(request, ctx))
    .filter((order) => showWithdrawn || order.life !== 'WITHDRAWN')

/** PR-16: how many requests written like an e-mail the ‹Withdrawn› chip shows again (closed: declined, closed, withdrawn) — the group's and the search's, as sheetOrdersOfInquiries. */
export const withdrawnInquiries = (group: CustomerGroup | null, q: string, requests: readonly RequestRow[], locale: 'it' | 'en'): number =>
  requestsOf(group, requests).filter((row) => matchesSearch(row, q, locale) && inquiryLifeOf(row.state.code) === 'WITHDRAWN').length
// ---- end owb-po-f4b
