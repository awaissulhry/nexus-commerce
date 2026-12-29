import { offerIsOver, offersFor, offersOf, type RequestOffer } from '../portal-ordering/offers'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { namedFor } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { orderLifeOf, type LifeNote, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import { handStepOf, standingStepsOf } from '../orders/step-read' // N16: the ONE read of the step by hand
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { choicesOf } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { lineModelOf, materialOf, sizesText, type LineModel } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { PORTAL_ORDER_REQUESTS_MANAGE } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { DRAFT_ROW_WORDS, isLate, waitsOf, type SheetRowKind, type SheetWait } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import type { CustomerOrderStatus } from '@nexus/factory-domain/sales/portal-orders/status'
import { unreadCounts, UNREAD_MAX } from '../../../platform/threads/reads'
import { columnsUsedBy, NO_OWN_COLUMNS, ownColumnsOf, type RecordOwnColumns } from '../own-columns/read'
import type { OwnColumnView, OwnValueView } from '../own-columns/store'
import { piecesOfLine } from '../portal-ordering/people'
import { listRequests } from '../portal-ordering/requests'
import { readLines as readDraftLines, readPeople as readDraftPeople } from '../portal-ordering/store'
import { orderLineLeatherNames } from '../../pricing/agreed-or-list' // owr-b-83 (F16, S5)
import { requestLineLeathersOf } from '../portal-ordering/choice-leather' // owr-b-83 (F16, S5)
import { portalWriter } from '../portal-ordering/writer'
import { isDraftKeeper, type PortalReader } from './access'
import type { PortalOrderList } from './orders'
import { closedRequests, dayOrNull, readLines as readOrderLines, readShipments, type ClosedRequestStatus } from './store'
// PR-16: a withdrawn or refused request's row — the customer's own number and the request's own state words (never the office's series).
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { REQUEST_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { atWarehouseOf } from '../../shipping/warehouse-leg/portal' // owb- po2.6 (S3's ss1, imported)
// owb-po-lms4: each C row's small picture (the order record's and the draft record's rule).
import { systemCallerOf } from '../../../platform/files/files'
import { linePicturesFor, type LinePicture } from './line-pictures'
// owr-s2-1 (owr- "orders, both doors", step 1 + 4): open asks per line (P14), remake + designer (P15), the front + back pair (P11 c).
import { asksOfLines, type OpenChange, type SheetAskColumn } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { designerHelpsOf, type DesignerRecord } from '../orders/designer-helps'
import { linePairsFor, type LinePair } from './line-pictures'
import { remakesOf, type RemakeOf } from './remakes'
import { snippetOf } from '@nexus/factory-domain/sales/orders/written-message' // s3-page (N32)
import { portalSeenReader, rowNewsFor } from '../orders/seen' // s3-page (N15)
import { leatherChoicesOf, linesInWork, toTellOf, type ToTell } from './to-tell'
import { orderWaitsOf, portalWaitsReader, waitCountsView, waitsOfKind } from '../orders/waits' // s3-page (N14); next round B3: waitsOfKind
import { portalTimeZone } from '../../../platform/portal/clock'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The portal orders sheet's rows as ONE order (owb- order workflow, S1 po1.1; design § 5b, § 5zi C, § 5zj A; the S1 build's FIXED
 * Shape "SHEET"). On top of GET /portal/sales-orders/sheet's rows (./sheet.ts):
 *
 *   drafts       the party's DRAFT requests become rows (kind DRAFT, status null) — read by the partner read of portal-ordering
 *                (listRequests: the party's own rows by row-level security), never a tenant read by party; only for a reader who
 *                keeps drafts (portal.orderDrafts.edit), on the first page of the OPEN and ALL chips, at the top, filtered by the
 *                search (their subject, title or PO). A Sent order (REQUEST) was a row already: it gets its page now.
 *   every row    `page` (the order page it opens: order or request), `life` + `lifeNote` (the base's nine words, orderLifeOf), `lines`
 *                (the C rows: model, material, sizes, pieces, own values; a draft line taken out counts nowhere; a fee line is no
 *                model), `ownColumnIds` (the columns ON it, in order), `waits` (unread messages, a design waiting for the customer's
 *                yes, its open asks, a draft's Still open items, late), `may` (edit, send, delete, take back, picture)
 *   the answer   `ownColumns`: the columns any row on the page uses, each once
 *
 * Walls: the partner's own rows first (row-level security), then the tenant's names of ONLY the styles of its own label or of our
 * own collection (brand wall); no price in any of these facts (the money wall: the sheet has no price column for anybody); no office
 * series (a row's `number` stays null, as ./orders.ts says); no worker, no office person.
 */

type ListItem = PortalOrderList['answer']['items'][number]

/** A sheet row before its facts: a list row, or a Draft (kind DRAFT, no customer status). */
export type SheetItem = Omit<ListItem, 'kind' | 'status'> & { readonly kind: SheetRowKind; readonly status: CustomerOrderStatus | null }

export interface SheetLine {
  readonly id: string
  readonly seq: number
  readonly model: LineModel
  /** Session 2 PR 2 (N13): the product it names (the brand wall's own list); null: none, or none this customer may see. */
  readonly product: { readonly code: string; readonly name: string; readonly productType: ProductType } | null
  readonly material: string | null
  readonly toTell: ToTell[]
  readonly sizes: string | null
  readonly pieces: number
  readonly ownValues: Record<string, OwnValueView>
  /** owb-po-lms4: the line's small picture (lms1/lms2's shape and rule); null: none. */
  readonly picture: LinePicture
  /** owr-s2-1 P11 c: the line's front + back pair in its colour; null: none marked. */
  readonly pictures: LinePair
  /** owr-s2-1 P14: an ORDER line's open change / cancel asks, oldest first; a Draft or Sent line: none. */
  readonly asks: SheetLineAsk[]
}

/** owr-s2-1 P14: one open ask on a line and column, who asked said from the reader's side (never a factory name). */
export interface SheetLineAsk {
  readonly askId: string
  readonly column: SheetAskColumn
  readonly from: string
  readonly to: string
  readonly countered: boolean
  readonly by: { readonly who: 'YOU' | 'COLLEAGUE' | 'FACTORY'; readonly name: string | null }
}

export interface SheetFacts {
  readonly page: { readonly kind: 'order' | 'request'; readonly id: string }
  readonly life: OrderLife
  readonly lifeNote: LifeNote | null
  readonly lines: SheetLine[]
  readonly ownColumnIds: string[]
  readonly waits: { kind: SheetWait; count: number | null }[]
  readonly may: { readonly edit: boolean; readonly send: boolean; readonly delete: boolean; readonly takeBack: boolean; readonly picture: boolean }
  /** owr-s2-1 P15: the past order the row remakes (./remakes.ts, the order record's rule); null: none. */
  readonly remakeOf: RemakeOf | null
  /** owr-s2-1 P15: the customer's Factory designer helps (../orders/designer-helps.ts, the office sheet's rule): a yes/no only. */
  readonly designerHelps: boolean
  /**
   * owr-s2-40 (D3 a; prototype ui.js:19 orderPage): the pair the row's own picture place draws — its first line that names a product
   * (its `pictures`, linePairsFor's walls), only while no picture of the order's own is chosen; null: none (the one picture as before).
   */
  readonly pictures: LinePair
  // ---- s3-page (owner round 2026-12-17, Session 3 PR 2): not read (N15), what is new, the first words it was sent with (N32), what waits (N14).
  readonly unread: boolean
  readonly news: { readonly newOrder: boolean; readonly newFiles: number; readonly newMessages: number }
  readonly snippet: string | null
  readonly waitCounts: { readonly forYou: number; readonly onOther: number }
  // ---- end s3-page
}

/** What the draft rows say beside their row (from the portal-ordering read). */
interface DraftFacts {
  readonly openCount: number
  readonly startedByReader: boolean
}

/** A shipment at the factory's warehouse that waits for the customer's label: arrived there, not sent on, no label yet. */
export const waitsForLabel = (leg: { readonly since: string | null; readonly sentOn: boolean; readonly labelSent: boolean } | undefined): boolean => leg !== undefined && leg.since !== null && !leg.sentOn && !leg.labelSent

/** The search of a draft row: its subject, title or PO (a number alone: a PO holding it; a draft has no number of its own). */
function draftFound(q: string | undefined, words: readonly (string | null)[]): boolean {
  const text = q?.trim() ?? ''
  if (text === '') return true
  if (/^#\d{1,9}$/.test(text)) return false
  return words.some((value) => value !== null && value.toLowerCase().includes(text.toLowerCase()))
}

/** The party's drafts as sheet rows (see the file's head), each with what its row needs to say beside it. */
export async function draftRows(app: FastifyInstance, request: FastifyRequest, reader: PortalReader, q: string | undefined): Promise<{ readonly rows: SheetItem[]; readonly facts: Map<string, DraftFacts> }> {
  // owr-s2-fl3: the reader keeps drafts — ./access isDraftKeeper, the ONE rule of the list's drafts option and the card's count too.
  if (!isDraftKeeper(reader)) return { rows: [], facts: new Map() }
  const { requests } = await listRequests(portalWriter(app, request), { status: 'DRAFT' })
  const found = requests.filter((row) => row.status === 'DRAFT' && draftFound(q, [row.subject, row.draft?.title ?? null, row.customerRef]))
  const rows: SheetItem[] = found.map((row) => ({
    kind: 'DRAFT',
    id: row.id,
    customerRef: row.customerRef,
    subject: row.subject ?? row.draft?.title ?? null,
    // Never an office series (a draft taken back keeps its request number: not the customer's to read).
    number: null,
    yourNumber: null,
    orderedOn: null,
    status: null,
    words: { ...DRAFT_ROW_WORDS },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: row.requestedDate,
    pieces: { ordered: row.pieces, shipped: 0, open: row.pieces, closedShort: 0 },
    netAmount: asMoney('price', null as number | null),
    currency: row.currency,
    nextShipment: null,
    progressPercent: null,
    needsYou: false,
  }))
  return { rows, facts: new Map(found.map((row) => [row.id, { openCount: row.draft?.openCount ?? 0, startedByReader: row.draft?.startedBy.who === 'YOU' }])) }
}

// ---- PR-16 (video build 2026-12-20, CUS-04; design R1 § W4 "Withdrawn orders are kept, but hidden"): the sheet's ‹Withdrawn n› ----------
/** The search of a withdrawn row: its subject or PO; a number alone ("7", "#7") its own number, exactly (or, without "#", a PO holding it). */
export function closedFound(q: string | undefined, row: { readonly subject: string | null; readonly customerRef: string | null; readonly customerSeq: number | null }): boolean {
  const text = q?.trim() ?? ''
  if (text === '') return true
  if (/^#?\d{1,9}$/.test(text)) return row.customerSeq === Number(text.replace(/^#/, '')) || (!text.startsWith('#') && (row.customerRef ?? '').includes(text))
  return [row.subject, row.customerRef].some((value) => value !== null && value.toLowerCase().includes(text.toLowerCase()))
}

/** A sent order whose offer is over, in the kept rows. */
const OFFER_OVER_WORDS = { it: 'Offerta chiusa', en: 'Quote closed' } as const

/**
 * The party's withdrawn and refused requests (./store closedRequests: the partner read, the party's own rows) as sheet rows — kind REQUEST,
 * customer status CANCELLED (the chips' word for what left), the request's own words ("Withdrawn", "Not accepted"), the customer's own
 * number, no office series, no price — filtered by the search; `styles` for the filter bar. Their life is WITHDRAWN (sheetFacts).
 */
export async function closedRows(request: FastifyRequest, reader: PortalReader, q: string | undefined): Promise<{ readonly rows: SheetItem[]; readonly styles: Map<string, string[]> }> {
  const found = (await request.withClient((client) => closedRequests(client, { companyId: reader.session.company.id, partyId: reader.session.partyId }, offersFor(reader)))).filter((row) => closedFound(q, row))
  const zone = await portalTimeZone(request)
  const rows: SheetItem[] = found.map((row) => ({
    kind: 'REQUEST',
    id: row.id,
    customerRef: row.customerRef,
    subject: row.subject,
    number: null,
    yourNumber: customerNumberOf('ORDER', row.customerSeq),
    orderedOn: row.sentAt ? businessDate(row.sentAt, zone) : null,
    status: 'CANCELLED',
    words: { ...(row.offer ? OFFER_OVER_WORDS : REQUEST_STATUS_WORDS[row.status]) },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: dayOrNull(row.requestedDate),
    pieces: { ordered: row.pieces, shipped: 0, open: 0, closedShort: 0 },
    netAmount: asMoney('price', null as number | null),
    currency: row.currency,
    nextShipment: null,
    progressPercent: null,
    needsYou: false,
  }))
  return { rows, styles: new Map(found.map((row) => [row.id, row.styleIds])) }
}

/**
 * A request row's life by its own status: a draft, a sent one, one answered with our offer ("Sent · A quote"), or — PR-16 — one withdrawn or
 * refused, or whose offer is over (kept under ‹Withdrawn›).
 */
export function requestRowLife(kind: 'DRAFT' | 'REQUEST', status: string | null | undefined, offer?: RequestOffer): { life: OrderLife; note: LifeNote | null; closed: boolean } {
  if (kind === 'REQUEST' && status === 'ACCEPTED' && offer) {
    const over = offerIsOver(offer)
    const answer = orderLifeOf({ request: { status: 'ACCEPTED', acceptedAs: 'QUOTE', quoteOver: over } })
    return { life: answer.life, note: answer.note, closed: over }
  }
  const closed = kind === 'REQUEST' && (status === 'WITHDRAWN' || status === 'REFUSED')
  const answer = orderLifeOf({ request: { status: kind === 'DRAFT' ? 'DRAFT' : closed ? (status as ClosedRequestStatus) : 'SENT' } })
  return { life: answer.life, note: answer.note, closed }
}
// ---- end PR-16

/** The facts of every row of the page and the columns they use (see the file's head). */
export async function sheetFacts(request: FastifyRequest, reader: PortalReader, items: readonly SheetItem[], drafts: ReadonlyMap<string, DraftFacts>, today: BusinessDate): Promise<{ readonly facts: Map<string, SheetFacts>; readonly ownColumns: OwnColumnView[] }> {
  const partyId = reader.session.partyId
  const scope = { companyId: reader.session.company.id, partyId }
  const orderIds = items.filter((item) => item.kind === 'ORDER').map((item) => item.id)
  const requestIds = items.filter((item) => item.kind !== 'ORDER').map((item) => item.id)
  const sentIds = items.filter((item) => item.kind === 'REQUEST').map((item) => item.id)
  // The partner's own rows (row-level security: the party's only).
  const own = await request.withClient(async (client) => ({
    // owr-s2-40: + pictureFileId (the order's chosen picture: the partner reads it, as POST /portal/sales-orders/pictures does).
    orders: orderIds.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, status: true, pictureFileId: true } }) : [],
    // owr-s2-40: the Draft and Sent orders' chosen pictures (the party's own rows, row-level security).
    requestPictures: requestIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, pictureFileId: true, note: true /* N32 */, status: true /* PR-16 */, quoteId: true } }) : [],
    orderLines: await readOrderLines(client, orderIds),
    requestLines: await readDraftLines(client, requestIds),
    people: await readDraftPeople(client, requestIds),
    columns: await ownColumnsOf(client, { requestIds, orderIds }),
    // owr-s2-1 P14: the open CHANGE and CANCEL asks with their cells (the partner's own rows: who asked is its own person id).
    lineAsks: orderIds.length > 0
      ? await client.orderChangeRequest.findMany({
          where: { orderId: { in: orderIds }, status: { in: ['OPEN', 'COUNTERED'] }, kind: { in: ['CHANGE', 'CANCEL'] } },
          select: { id: true, orderId: true, kind: true, status: true, createdById: true, lines: { select: { orderLineId: true, size: true, quantityBefore: true, quantity: true, styleId: true, colourwayId: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      : [],
    // owb- po2.6: the page's orders' shipments (a shared one is on every order it carries), for "Send the shipping label".
    shipments: await readShipments(client, orderIds),
    // N16 (D1): the steps set by hand the office showed this customer (the partner role reads only those).
    standing: await standingStepsOf(client, orderIds, { customer: true }),
  }))
  // owr-s2-1 P14: + the styles and colourways an ask names (named through the same brand wall as the lines').
  const askedCells = own.lineAsks.flatMap((ask) => ask.lines)
  const styleIds = [...new Set([...own.orderLines.map((line) => line.styleId), ...own.requestLines.flatMap((line) => (line.styleId ? [line.styleId] : [])), ...askedCells.flatMap((cell) => (cell.styleId ? [cell.styleId] : []))])]
  const colourwayIds = [...new Set([...own.orderLines.map((line) => line.colourwayId), ...own.requestLines.flatMap((line) => (line.colourwayId ? [line.colourwayId] : [])), ...askedCells.flatMap((cell) => (cell.colourwayId ? [cell.colourwayId] : []))])]
  const askerIds = [...new Set(own.lineAsks.flatMap((ask) => (ask.createdById ? [ask.createdById] : [])))]
  // The tenant's names of the customer's own label and our own collection only (the brand wall), and whether the factory works on
  // a Sent order's design (a yes/no: never a style id reaches the portal).
  const tenant = await reader.inTenant(async (client) => {
    const styles = styleIds.length > 0 ? await namedFor(client, await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }, select: { id: true, code: true, name: true, productType: true, brandPartyId: true } }), reader.locale) : []
    const allowed = styles.map((style) => style.id)
    const colourways = colourwayIds.length > 0 && allowed.length > 0 ? await client.colourway.findMany({ where: { id: { in: colourwayIds }, styleId: { in: allowed } }, select: { id: true, name: true } }) : []
    const started = sentIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: sentIds }, partyId }, select: { id: true, styleIds: true } }) : []
    // owb- po2.6 (S3's seam): which of those shipments wait at the factory's warehouse for the customer's label (arrived, not sent on).
    const legs = await atWarehouseOf(client, { partyId, shipmentIds: own.shipments.map((row) => row.id) })
    // ---- owr-s2-1: who asked (the party's own people by name; any other person is the factory, never named), the past order each
    // row remakes and whether the customer's Factory designer helps — this party's rows only.
    const askers = askerIds.length > 0 ? await client.user.findMany({ where: { id: { in: askerIds } }, select: { id: true, displayName: true, audience: true, partyId: true } }) : []
    const remakes = await remakesOf(client, partyId, { orderIds, requestIds })
    const fromRequests = orderIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds }, partyId }, select: { id: true, salesOrderId: true, note: true /* N32 */ }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : []
    const designerRecords: DesignerRecord[] = items.map((item) =>
      item.kind === 'ORDER'
        ? { id: item.id, partyId, orderId: item.id, requestIds: fromRequests.filter((row) => row.salesOrderId === item.id).map((row) => row.id) }
        : { id: item.id, partyId, orderId: null, requestIds: [item.id] },
    )
    const helps = await designerHelpsOf(client, designerRecords)
    // ---- end owr-s2-1
    // owr-b-83 (F16, S5; prototype sheet.js:98 C row `it.leather`): each C row's LEATHER by name, read as the office and Confirm read it — a
    // confirmed line's from the ONE reader (pricing/agreed-or-list orderLineLeatherNames), a Draft / Sent CATALOGUE line's from its written
    // leather, else its material choice (portal-ordering/choice-leather requestLineLeathersOf). The partner role cannot read option values:
    // here, in the tenant's scope, for the party's OWN lines the partner read above found, of the styles it may name (the brand wall). A
    // name only, never its id; never a price.
    // s3-page (owner round 2026-12-17, Session 3 PR 2): what the reader has not read (N15) and what waits, for whom (N14) — the party's own
    // rows the partner read found, one query per kind for the page.
    const fresh = await rowNewsFor(client, portalSeenReader(reader), items.map((item) => ({ kind: item.kind === 'ORDER' ? ('ORDER' as const) : ('REQUEST' as const), id: item.id, partyId })))
    const waits = await orderWaitsOf(client, portalWaitsReader({ ...reader, partyId }), { orderIds, requestIds })
    const offers = await offersOf(client, { ids: own.requestPictures.map((row) => row.quoteId), partyId })
    const notes = new Map([...fromRequests].reverse().flatMap((row) => (row.salesOrderId ? [[row.salesOrderId, row.note] as const] : [])))
    const named = new Set(allowed)
    const orderLeathers = await orderLineLeatherNames(client, own.orderLines.filter((line) => line.kind !== 'FEE' && named.has(line.styleId)).map((line) => line.id), reader.locale)
    const requestLeathers = await requestLineLeathersOf(client, own.requestLines.filter((line) => line.kind === 'CATALOGUE' && line.styleId !== null && named.has(line.styleId)), reader.locale)
    const leathers = new Map([...orderLeathers, ...requestLeathers].map(([lineId, leather]): [string, string] => [lineId, leather.name]))
    const told = { choices: await leatherChoicesOf(client, allowed), inWork: await linesInWork(client, own.orderLines.map((line) => line.id)) }
    return { told, offers, styles: new Map(styles.map((style) => [style.id, style])), colourways: new Map(colourways.map((colourway) => [colourway.id, colourway.name])), started: new Set(started.filter((row) => row.styleIds.length > 0).map((row) => row.id)), legs, askers: new Map(askers.map((user) => [user.id, user])), remakes, helps, leathers, fresh, waits, notes }
  })
  const unread = new Map(
    (
      await unreadCounts(
        request,
        items.slice(0, UNREAD_MAX).map((item) => ({ type: item.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', id: item.id })),
      )
    ).counts.map((count) => [count.recordId, count.newCount]),
  )
  const statusOf = new Map(own.orders.map((order) => [order.id, order.status as SalesOrderStatus]))
  // Asked only of who may send a file: the button of the page is theirs.
  const maySendLabel = can(reader.actor, PORTAL_UPLOAD, { companyId: reader.session.company.id, partyId })
  // N14 (owner round 2026-12-17, Session 3 PR 2): "You asked" is what waits for the FACTORY — an open ask, new lines, and a counter-offer the customer said
  // yes to. A counter-offer they still have to answer is theirs to answer: it is in `waitCounts.forYou` (it was counted here as asked).
  const askedOfFactory = (id: string): number => (tenant.waits.get(id)?.onOther ?? []).filter((row) => row.kind === 'CHANGE_REQUEST' || row.kind === 'NEW_LINES' || row.kind === 'COUNTER_AGREED').length
  const styleWords = (styleId: string | null) => {
    const style = styleId ? tenant.styles.get(styleId) : undefined
    return style ? `${style.code} ${style.name}`.trim() : null
  }
  const productOf = (styleId: string | null): SheetLine['product'] => {
    const style = styleId ? tenant.styles.get(styleId) : undefined
    return style ? { code: style.code, name: style.name, productType: style.productType as ProductType } : null
  }
  const valuesOf = (columns: RecordOwnColumns, lineId: string): Record<string, OwnValueView> => ({ ...(columns.values[lineId] ?? {}) })
  const keepsDrafts = isDraftKeeper(reader) && !reader.session.preview // owr-s2-fl3: ./access isDraftKeeper (the ONE rule)
  const orders = can(reader.actor, PORTAL_ORDER_REQUESTS_MANAGE, scope) && !reader.session.preview
  // owb-po-lms4: the page's C rows' small pictures, in one read (the party's own lines only: the reads above).
  const pictures = await linePicturesFor(reader.inTenant, systemCallerOf(request)(reader.session.tenantId), partyId, [...own.orderLines.filter((line) => line.kind !== 'FEE'), ...own.requestLines])
  // owr-s2-1 P11 c: and their front + back pairs (the same walls).
  const pairs = await linePairsFor(reader.inTenant, systemCallerOf(request)(reader.session.tenantId), partyId, [...own.orderLines.filter((line) => line.kind !== 'FEE'), ...own.requestLines])
  // owr-s2-1 P14: who asked, from the reader's side — YOU, a COLLEAGUE of this customer (by name), else FACTORY (never a name).
  const byOf = (userId: string | null): SheetLineAsk['by'] => {
    const user = userId ? tenant.askers.get(userId) : undefined
    if (!user || user.audience !== 'PARTNER' || user.partyId !== partyId) return { who: 'FACTORY', name: null }
    return { who: userId === reader.session.userId ? 'YOU' : 'COLLEAGUE', name: user.displayName }
  }
  const askOf = new Map(own.lineAsks.map((ask) => [ask.id, ask]))
  // owr-s2-40 (D3 a): the rows with a picture of their own chosen draw it, never their first line's pair.
  const chosen = new Set([...own.orders, ...own.requestPictures].flatMap((row) => (row.pictureFileId ? [row.id] : [])))
  const requestStatus = new Map(own.requestPictures.map((row) => [row.id, row.status as string])) // PR-16
  const offerOf = new Map(own.requestPictures.flatMap((row) => { const offer = row.quoteId ? tenant.offers.get(row.quoteId) : undefined; return offer ? [[row.id, offer] as const] : [] }))
  const facts = new Map<string, SheetFacts>()
  for (const item of items) {
    const columns = own.columns.get(item.id) ?? NO_OWN_COLUMNS
    let lines: SheetLine[]
    let answer: { life: OrderLife; note: LifeNote | null }
    let may: SheetFacts['may']
    if (item.kind === 'ORDER') {
      // owr-s2-1 P14: the order's open asks per line and column (the office sheet's ONE rule, factory-domain asksOfLines).
      const goods = own.orderLines.filter((line) => line.orderId === item.id && line.kind !== 'FEE')
      const changes: OpenChange[] = own.lineAsks
        .filter((ask) => ask.orderId === item.id)
        .map((ask) => ({
          id: ask.id,
          kind: ask.kind as 'CHANGE' | 'CANCEL',
          lines: ask.lines.map((cell) => ({ ...cell, styleCode: cell.styleId ? (tenant.styles.get(cell.styleId)?.code ?? null) : null, colourName: cell.colourwayId ? (tenant.colourways.get(cell.colourwayId) ?? null) : null })),
        }))
      const asked = asksOfLines(
        goods.map((line) => ({ id: line.id, styleId: line.styleId, styleCode: tenant.styles.get(line.styleId)?.code ?? '', colourwayId: line.colourwayId, colourName: tenant.colourways.get(line.colourwayId) ?? '', pieces: line.quantity })),
        changes,
      )
      const asksOf = (lineId: string): SheetLineAsk[] =>
        (asked.get(lineId) ?? []).map((ask) => ({ askId: ask.requestId, column: ask.column, from: ask.from, to: ask.to, countered: askOf.get(ask.requestId)?.status === 'COUNTERED', by: byOf(askOf.get(ask.requestId)?.createdById ?? null) }))
      lines = goods
        .map((line) => ({
          id: line.id,
          seq: line.seq,
          model: lineModelOf({ styleId: tenant.styles.has(line.styleId) ? line.styleId : null, styleBrandPartyId: tenant.styles.get(line.styleId)?.brandPartyId ?? null, styleWords: styleWords(line.styleId), description: line.description, garmentType: null }, partyId),
          product: productOf(line.styleId),
          material: tenant.leathers.get(line.id) ?? null, // owr-b-83 (F16, S5): the line's leather; none: not decided yet
          sizes: sizeShown(sizesText(line.sizes) ?? line.baseSize),
          toTell: toTellOf({ id: line.id, styleId: line.styleId, material: tenant.leathers.get(line.id) ?? null, sizes: sizesText(line.sizes) ?? line.baseSize }, tenant.told),
          pieces: line.quantity,
          ownValues: valuesOf(columns, line.id),
          picture: pictures.get(line.id) ?? null, // owb-po-lms4
          pictures: pairs.get(line.id) ?? null, // owr-s2-1 P11 c
          asks: asksOf(line.id), // owr-s2-1 P14
        }))
      const raw = statusOf.get(item.id) ?? 'CONFIRMED'
      // N16: a step set by hand and shown to the customer is the life shown (its plain word, no note).
      answer = orderLifeOf({ order: { status: raw, handStep: handStepOf(raw, own.standing.get(item.id)), pieces: { shipped: item.pieces.shipped, total: item.pieces.ordered }, shipments: item.status === 'DELIVERED' ? { left: 1, delivered: 1 } : { left: 0, delivered: 0 } } })
      may = { edit: false, send: false, delete: false, takeBack: false, picture: keepsDrafts && raw !== 'CLOSED' && raw !== 'CANCELLED' }
    } else {
      lines = own.requestLines
        .filter((line) => line.requestId === item.id)
        .map((line) => {
          // owr-b-83 (F16, S5): a CATALOGUE line's leather (none: not decided yet); a described or made-to-measure line keeps its words
          const material = line.kind === 'CATALOGUE' ? (tenant.leathers.get(line.id) ?? null) : materialOf({ choices: choicesOf(line.choices), colourwayName: line.colourwayId ? (tenant.colourways.get(line.colourwayId) ?? null) : null })
          const sizes = line.byPerson ? null : sizesText(line.sizes)
          return {
          id: line.id,
          seq: line.seq,
          model: lineModelOf({ styleId: line.styleId && tenant.styles.has(line.styleId) ? line.styleId : null, styleBrandPartyId: line.styleId ? (tenant.styles.get(line.styleId)?.brandPartyId ?? null) : null, styleWords: styleWords(line.styleId), description: line.description, garmentType: line.garmentType }, partyId),
          product: productOf(line.styleId),
          material,
          sizes: sizeShown(sizes),
          // A line of people says its sizes with its people.
          // Answered with our offer: nothing is told on its lines any more.
          toTell: requestStatus.get(item.id) === 'ACCEPTED' ? [] : toTellOf({ id: line.id, styleId: line.styleId, words: line.description, garmentType: line.garmentType, material, sizes: line.byPerson ? '' : sizes }, tenant.told),
          pieces: piecesOfLine(line, own.people),
          ownValues: valuesOf(columns, line.id),
          picture: pictures.get(line.id) ?? null, // owb-po-lms4
          pictures: pairs.get(line.id) ?? null, // owr-s2-1 P11 c
          asks: [], // owr-s2-1 P14: a Draft or Sent line is typed, not asked
          }
        })
      const draft = item.kind === 'DRAFT' ? drafts.get(item.id) : undefined
      // PR-16: a withdrawn or refused request (asked with withdrawn=true) is WITHDRAWN, and nothing but open is done with it.
      const { closed, ...life } = requestRowLife(item.kind === 'DRAFT' ? 'DRAFT' : 'REQUEST', requestStatus.get(item.id), offerOf.get(item.id))
      answer = life
      may =
        item.kind === 'DRAFT'
          ? { edit: keepsDrafts, send: orders, delete: !reader.session.preview && (orders || (keepsDrafts && (draft?.startedByReader ?? false))), takeBack: false, picture: keepsDrafts }
          : closed
            ? { edit: false, send: false, delete: false, takeBack: false, picture: false }
            : { edit: false, send: false, delete: false, takeBack: orders && requestStatus.get(item.id) === 'SENT' && !tenant.started.has(item.id), picture: keepsDrafts }
    }
    const draft = drafts.get(item.id)
    facts.set(item.id, {
      page: { kind: item.kind === 'ORDER' ? 'order' : 'request', id: item.id },
      life: answer.life,
      lifeNote: answer.note,
      lines,
      ownColumnIds: columns.used.map((column) => column.id),
      waits: waitsOf({
        NEW_MESSAGES: unread.get(item.id) ?? 0,
        // Next round 2026-12-18 (B3): the page's own DESIGN rows (orderWaitsOf) — only for a person who may answer them (portal.approvals.view
        // AND portal.approve: the waits' gate), on the order, a line of it, or the Draft / Sent order it was confirmed from.
        DESIGN_APPROVAL: waitsOfKind(tenant.waits.get(item.id), 'DESIGN'),
        ASKED: askedOfFactory(item.id),
        // owb- po2.6: its shipments at the factory's warehouse that wait for the customer's label.
        SEND_LABEL: item.kind === 'ORDER' && maySendLabel ? own.shipments.filter((row) => row.salesOrderIds.includes(item.id) && waitsForLabel(tenant.legs.get(row.id))).length : 0,
        OPEN_DETAILS: draft?.openCount ?? 0,
        LATE: isLate(item.status, item.promiseDate, today),
      }),
      may,
      remakeOf: tenant.remakes.get(item.id) ?? null, // owr-s2-1 P15
      designerHelps: tenant.helps.has(item.id), // owr-s2-1 P15
      pictures: rowPairOf(chosen.has(item.id), item.kind === 'ORDER' ? lines.map((line) => line.id) : own.requestLines.filter((line) => line.requestId === item.id && line.styleId !== null).map((line) => line.id), pairs), // owr-s2-40
      // ---- s3-page (N15, N32, N14)
      unread: tenant.fresh.get(item.id)?.unread ?? false,
      news: { newOrder: tenant.fresh.get(item.id)?.newOrder ?? false, newFiles: tenant.fresh.get(item.id)?.newFiles ?? 0, newMessages: unread.get(item.id) ?? 0 },
      snippet: snippetOf(item.kind === 'ORDER' ? tenant.notes.get(item.id) : own.requestPictures.find((row) => row.id === item.id)?.note),
      waitCounts: waitCountsView(tenant.waits.get(item.id)),
      // ---- end s3-page
    })
  }
  return { facts, ownColumns: columnsUsedBy(own.columns.values()) }
}

/**
 * owr-s2-40 (D3 a; prototype ui.js:19 orderPage: the order's chosen picture, else the FIRST line's page — its front + back): the row's
 * pair — the pair of its first line that names a product (`firstLineIds` in line order: an ORDER's goods lines, a Draft or Sent order's
 * live lines naming a product), only while no picture of the order's own is chosen; null: none.
 */
export function rowPairOf(chosen: boolean, firstLineIds: readonly string[], pairs: ReadonlyMap<string, LinePair>): LinePair {
  if (chosen) return null
  const head = firstLineIds[0]
  return head ? (pairs.get(head) ?? null) : null
}
