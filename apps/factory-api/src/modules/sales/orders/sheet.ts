import { STANDING_PRINT } from '../../production/print-start/store'
import { waitsOfOrders } from '../orders-depth/approval'
import { whoseYesOf } from '../orders-depth/whose-yes'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced' // s2-request-files
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { SALES_MTM_REVIEW } from '@nexus/factory-domain/sales/mtm/permissions'
import { orderLifeOf, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import { daysLate, piecesKept, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { asksOfLines, decodeSheetCursor, encodeSheetCursor, SHEET_LIFE_KEEPS, SHEET_LIVES, sheetLineKindOf, sheetOrder, sizesWords, type OpenChange, type SheetLife, type SheetLifeKeeps } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { sheetLeatherOf, sheetMaterialWords, type LinePlace } from '@nexus/factory-domain/sales/orders-sheet/rules' // owr-s5-f1011 (rows 38, 40)
import { choicesOf } from '@nexus/factory-domain/sales/portal-ordering/choices'
import type { RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { hasSmallPreview } from '../../../platform/files/thumbs/small'
import { askedAboutBefore } from '../../../platform/approvals-out/picture-before'
import { unreadCounts } from '../../../platform/threads/reads'
import { holdsInForce } from '../../parties/holds/holds'
import { mainPictureThumbnails } from '../../product/images/main-picture'
import { orderIdsOfShipments, piecesByOrderOf, shipmentsOfOrdersWhere } from '../../shipping/shipments/orders-of'
import { draftStillOpen, piecesOfLine, sheetLinesOf, shipToInUseOf } from '../portal-ordering/people'
import { orderDepartmentsIn, type OrderDepartment } from '../portal-orders/departments' // owb-of-wf2 (W5): the portal's ONE department rule
import { requestDepartmentsIn } from '../portal-orders/request-departments' // owr-s2-26: the portal's rule for a Draft and Sent order's bar
import { readDraftFiles, readLines, readPeople, type LineRow, type PersonRow } from '../portal-ordering/store'
import { orderLineLeatherNames } from '../../pricing/agreed-or-list' // owr-b-83 (F16, S3): a confirmed line's leather, the ONE reader
import { requestLineLeathersOf } from '../portal-ordering/choice-leather' // owr-b-83 (F16, S4): a Draft / Sent line's leather, as Confirm reads it
import { styleLeatherNamesOf } from '../portal-ordering/choice-leather' // owr-s5-f1011 (row 38): the leathers a style offers, by name
import { materialsOf } from '../portal-ordering/materials' // owr-s5-f1011 (row 38): the leathers a "New: <kind>" line may pick
import { mayOn, officeContextOf, seenOrdersWhere, seenRequestsWhere } from './access'
import { typedFor, typedIn } from '../../brand-privacy/mask'
import { ownOrdersOf } from './on-the-order'
import { designerFollowed } from './designer-helps' // owr-s2-2: "With the designer" through the ONE rule
// owb-of2: the customer's own columns only through S1's ONE reader.
import { ownColumnsOf, type RecordOwnColumns } from '../own-columns/read'
import { floorSaysOf, lateWhere, orderLateOf } from './late'
import { ordersStillPacking } from '../../production/baskets/board-store'
import { orderProductionColumns, type ProductionColumns } from './production-columns'
import type { OrderSheetQuery, SheetLineView, SheetRowView } from './sheet-contract'
import { rowPairOf, sheetPairFiles, sheetPairs, type PairFiles, type PairLine } from './sheet-pairs' // owr-s2-40 (D3 a): the front + back pair
import { dayOrNull, LEFT } from './store'
import { handStepOf, shownStepWhere, STANDING, standingStepsOf } from './step-read' // N16: the step shown (the ONE read)
import { handStepsKept } from '@nexus/factory-domain/sales/orders/step-set' // N16
import { orderDesignRecords } from './design-records' // owr-s1-r5-2
import { snippetOf } from '@nexus/factory-domain/sales/orders/written-message' // s3-page (N32)
import type { newsCounts } from './page-contract' // s3-page (N15)
import { officeSeenReader, rowNewsFor } from './seen' // s3-page (N15)
import { filesChangedAfterPrintIn } from '../file-acts/after-print' // s3-after-print (N11)
import { officeWaitsReader, orderWaitsOf, waitCountsView, waitsOfKind } from './waits' // s3-page (N14); next round B2: waitsOfKind
import { keepsUnder, problemWhere, seesProduction, sheetFilter } from './sheet-filter' // N33
import { officeStartedIds } from '../portal-ordering/requests'
import { groupToday, type GroupToday } from '../../../core/today'

/**
 * owb-of1 step 1 (order workflow, plan.md § 5b "the orders sheet", § 5c "no loophole"; research R-office O1): GET /sales/orders/sheet —
 * the office's ONE list over the two records of one design order: the Draft and Sent orders (PortalOrderRequest) beside the
 * confirmed ones (SalesOrder), newest change first, cursor pages of at most 100. Each row says its life word (the base's
 * `orderLifeOf`), its subject (a request's own; an order's = the request it came from), its picture (the record in charge: the
 * request's while Draft or Sent, the order's after Confirm; else the first line's design picture), the "Waits · news" facts, and its
 * lines as the sheet's child rows (material, sizes in words, pieces, the customer's own columns, the customer's open asks).
 *
 * The walls:
 *   - who: orders.view over the record's company and customer, OR orders.view.own and the person is on it (on-the-order.ts) — the ids
 *     IN SQL before paging (access.ts seenOrdersWhere / seenRequestsWhere). A party-limited role sees only its parties' rows, the
 *     REQUEST rows too.
 *   - money: no price, cost or amount field at all, for anybody (the design: prices are Finance's page).
 *   - numbers: a REQUEST row carries its own number (RQ-…), never an office number (an ACCEPTED request is listed as its order).
 *   - body data: a line's size sheet (a MEASUREMENTS file) is named only to a reader of measurements over the customer.
 * The filter bar (`f`, N33): ./sheet-filter.ts.
 * The filters (`life`, factory-domain orders-sheet SHEET_LIFE_KEEPS): all (the drafts too; no withdrawn) · drafts · incoming (Sent) ·
 * confirmed · production · ready · shipped · delivered · withdrawn (only on ask). `q`: number, subject, customer reference, the
 * customer (name or code), a line's style code. The tiles count the reader's whole scope under `partyId` and `q` (not `life`).
 *
 * owb-of-wf2 (walk fix W1–W5, the design's Sales › Orders): `withdrawn=true` under `all` adds the withdrawn rows (the toolbar's
 * Withdrawn chip; the design has no Withdrawn tab). `counts`: what each filter keeps, under the rows' own walls, `partyId` and `q`
 * (every tab says its count, also 0 and All). Each row says its `departments` (the portal's ONE rule; owr-s2-26: a REQUEST row too) behind the order's
 * production wall (production-read.ts orderProduction: orders.view or workorders.view over the order — orders.view.own alone needs
 * "Allow production"), and every row its `lastChange` (the order page's naming rule, views.ts lastChangeOf).
 *
 * owr-s5-f1011 (plan-S2 F10 rows 38-39 + F11 row 40; plan-S5-s2f10f11.md PR S): each line also says `place` (an ORDER line: the department
 * of its basket furthest behind, behind the same production wall, the problem flag only with workorders.view over the order), `sizeFile`
 * (its size sheet's name and version, behind the same measurements wall as `sizeFileId`) and `leather` (the leather select of a line typed
 * as a draft's: orders.manage over a Draft or Sent order). A custom line says its leather by its bare name (the lead's Q1b).
 */

type Reader = FactoryClient

const DELIVERED_WHERE: Prisma.SalesOrderWhereInput = { shipments: { some: { status: 'DELIVERED' }, none: { status: 'SHIPPED' } } }
const AT_WAREHOUSE_WHERE: Prisma.SalesOrderWhereInput = { shipments: { some: { warehouseLeg: { is: { arrivedAt: { not: null }, forwardedAt: null } } } } }

function splitWhere(split: SheetLifeKeeps['split']): Prisma.SalesOrderWhereInput {
  if (split === 'NOT_DELIVERED') return { OR: [{ status: 'PARTLY_SHIPPED' }, { NOT: DELIVERED_WHERE }, AT_WAREHOUSE_WHERE] }
  if (split === 'DELIVERED') return { OR: [{ status: 'DELIVERED' }, { AND: [DELIVERED_WHERE, { NOT: AT_WAREHOUSE_WHERE }] }] }
  return {}
}

/**
 * N16 (owner round 2026-12-17, Session 3 PR 3): what a filter keeps of the ORDER rows, by the step SHOWN — an order with no standing hand
 * step by its facts and the filter's shipment split, one with it by its hand step (step-read.ts shownStepWhere, the ONE where).
 */
const keptWhere = (keeps: SheetLifeKeeps): Prisma.SalesOrderWhereInput => shownStepWhere(keeps.orders, { split: keeps.split, factsExtra: splitWhere(keeps.split) })

const words = (q: string) => ({ contains: q, mode: 'insensitive' as const })
const partyNamed = (q: string): Prisma.PartyWhereInput => ({ OR: [{ legalName: words(q) }, { tradeName: words(q) }, { code: words(q) }] })

function orderTerms(context: OfficeContext, own: Awaited<ReturnType<typeof ownOrdersOf>>, query: Pick<OrderSheetQuery, 'q' | 'partyId'>): Prisma.SalesOrderWhereInput {
  return {
    AND: [
      seenOrdersWhere(context, own),
      query.partyId ? { partyId: query.partyId } : {},
      query.q
        ? { OR: [{ number: words(query.q) }, { customerRef: words(query.q) }, { party: partyNamed(query.q) }, { lines: { some: { style: { code: words(query.q) } } } }, { portalOrderRequests: { some: { subject: words(query.q) } } }] }
        : {},
    ],
  }
}

function requestTerms(context: OfficeContext, own: Awaited<ReturnType<typeof ownOrdersOf>>, query: Pick<OrderSheetQuery, 'q' | 'partyId'>): Prisma.PortalOrderRequestWhereInput {
  return {
    AND: [
      seenRequestsWhere(context, own),
      query.partyId ? { partyId: query.partyId } : {},
      query.q ? { OR: [{ number: words(query.q) }, { subject: words(query.q) }, { customerRef: words(query.q) }, { party: partyNamed(query.q) }, { lines: { some: { style: { code: words(query.q) } } } }] } : {},
    ],
  }
}

const beforeCursor = (cursor: { readonly at: number; readonly id: string } | null) =>
  cursor ? { OR: [{ updatedAt: { lt: new Date(cursor.at) } }, { updatedAt: new Date(cursor.at), id: { lt: cursor.id } }] } : {}

const ORDER_ROW = {
  id: true,
  number: true,
  version: true,
  companyId: true,
  partyId: true,
  status: true,
  requestedDate: true,
  promiseDate: true,
  updatedAt: true,
  pictureFileId: true,
  floorRestricted: true,
  party: { select: { code: true, legalName: true, tradeName: true } }, // owr-s2-37b: + tradeName (the customer's short name)
  portalOrderRequests: { select: { id: true, subject: true, note: true /* N32: the row's first words */ }, orderBy: { createdAt: 'asc' as const }, take: 1 },
} as const satisfies Prisma.SalesOrderSelect

const REQUEST_ROW = {
  id: true,
  createdById: true,
  number: true,
  version: true,
  companyId: true,
  partyId: true,
  status: true,
  requestedDate: true,
  updatedAt: true,
  subject: true,
  note: true, // N32: the row's first words
  pictureFileId: true,
  shipToAddressId: true,
  floorRestricted: true, // owr-s2-fl4 (full list row 10): a Draft / Sent order restricted on the floor (the office's sheet only)
  party: { select: { code: true, legalName: true, tradeName: true } }, // owr-s2-37b: + tradeName (the customer's short name)
} as const satisfies Prisma.PortalOrderRequestSelect

type OrderRowRead = Prisma.SalesOrderGetPayload<{ select: typeof ORDER_ROW }>
type RequestRowRead = Prisma.PortalOrderRequestGetPayload<{ select: typeof REQUEST_ROW }>
type Picked = { readonly kind: 'ORDER'; readonly row: OrderRowRead } | { readonly kind: 'REQUEST'; readonly row: RequestRowRead }

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
const dayText = (value: Date | null): BusinessDate | null => (value === null ? null : value.toISOString().slice(0, 10))

/** GET /sales/orders/sheet (see the file's head). */
export async function orderSheet(caller: CommandCaller, query: OrderSheetQuery) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const cursor = query.cursor !== undefined ? decodeSheetCursor(query.cursor) : null
  if (query.cursor !== undefined && cursor === null) throw new ValidationError('This page belongs to another list: read the sheet from its start again.', [{ path: 'querystring/cursor', ...inWords('A cursor of this sheet.', 'Un punto di questo foglio.') }], 'Questa pagina è di un altro elenco: rileggi il foglio dall’inizio.')
  const read = await caller.withClient(async (client) => {
    const today = await groupToday(client, serverClock.now())
    const own = await ownOrdersOf(client, context)
    // N33: the filter bar — the rows, the tabs' counts and the tiles all stand under it; its states narrow the rows only (a tab picks its own).
    const { orders, requests, states } = await sheetFilter(client, caller, { orders: orderTerms(context, own, query), requests: requestTerms(context, own, query) }, query.f, today)
    const kept = keepsUnder(query.life, keepsOf(query), states)
    const keptRequests = unique(kept.flatMap((keeps) => keeps.requests))
    const keptOrders = kept.filter((keeps) => keeps.orders.length > 0)
    const take = query.limit + 1
    const orderRows = keptOrders.length > 0
      ? await client.salesOrder.findMany({ where: { AND: [orders, { OR: keptOrders.map(keptWhere) }, beforeCursor(cursor)] }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take, select: ORDER_ROW })
      : []
    const requestRows = keptRequests.length > 0
      ? await client.portalOrderRequest.findMany({ where: { AND: [requests, { status: { in: keptRequests } }, beforeCursor(cursor)] }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take, select: REQUEST_ROW })
      : []
    // ONE list, newest change first across both records; a next page while either record has more.
    const merged: Picked[] = [...orderRows.map((row) => ({ kind: 'ORDER' as const, row })), ...requestRows.map((row) => ({ kind: 'REQUEST' as const, row }))].sort((a, b) =>
      sheetOrder({ at: a.row.updatedAt.getTime(), id: a.row.id }, { at: b.row.updatedAt.getTime(), id: b.row.id }),
    )
    const page = merged.slice(0, query.limit)
    const last = page.at(-1)
    const nextCursor = merged.length > query.limit && last ? encodeSheetCursor({ at: last.row.updatedAt.getTime(), id: last.row.id }) : null
    const tiles = await tilesOf(client, actor, orders, requests, today)
    const counts = await countsOf(client, orders, requests)
    const { rows: built, pairFiles } = await rowsOf(client, context, actor, own, page, today)
    // owr-s2-40 (D3 a): the records with a picture of their own chosen draw it, never their first line's pair.
    const chosen = new Set(page.flatMap((entry) => (entry.row.pictureFileId ? [entry.row.id] : [])))
    // s3-page (owner round 2026-12-17, Session 3 PR 2): what the reader has not read (N15: ./seen) and what waits, for whom (N14: ./waits) —
    // one query per kind for the page.
    const fresh = await rowNewsFor(client, officeSeenReader(caller), built.map((row) => ({ kind: row.kind, id: row.id, partyId: row.party.id })))
    const waits = await orderWaitsOf(client, officeWaitsReader(context), { orderIds: built.filter((row) => row.kind === 'ORDER').map((row) => row.id), requestIds: built.filter((row) => row.kind === 'REQUEST').map((row) => row.id) })
    return { built, pairFiles, chosen, tiles, counts, nextCursor, fresh, waits }
  })
  // The new messages per row (each thread checked as the thread page checks it), read after the page.
  const unread = read.built.length > 0 ? (await unreadCounts(caller, read.built.map((row) => ({ type: row.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', id: row.id })))).counts : []
  const unreadOf = new Map(unread.map((count) => [`${count.recordType}:${count.recordId}`, count.newCount]))
  // owr-s2-40 (D3 a): the pairs' small addresses, presigned after the read (./sheet-pairs.ts; a store that does not answer: none).
  const pairs = await sheetPairs(caller, read.pairFiles)
  const rows: SheetRowView[] = read.built.map((row) => {
    const newMessages = unreadOf.get(`${row.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest'}:${row.id}`) ?? 0
    const fresh = read.fresh.get(row.id)
    return {
      ...row,
      // Next round 2026-12-18 (A3): "n I paid" = the waits' PAYMENT_NOTICE rows — ONE rule with the page's waits: only for a reader with the
      // price right (the waits' money gate, seesMoney), OPEN and RECORDED-while-its-step-is-open notices (noticeWaits), open orders only.
      // Next round 2026-12-18 (B2): "n to answer" = the waits' CHANGE_REQUEST rows — every OPEN ask of the customer on the order, of any kind
      // (a change, a cancel, a rush, a hold …), as the order page's "Things that wait" counts them; a Draft / Sent order has none.
      news: {
        ...row.news,
        unread: newMessages,
        newOrder: fresh?.newOrder ?? false,
        newFiles: fresh?.newFiles ?? 0,
        newMessages,
        openAsks: row.kind === 'ORDER' ? waitsOfKind(read.waits.get(row.id), 'CHANGE_REQUEST') : 0,
        paymentNotices: row.kind === 'ORDER' ? waitsOfKind(read.waits.get(row.id), 'PAYMENT_NOTICE') : 0,
      },
      unread: fresh?.unread ?? false,
      waitCounts: waitCountsView(read.waits.get(row.id)),
      pictures: rowPairOf(read.chosen.has(row.id), row.lines, pairs),
      lines: row.lines.map((line) => ({ ...line, pictures: pairs.get(line.id) ?? null })),
    }
  })
  return { rows, tiles: read.tiles, counts: read.counts, nextCursor: read.nextCursor }
}

/** What the asked filter keeps; under `all` with `withdrawn=true` the withdrawn rows too (owb-of-wf2 W1, the toolbar's chip). */
export function keepsOf(query: Pick<OrderSheetQuery, 'life' | 'withdrawn'>): SheetLifeKeeps {
  const keeps = SHEET_LIFE_KEEPS[query.life]
  if (query.life !== 'all' || query.withdrawn !== 'true') return keeps
  const gone = SHEET_LIFE_KEEPS.withdrawn
  return { requests: [...keeps.requests, ...gone.requests], orders: [...keeps.orders, ...gone.orders], split: keeps.split }
}

// ---- owb-of-wf2 (W2): each filter's count — the rows' own where, status and split, by ONE count of each record per filter ------

async function countsOf(client: Reader, orders: Prisma.SalesOrderWhereInput, requests: Prisma.PortalOrderRequestWhereInput): Promise<Record<SheetLife, number>> {
  const byRequest = new Map((await client.portalOrderRequest.groupBy({ by: ['status'], where: requests, _count: { _all: true } })).map((row) => [row.status as string, row._count._all]))
  // N16: an order with no standing hand step counts by its facts; one with it by its hand step (the rows' own rule, keptWhere).
  const byFactsWhere: Prisma.SalesOrderWhereInput = { AND: [orders, { stepSets: { none: STANDING } }] }
  const byOrder = new Map((await client.salesOrder.groupBy({ by: ['status'], where: byFactsWhere, _count: { _all: true } })).map((row) => [row.status as string, row._count._all]))
  const byHand = new Map((await client.salesOrderStepSet.groupBy({ by: ['step'], where: { ...STANDING, order: { is: orders } }, _count: { _all: true } })).map((row) => [row.step as string, row._count._all]))
  const sum = (counted: ReadonlyMap<string, number>, statuses: readonly string[]) => statuses.reduce((total, status) => total + (counted.get(status) ?? 0), 0)
  const out = {} as Record<SheetLife, number>
  for (const life of SHEET_LIVES) {
    const keeps = SHEET_LIFE_KEEPS[life]
    // A split filter (shipped, delivered) keeps by the shipments too: counted in SQL as the rows are read.
    const ordersKept = keeps.split === null ? sum(byOrder, keeps.orders) : keeps.orders.length > 0 ? await client.salesOrder.count({ where: { AND: [byFactsWhere, { status: { in: [...keeps.orders] } }, splitWhere(keeps.split)] } }) : 0
    out[life] = sum(byRequest, keeps.requests) + ordersKept + sum(byHand, handStepsKept(keeps))
  }
  return out
}

// ---- the tiles (the design's officeKpis): the reader's scope under partyId and q ------------------------------------------------

async function tilesOf(client: Reader, actor: Actor, orders: Prisma.SalesOrderWhereInput, requests: Prisma.PortalOrderRequestWhereInput, today: GroupToday) {
  const count = (where: Prisma.SalesOrderWhereInput) => client.salesOrder.count({ where: { AND: [orders, where] } })
  const sent = await client.portalOrderRequest.count({ where: { AND: [requests, { status: 'SENT' }] } })
  const waitingApproval = await count({ status: 'PENDING_APPROVAL' })
  // "Problems": the orders with an open production issue — only over the orders the reader's workorders.view reaches (N33: the filter's own where).
  const problems = await count(await problemWhere(client, actor))
  return {
    incoming: sent + waitingApproval,
    // N16: the step SHOWN (a hand step's); Late keeps following the facts.
    waitingForPrint: await count({ AND: [shownStepWhere(['CONFIRMED']), { prints: { none: STANDING_PRINT } }] }),
    inProduction: await count(shownStepWhere(['IN_PRODUCTION'])),
    problems,
    late: await count(lateWhere(today, await floorSaysOf(client))),
    readyToShip: await count(shownStepWhere(['READY'])),
  }
}

// ---- the rows ---------------------------------------------------------------------------------------------------------------

/** A row before the reader's own facts (s3-page: what is new to them, what waits), added to the whole page in one go. */
type BuiltRow = Omit<SheetRowView, 'news' | 'unread' | 'waitCounts'> & { news: Omit<SheetRowView['news'], keyof typeof newsCounts> }

async function rowsOf(client: Reader, context: OfficeContext, actor: Actor, own: Awaited<ReturnType<typeof ownOrdersOf>>, page: readonly Picked[], today: GroupToday): Promise<{ readonly rows: BuiltRow[]; readonly pairFiles: Map<string, PairFiles> }> {
  if (page.length === 0) return { rows: [], pairFiles: new Map() }
  const orderRows = page.flatMap((entry) => (entry.kind === 'ORDER' ? [entry.row] : []))
  const requestRows = page.flatMap((entry) => (entry.kind === 'REQUEST' ? [entry.row] : []))
  const orderFacts = await orderFactsOf(client, context, actor, own, orderRows, today)
  const requestFacts = await requestFactsOf(client, actor, requestRows, today)
  const startedByUs = await officeStartedIds(client, requestRows.map((row) => row.createdById))
  const floor = await floorSaysOf(client, orderRows.map((row) => row.id))
  const scopes = unique(page.map((entry) => `${entry.row.partyId}|${entry.row.companyId}`))
  const onHold = new Set<string>()
  for (const key of scopes) {
    const [partyId, companyId] = key.split('|') as [string, string]
    if ((await holdsInForce(client, partyId, companyId)).length > 0) onHold.add(key)
  }
  const designers = await withDesignerOf(client, page)
  const pictures = await picturesOf(client, actor, page, orderFacts.firstStyle, requestFacts.firstStyle)
  // owb-of-wf2 (W5): the department bar of the ORDER rows whose production the reader may read (the order page's wall).
  const producing = (row: { readonly companyId: string; readonly partyId: string }) => seesProduction(context, row) // N33: shared with the Department filter
  // owr-s5-f1011 (plan-S2 F11 row 40): and each of their lines' place, out of the same basket facts (no new read).
  const places = new Map<string, LinePlace>()
  const departments = await orderDepartmentsIn(client, orderRows.filter(producing).map((row) => ({ id: row.id, partyId: row.partyId, status: row.status })), serverClock.now(), places)
  // owr-s2-26 (look round 3, S2-4 / F; prototype ui.js deptBar `before`: every order draws its bar, grey before production): the bar of
  // the REQUEST rows (a Draft or Sent order) — the portal's ONE rule for its own Draft and Sent rows (requestDepartmentsIn: its lines'
  // route, every department TO_COME; null: no route), read per customer (each request's lines and products of ITS customer only: the
  // brand wall), behind the same production wall as an ORDER row.
  const requestDepartments = new Map<string, OrderDepartment[] | null>()
  const barredRequests = requestRows.filter(producing)
  for (const partyId of unique(barredRequests.map((row) => row.partyId))) {
    const bars = await requestDepartmentsIn(client, partyId, barredRequests.filter((row) => row.partyId === partyId).map((row) => row.id))
    for (const [id, bar] of bars) requestDepartments.set(id, bar)
  }
  const lastChanges = await lastChangesOf(client, page)
  const yesWaits = await waitsOfOrders(client, orderRows.filter((row) => row.status === 'PENDING_APPROVAL').map((row) => row.id))
  const yesIsOurs = new Set([...yesWaits].flatMap(([id, reasons]) => (reasons.length === 1 && reasons[0] === 'NO_REQUEST' ? [id] : [])))
  // Who must say yes is said to who confirms orders, so it is looked up for their orders alone.
  const managed = new Set(orderRows.filter((row) => mayOn(context, ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId })).map((row) => row.id))
  const whoseYes = await whoseYesOf(client, { tenantId: context.tenantId, id: context.actorId, decides: (companyId) => can(actor, APPROVALS_DECIDE, { companyId }) }, new Map([...yesWaits].filter(([id]) => managed.has(id))), serverClock.now())
  // s3-after-print (N11): the printed orders whose files the customer changed since, not seen yet — one rule with the order page's notice.
  const filesChanged = await filesChangedAfterPrintIn(client, orderRows.filter((row) => orderFacts.of.get(row.id)?.printed), actor)
  // owr-s2-40 (D3 a): the front + back pairs' files of the page's lines (./sheet-pairs.ts: its walls), read here; addressed after the read.
  const pairFiles = await sheetPairFiles(client, actor, [...orderFacts.pairLines, ...requestFacts.pairLines])
  const rows = page.map((entry): BuiltRow => {
    const scope = { companyId: entry.row.companyId, partyId: entry.row.partyId }
    const party = { id: entry.row.partyId, code: entry.row.party.code, name: entry.row.party.legalName, tradeName: entry.row.party.tradeName } // owr-s2-37b: + tradeName
    const customerOnHold = onHold.has(`${entry.row.partyId}|${entry.row.companyId}`)
    const picture = pictures.get(entry.row.id) ?? null
    const mayManage = mayOn(context, ORDERS_MANAGE, scope)
    if (entry.kind === 'ORDER') {
      const row = entry.row
      const facts = orderFacts.of.get(row.id)!
      const promised = dayOrNull(row.promiseDate)
      const late = orderLateOf({ id: row.id, status: row.status as SalesOrderStatus, promiseDate: promised }, today.of(row.companyId), floor)
      const design = orderFacts.design.get(row.id) ?? null
      // owr-s5-f1011 (row 40, the lead's Q4): the problem flag behind the work orders' wall (the same wall as `openIssues`): false without it.
      const seesProblems = mayOn(context, WORKORDERS_VIEW, scope)
      // Ready, and every piece is on a shipment already: how it goes was chosen, and the warehouse packs it.
      const shipChosen = (facts.factsLife ?? facts.life) === 'READY_TO_SHIP' && facts.production?.readyNow === 0
      return {
        kind: 'ORDER',
        id: row.id,
        version: row.version,
        number: row.number,
        subject: typedFor(actor, scope, row.portalOrderRequests[0]?.subject ?? null),
        snippet: snippetOf(typedFor(actor, scope, row.portalOrderRequests[0]?.note ?? null)), // N32
        party,
        life: facts.life,
        byHand: facts.factsLife ? { factsLife: facts.factsLife } : null, // N16
        beingPacked: facts.beingPacked,
        partly: facts.partly,
        refused: false,
        ours: false,
        factStatus: row.status as SalesOrderStatus, // N16: the facts, for the step window
        wantedFor: dayText(row.requestedDate),
        promised,
        daysLate: daysLate(row.status as SalesOrderStatus, promised, today.of(row.companyId)),
        late,
        where: { stage: facts.production?.stage ?? null, health: facts.production?.health ?? null, held: facts.production?.held ?? false },
        picture,
        news: {
          unread: 0,
          openAsks: 0, // next round 2026-12-18 (B2): set from the waits after the read (orderSheet), as paymentNotices
          openDetails: 0,
          sentAsText: false,
          remakeOf: orderFacts.remakeOf.get(row.id) ?? null,
          withDesigner: designers.has(row.id) && design !== 'APPROVED',
          design,
          problems: facts.production?.openIssues ?? 0,
          late: late !== null,
          label: facts.label,
          // N16: the next real act follows the facts' life, never a hand step's.
          // An order whose confirm was taken back waits for our yes: "Confirm" is its next act, unless somebody else has to say yes first.
          next: mayManage && yesIsOurs.has(row.id) ? 'CONFIRM' : (facts.factsLife ?? facts.life) === 'CONFIRMED' && !facts.printed ? 'PRINT' : orderFacts.printAgain.has(row.id) ? 'PRINT_AGAIN' : (facts.factsLife ?? facts.life) === 'READY_TO_SHIP' && !shipChosen ? 'SHIP' : null,
          shipChosen,
          paymentNotices: 0, // next round A3: the waits' own PAYMENT_NOTICE rows, set from the page's waits in orderSheet
          fileChangedAfterPrint: filesChanged.has(row.id), // s3-after-print (N11)
        },
        restricted: row.floorRestricted,
        customerOnHold,
        pieces: facts.pieces,
        // Its confirm was taken back, and nobody else is asked: every list of orders offers the Confirm, as its own page does.
        waitsFor: whoseYes.get(row.id) ?? null,
        measuresToReview: yesWaits.get(row.id)?.includes('MEASUREMENTS') === true && mayOn(context, SALES_MTM_REVIEW, scope),
        may: { confirm: mayManage && yesIsOurs.has(row.id), deleteDraft: false, editLines: row.status === 'CONFIRMED' && mayManage ? 'AMEND' : null },
        lines: typedIn(actor, scope, orderFacts.lines.get(row.id) ?? []).map((line) => ({ ...line, place: placeShown(places.get(line.id), seesProblems) })), // owr-s5-f1011 (row 40)
        departments: departments.get(row.id) ?? null,
        lastChange: lastChanges.get(row.id) ?? null,
      }
    }
    const row = entry.row
    const facts = requestFacts.of.get(row.id)!
    const life = orderLifeOf({ request: { status: row.status as RequestStatus } }).life
    const open = row.status === 'DRAFT' || row.status === 'SENT'
    return {
      kind: 'REQUEST',
      id: row.id,
      version: row.version,
      number: row.number,
      subject: typedFor(actor, scope, row.subject),
      snippet: snippetOf(typedFor(actor, scope, row.note)), // N32
      party,
      life,
      byHand: null, // N16: a Draft or Sent order has no step by hand
      factStatus: null,
      beingPacked: false, // nothing of it is made yet
      partly: null,
      refused: row.status === 'REFUSED',
      ours: row.createdById !== null && startedByUs.has(row.createdById),
      wantedFor: dayText(row.requestedDate),
      promised: null,
      daysLate: null,
      late: null,
      where: null,
      picture,
      news: {
        unread: 0,
        openAsks: 0,
        openDetails: facts.openDetails,
        sentAsText: facts.sentAsText,
        remakeOf: null,
        withDesigner: designers.has(row.id),
        design: null,
        problems: 0,
        late: false,
        label: null,
        next: row.status === 'SENT' && mayManage ? 'CONFIRM' : null,
        shipChosen: false,
        paymentNotices: 0,
        fileChangedAfterPrint: false, // a Draft or Sent order is on no print
      },
      restricted: row.floorRestricted, // owr-s2-fl4 (full list row 10): was always false — a request had no restriction
      customerOnHold,
      pieces: facts.pieces,
      // owb-of-wf5 (the Owner 2026-11-30 "Follow the design": prototype core.js:496 canEditOrder, sheet.js `can`): a SENT request's cells
      // are typed as a draft's by the office with orders.manage (the right the confirmed row's AMEND reads too).
      waitsFor: null,
      measuresToReview: false,
      may: { confirm: open && mayManage, deleteDraft: row.status === 'DRAFT' && row.number === null && mayManage, editLines: open && mayManage ? 'DRAFT' : null },
      lines: typedIn(actor, scope, facts.lines),
      departments: requestDepartments.get(row.id) ?? null, // owr-s2-26: the request's bar (above)
      lastChange: lastChanges.get(row.id) ?? null,
    }
  })
  return { rows, pairFiles }
}

/** owr-s5-f1011 (row 40): a line's place as the reader may read it — the problem flag only behind the work orders' wall; none: null. */
const placeShown = (place: LinePlace | undefined, seesProblems: boolean): SheetLineView['place'] => (place ? { departmentNo: place.departmentNo, problem: seesProblems && place.problem } : null)

// ---- the own columns (R62) of a page's lines — read ONLY through S1's ONE reader (own-columns/read.ts ownColumnsOf: a column switched
// off keeps its use row from USE_OFF_FROM on and is not "on" the record; a draft line taken out counts nowhere). owb-of2. ----------------

/** A line's own values in the record's column order (the Shape's `own`: a NUMBER as decimal text, a DATE as 'YYYY-MM-DD', unset null). */
function ownOf(record: RecordOwnColumns | undefined, lineId: string): SheetLineView['own'] {
  if (!record) return []
  const values = record.values[lineId] ?? {}
  return record.used.map((column) => ({ columnId: column.id, name: column.name, kind: column.kind, value: values[column.id]?.value ?? null }))
}

// ---- ORDER rows -------------------------------------------------------------------------------------------------------------

interface OrderFacts {
  readonly life: OrderLife
  /** N16: the facts' own life while a hand step stands (the row's chip says "set by hand"); null: the life is the facts'. */
  readonly factsLife: OrderLife | null
  readonly beingPacked: boolean
  /** Some of its pieces left, the others are still here. */
  readonly partly: { readonly shipped: number; readonly of: number } | null
  readonly printed: boolean
  readonly pieces: number
  readonly label: 'RECEIVED' | 'WAITS' | null
  readonly production: ProductionColumns | null
}

async function orderFactsOf(client: Reader, context: OfficeContext, actor: Actor, own: Awaited<ReturnType<typeof ownOrdersOf>>, rows: readonly OrderRowRead[], today: GroupToday) {
  const of = new Map<string, OrderFacts>()
  const lines = new Map<string, SheetLineView[]>()
  const firstStyle = new Map<string, string>()
  const design = new Map<string, 'WAITS' | 'APPROVED' | 'BEFORE' | 'BACK' | 'CHANGE'>()
  const remakeOf = new Map<string, { id: string; number: string }>()
  const printAgain = new Set<string>()
  const pairLines: PairLine[] = [] // owr-s2-40 (D3 a): the lines that may draw a front + back pair, with their order's customer
  if (rows.length === 0) return { of, lines, firstStyle, design, remakeOf, printAgain, pairLines }
  const ids = rows.map((row) => row.id)
  const lineRows = await client.salesOrderLine.findMany({
    where: { takenOut: false, orderId: { in: ids }, kind: { not: 'FEE' } },
    select: { id: true, orderId: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, quantity: true, closedShortQuantity: true, style: { select: { code: true, name: true, productType: true } }, colourway: { select: { name: true } }, sizes: { select: { size: true, quantity: true }, orderBy: { size: 'asc' } } },
    orderBy: [{ orderId: 'asc' }, { seq: 'asc' }],
  })
  for (const line of lineRows) if (!firstStyle.has(line.orderId)) firstStyle.set(line.orderId, line.styleId)
  const partyOf = new Map(rows.map((row) => [row.id, row.partyId]))
  for (const line of lineRows) if (sheetLineKindOf(line.kind)) pairLines.push({ id: line.id, partyId: partyOf.get(line.orderId)!, styleId: line.styleId, colourwayId: line.colourwayId })
  // "Printed" = an OrderPrint FIRST row exists (S3 writes it at "Print and start the work").
  const printed = new Set((await client.orderPrint.findMany({ where: { salesOrderId: { in: ids }, ...STANDING_PRINT }, select: { salesOrderId: true } })).map((row) => row.salesOrderId))
  // The shipments that left (the life word: delivered once every one that left was delivered) and the shipped pieces.
  // One shipment may carry two orders: it counts for each order it carries, never only for the one it was made for.
  const shipments = await client.shipment.findMany({ where: { AND: [shipmentsOfOrdersWhere(ids), { status: { in: [...LEFT] } }] }, select: { id: true, salesOrderId: true, status: true } })
  const shippedPieces = await piecesByOrderOf(client, shipments.map((row) => row.id), ids)
  // Our warehouse way: a leg that arrived and was not sent on (life AT_OUR_WAREHOUSE; the label received or awaited).
  const legs = await client.shipmentWarehouseLeg.findMany({ where: { shipment: shipmentsOfOrdersWhere(ids), arrivedAt: { not: null }, forwardedAt: null }, select: { customerLabelFileId: true, shipment: { select: { id: true, salesOrderId: true } } } })
  const carries = await orderIdsOfShipments(client, [...shipments, ...legs.map((leg) => leg.shipment)])
  const production = await orderProductionColumns(client, actor, context.actorId, rows.map((row) => ({ id: row.id, companyId: row.companyId, partyId: row.partyId, status: row.status as SalesOrderStatus })), today)
  // A READY order whose baskets are not all packed yet: its word says so.
  const packing = await ordersStillPacking(client, rows.flatMap((row) => (row.status === 'READY' ? [row.id] : [])))
  // N16: the standing hand steps of the page (the office reads every one).
  const standing = await standingStepsOf(client, ids)
  // The customer's open asks (CHANGE and CANCEL: the sheet's amber values), oldest first, with the names of what they ask.
  const changes = await client.orderChangeRequest.findMany({
    where: { orderId: { in: ids }, status: 'OPEN', kind: { in: ['CHANGE', 'CANCEL'] } },
    select: { id: true, orderId: true, kind: true, lines: { select: { orderLineId: true, size: true, quantityBefore: true, quantity: true, styleId: true, colourwayId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const askedStyles = unique(changes.flatMap((change) => change.lines.flatMap((line) => (line.styleId ? [line.styleId] : []))))
  const askedColours = unique(changes.flatMap((change) => change.lines.flatMap((line) => (line.colourwayId ? [line.colourwayId] : []))))
  const styleCode = new Map(askedStyles.length > 0 ? (await client.style.findMany({ where: { id: { in: askedStyles } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]) : [])
  const colourName = new Map(askedColours.length > 0 ? (await client.colourway.findMany({ where: { id: { in: askedColours } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]) : [])
  const ownColumns = await ownColumnsOf(client, { orderIds: ids })
  // owr-b-83 (F16, S3; prototype sheet.js:98 C row `it.leather`): each line's LEATHER by name — the ONE reader the price and the order page
  // read (pricing/agreed-or-list orderLineLeatherNames); none: null (the sheet's words say "Not decided yet"). Was the colourway's name.
  const leathers = await orderLineLeatherNames(client, lineRows.filter((line) => sheetLineKindOf(line.kind)).map((line) => line.id))
  for (const row of rows) {
    const mine = lineRows.filter((line) => line.orderId === row.id)
    const left = shipments.filter((shipment) => carries.get(shipment.id)?.includes(row.id))
    const atWarehouse = legs.filter((leg) => carries.get(leg.shipment.id)?.includes(row.id))
    const ordered = mine.reduce((sum, line) => sum + line.quantity, 0)
    // Next round 2026-12-18 (B11): PIECES = ordered less closed short (a customer's cancel closes a line short; its quantity stays) — the
    // ONE rule of both order pages (factory-domain piecesKept). The life note ("shipped of total") keeps the pieces ordered, as before.
    const pieces = mine.reduce((sum, line) => sum + piecesKept(line.quantity, line.closedShortQuantity), 0)
    const lifeFacts = {
      status: row.status as SalesOrderStatus,
      printed: printed.has(row.id),
      pieces: { shipped: shippedPieces.get(row.id) ?? 0, total: ordered },
      shipments: { left: left.length, delivered: left.filter((shipment) => shipment.status === 'DELIVERED').length },
      atOurWarehouse: atWarehouse.length > 0,
    }
    // N16: the life SHOWN — a standing hand step's own word — and the facts' life beside it.
    const hand = handStepOf(row.status as SalesOrderStatus, standing.get(row.id))
    const factsSaid = orderLifeOf({ order: lifeFacts })
    const factsLifeOf = factsSaid.life
    const life = hand ? orderLifeOf({ order: { ...lifeFacts, handStep: hand } }).life : factsLifeOf
    const ownChanges: OpenChange[] = changes
      .filter((change) => change.orderId === row.id)
      .map((change) => ({
        id: change.id,
        kind: change.kind as 'CHANGE' | 'CANCEL',
        lines: change.lines.map((line) => ({ ...line, styleCode: line.styleId ? (styleCode.get(line.styleId) ?? null) : null, colourName: line.colourwayId ? (colourName.get(line.colourwayId) ?? null) : null })),
      }))
    const asks = asksOfLines(
      mine.map((line) => ({ id: line.id, styleId: line.styleId, styleCode: line.style.code, colourwayId: line.colourwayId, colourName: line.colourway.name, pieces: line.quantity })),
      ownChanges,
    )
    of.set(row.id, {
      life,
      factsLife: hand ? factsLifeOf : null,
      beingPacked: packing.has(row.id),
      partly: !hand && factsSaid.note?.kind === 'PARTLY_SHIPPED' ? { shipped: factsSaid.note.shipped, of: pieces } : null,
      printed: printed.has(row.id),
      pieces,
      label: atWarehouse.length === 0 ? null : atWarehouse.every((leg) => leg.customerLabelFileId !== null) ? 'RECEIVED' : 'WAITS',
      production: production.get(row.id) ?? null,
    })
    const columns = ownColumns.get(row.id)
    lines.set(
      row.id,
      mine.flatMap((line) => {
        const kind = sheetLineKindOf(line.kind)
        if (!kind) return []
        return [{
          id: line.id,
          seq: line.seq,
          kind,
          product: { styleId: line.styleId, code: line.style.code, name: line.style.name, productType: line.style.productType }, // owr-a-f15b (W10): + its kind
          text: line.description,
          material: leathers.get(line.id)?.name ?? null, // owr-b-83 (F16, S3)
          sizes: sizesWords(line.sizes),
          sizeFileId: null,
          sizeFile: null, // owr-s5-f1011 (row 39): no command attaches a size file to an order line
          leather: null, // owr-s5-f1011 (row 38): a confirmed order's leather is not typed in the sheet (the lead's Q1)
          place: null, // owr-s5-f1011 (row 40): set by rowsOf behind the production wall
          pieces: line.quantity,
          own: ownOf(columns, line.id),
          asks: asks.get(line.id) ?? [],
        }]
      }),
    )
  }
  // The design's state: the newest PROOF or ARTWORK approval asked on the order or one of its lines (withdrawn ones aside) — owr-s1-r5-2:
  // or on the Draft / Sent order it was confirmed from (./design-records.ts, read through).
  const designRecords = await orderDesignRecords(client, ids, { lines: lineRows })
  const approvals = await client.approvalRequest.findMany({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: designRecords.where },
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, reversedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const asked = new Map<string, (typeof approvals)[number]>()
  for (const approval of approvals) {
    const orderId = designRecords.orderOf(approval)
    if (!orderId || design.has(orderId)) continue
    const state = approval.reversedAt !== null ? 'BACK' : approval.status === 'OPEN' ? 'WAITS' : approval.status === 'APPROVED' || approval.status === 'APPROVED_WITH_CHANGES' ? 'APPROVED' : approval.status === 'REFUSED' ? 'CHANGE' : null
    if (state) design.set(orderId, state)
    if (state === 'APPROVED' || state === 'WAITS') asked.set(orderId, approval)
  }
  // Asked about the picture before, with a yes or without one: it is no yes for what the order shows now, as on its own page.
  const before = await askedAboutBefore(client, [...asked.values()])
  for (const [orderId, approval] of asked) if (before.has(approval.id)) design.set(orderId, 'BEFORE')
  // Remake of: the order is the replacement an RMA made for another order of the customer — named only when the reader sees it.
  const remakes = await client.returnAuthorisation.findMany({ where: { replacementOrderId: { in: ids }, salesOrderId: { not: null } }, select: { replacementOrderId: true, salesOrderId: true } })
  const originals = unique(remakes.flatMap((row) => (row.salesOrderId ? [row.salesOrderId] : [])))
  const originalRows = originals.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: originals } }, select: { id: true, number: true, companyId: true, partyId: true } }) : []
  for (const remake of remakes) {
    const original = originalRows.find((row) => row.id === remake.salesOrderId)
    if (!original || !remake.replacementOrderId) continue
    const seen = mayOn(context, ORDERS_VIEW, original) || (own?.salesOrderIds.includes(original.id) ?? false)
    if (seen) remakeOf.set(remake.replacementOrderId, { id: original.id, number: original.number })
  }
  // Print again: the floor lost a page — an open PAPER help call on a work order that makes the order.
  const paper = await client.helpCall.findMany({
    where: { status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] }, type: { code: 'PAPER' }, workOrder: { sizes: { some: { salesOrderLine: { orderId: { in: ids } } } } } },
    select: { workOrder: { select: { sizes: { select: { salesOrderLine: { select: { orderId: true } } } } } } },
  })
  for (const call of paper) for (const size of call.workOrder?.sizes ?? []) if (size.salesOrderLine && ids.includes(size.salesOrderLine.orderId)) printAgain.add(size.salesOrderLine.orderId)
  return { of, lines, firstStyle, design, remakeOf, printAgain, pairLines }
}

// ---- REQUEST rows -----------------------------------------------------------------------------------------------------------

interface RequestFacts {
  readonly pieces: number
  readonly openDetails: number
  readonly sentAsText: boolean
}

async function requestFactsOf(client: Reader, actor: Actor, rows: readonly RequestRowRead[], today: GroupToday) {
  const of = new Map<string, RequestFacts & { readonly lines: SheetLineView[] }>()
  const firstStyle = new Map<string, string>()
  const pairLines: PairLine[] = [] // owr-s2-40 (D3 a): the lines that may draw a front + back pair, with their request's customer
  if (rows.length === 0) return { of, firstStyle, pairLines }
  const ids = rows.map((row) => row.id)
  // The live lines of the drafts (S1's readLines leaves a line taken out — removedAt — out), their people and files.
  const lineRows: LineRow[] = await readLines(client, ids)
  const people: PersonRow[] = await readPeople(client, ids)
  const files = await readDraftFiles(client, ids, lineRows.map((line) => line.id))
  const sheetLines = sheetLinesOf(files)
  const parties = unique(rows.map((row) => row.partyId))
  const addresses = await client.partyAddress.findMany({ where: { partyId: { in: parties } }, select: { id: true, partyId: true, status: true, isDefaultShipTo: true } })
  const styleIds = unique(lineRows.flatMap((line) => (line.styleId ? [line.styleId] : [])))
  const colourIds = unique(lineRows.flatMap((line) => (line.colourwayId ? [line.colourwayId] : [])))
  const styles = new Map(styleIds.length > 0 ? (await client.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true, productType: true } })).map((row) => [row.id, row]) : [])
  const colours = new Map(colourIds.length > 0 ? (await client.colourway.findMany({ where: { id: { in: colourIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]) : [])
  const ownColumns = await ownColumnsOf(client, { requestIds: ids })
  // owr-b-83 (F16, S4; prototype sheet.js:98 C row `it.leather`): a CATALOGUE line's LEATHER by name, read as Confirm reads it (the written
  // leather, else its material choice for its own style: portal-ordering/choice-leather requestLineLeathersOf); none: null. A described or
  // made-to-measure line keeps the words the office types in its cell (its colour words and picked choices: office-sheet typing writes them).
  const leathers = await requestLineLeathersOf(client, lineRows.filter((line) => sheetLineKindOf(line.kind) === 'CATALOGUE'))
  // owr-s5-f1011 (plan-S2 F10 row 38, the lead's Q1; prototype sheet.js:98 + :117): the leather select of each line the office types as a
  // draft's (a Draft or Sent order with orders.manage over it: the row's editLines DRAFT) — its Material choice's leathers, else its
  // product's (the leathers Confirm resolves a pick against), else for a "New: <kind>" line (no product, a garment type) the leathers the
  // order may name (the office draft read's `materials`). Names only; read for those lines only.
  const typed = new Set(rows.filter((row) => (row.status === 'DRAFT' || row.status === 'SENT') && can(actor, ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId })).map((row) => row.id))
  const typedLines = lineRows.filter((line) => typed.has(line.requestId) && sheetLineKindOf(line.kind) !== null)
  const styleLeathers = await styleLeatherNamesOf(client, unique(typedLines.flatMap((line) => (line.styleId ? [line.styleId] : []))))
  const isNewKind = (line: LineRow): boolean => line.styleId === null && line.garmentType !== null
  const orderLeathers = new Map<string, string[]>()
  for (const partyId of unique(rows.filter((row) => typedLines.some((line) => line.requestId === row.id && isNewKind(line))).map((row) => row.partyId))) {
    orderLeathers.set(partyId, (await materialsOf(client, partyId, 'en')).map((material) => material.name))
  }
  for (const row of rows) {
    const mine = lineRows.filter((line) => line.requestId === row.id).sort((a, b) => a.seq - b.seq)
    const roster = people.filter((person) => person.requestId === row.id)
    const head = mine.find((line) => line.styleId !== null)
    if (head?.styleId) firstStyle.set(row.id, head.styleId)
    const open = draftStillOpen(mine, roster, row, shipToInUseOf(row, addresses.filter((address) => address.partyId === row.partyId)), today.of(row.companyId), undefined, sheetLines)
    // A size sheet is body data: named only to a reader of measurements over the customer. s2-request-files: a priced one only with prices.
    const sees = seesPrices(actor)
    const seesSheets = can(actor, SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })
    const columns = ownColumns.get(row.id)
    const lines: SheetLineView[] = mine.flatMap((line) => {
      const kind = sheetLineKindOf(line.kind)
      if (!kind) return []
      const style = line.styleId ? styles.get(line.styleId) : undefined
      const riders = roster.filter((person) => person.lineId === line.id && person.measurementFileId !== null)
      const sheets = seesSheets
        ? files.filter((file) => file.category === 'MEASUREMENTS' && mayOpenPriced(file, sees) && ((file.recordType === 'PortalOrderRequestLine' && file.recordId === line.id) || riders.some((person) => person.measurementFileId === file.id)))
        : []
      const sheet = sheets.find((file) => file.recordType === 'PortalOrderRequestLine' && file.recordId === line.id)
      const whose = (fileId: string): string | null => riders.flatMap((person) => (person.measurementFileId === fileId && person.name.trim() !== '' ? [person.name.trim()] : [])).join(', ') || null
      return [{
        id: line.id,
        seq: line.seq,
        kind,
        product: style ? { styleId: style.id, code: style.code, name: style.name, productType: style.productType } : null, // owr-a-f15b (W10): + its kind
        text: line.description ?? line.garmentType,
        // owr-b-83 (F16, S4); owr-s5-f1011 (row 38, the lead's Q1b): a custom line's leather by its bare name (sheetMaterialWords)
        material: kind === 'CATALOGUE' ? (leathers.get(line.id)?.name ?? null) : sheetMaterialWords(line.colourwayId ? (colours.get(line.colourwayId) ?? null) : line.colourText, choicesOf(line.choices)),
        sizes: sizesWords(line.sizes),
        sizeFileId: sheet?.id ?? null,
        sizeFile: sheet ? { id: sheet.id, name: sheet.originalName, version: sheet.version } : null, // owr-s5-f1011 (row 39, Q3): the same file, the same wall
        ...(sheets.length > 0 ? { sizeFiles: sheets.map((file) => ({ id: file.id, name: file.originalName, version: file.version, of: whose(file.id) })) } : {}),
        leather: typed.has(row.id)
          ? sheetLeatherOf({ choices: choicesOf(line.choices), offered: line.styleId ? (styleLeathers.get(line.styleId) ?? []) : isNewKind(line) ? (orderLeathers.get(row.partyId) ?? []) : [], written: kind === 'CATALOGUE' ? (leathers.get(line.id)?.name ?? null) : null })
          : null, // owr-s5-f1011 (row 38)
        place: null, // owr-s5-f1011 (row 40): a Draft or Sent order has no basket
        pieces: piecesOfLine(line, roster),
        own: ownOf(columns, line.id),
        asks: [],
      }]
    })
    of.set(row.id, { pieces: lines.reduce((sum, line) => sum + line.pieces, 0), openDetails: open.openCount, sentAsText: mine.some((line) => line.styleId === null), lines })
    for (const line of mine) if (sheetLineKindOf(line.kind) && line.styleId) pairLines.push({ id: line.id, partyId: row.partyId, styleId: line.styleId, colourwayId: line.colourwayId })
  }
  return { of, firstStyle, pairLines }
}

// ---- owb-of-wf2 (W3): the List's "Last change" — each record's newest audit row that may be named (views.ts lastChangeOf's rule) --

type LastChange = NonNullable<SheetRowView['lastChange']>

async function lastChangesOf(client: Reader, page: readonly Picked[]): Promise<Map<string, LastChange>> {
  const out = new Map<string, LastChange>()
  if (page.length === 0) return out
  // Only who may be named: the office, the floor, a job, or a partner of the record's own customer.
  const records = page.map((entry) => ({
    recordType: entry.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest',
    recordId: entry.row.id,
    OR: [{ audience: { in: ['OFFICE' as const, 'FLOOR' as const, 'SYSTEM' as const] } }, { audience: { in: ['PARTNER' as const, 'LINK' as const] }, partyId: entry.row.partyId }],
  }))
  const newest = await client.auditLog.groupBy({ by: ['recordType', 'recordId'], where: { OR: records }, _max: { at: true } })
  const at = newest.flatMap((row) => (row._max.at ? [{ recordType: row.recordType, recordId: row.recordId, at: row._max.at }] : []))
  if (at.length === 0) return out
  const rows = await client.auditLog.findMany({ where: { AND: [{ OR: records }, { OR: at }] }, select: { recordId: true, audience: true, actorId: true, at: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  const first = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (!first.has(row.recordId)) first.set(row.recordId, row)
  const officeIds = unique([...first.values()].flatMap((row) => (row.audience === 'OFFICE' ? [row.actorId] : [])))
  const people = new Map((officeIds.length > 0 ? await client.user.findMany({ where: { id: { in: officeIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName]))
  for (const entry of page) {
    const row = first.get(entry.row.id)
    if (!row) continue
    const by: LastChange['by'] =
      row.audience === 'OFFICE' ? { kind: 'OFFICE', name: people.get(row.actorId) ?? null }
      : row.audience === 'PARTNER' || row.audience === 'LINK' ? { kind: 'CUSTOMER', name: entry.row.party.legalName }
      : row.audience === 'FLOOR' ? { kind: 'FLOOR', name: null }
      : { kind: 'SYSTEM', name: null }
    out.set(entry.row.id, { at: toUtcIso(row.at), by })
  }
  return out
}

// ---- With the designer: the customer's Factory designer (or backup) follows the order or the request it came from -------------

async function withDesignerOf(client: Reader, page: readonly Picked[]): Promise<Set<string>> {
  // owr-s2-2: the ONE rule (./designer-helps.ts designerFollowed — the portal's "Designer helps" and the order's design HELP read it
  // too): the customer's Factory designer (or backup) follows the order, the request it came from, or the Draft/Sent order itself. The
  // office's own "not once the design is approved" stays where the row is built.
  return designerFollowed(
    client,
    page.map((entry) =>
      entry.kind === 'ORDER'
        ? { id: entry.row.id, partyId: entry.row.partyId, orderId: entry.row.id, requestIds: entry.row.portalOrderRequests.map((request) => request.id) }
        : { id: entry.row.id, partyId: entry.row.partyId, orderId: null, requestIds: [entry.row.id] },
    ),
  )
}

// ---- The picture: the record's own (one the reader may open), else the first line's design picture ------------------------------

async function picturesOf(client: Reader, actor: Actor, page: readonly Picked[], orderStyle: ReadonlyMap<string, string>, requestStyle: ReadonlyMap<string, string>): Promise<Map<string, SheetRowView['picture']>> {
  const out = new Map<string, SheetRowView['picture']>()
  if (!holds(actor, FILES_READ)) return out
  const chosenIds = unique(page.flatMap((entry) => (entry.row.pictureFileId ? [entry.row.pictureFileId] : [])))
  const chosen = chosenIds.length > 0
    ? await client.storedFile.findMany({ where: { AND: [scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { id: { in: chosenIds }, status: 'AVAILABLE' }] }, select: { id: true, contentType: true, thumbnailKey: true } })
    : []
  const chosenOf = new Map(chosen.map((file) => [file.id, file]))
  const styleOf = (entry: Picked) => (entry.kind === 'ORDER' ? orderStyle.get(entry.row.id) : requestStyle.get(entry.row.id))
  const thumbnails = await mainPictureThumbnails(client, actor, unique(page.flatMap((entry) => (styleOf(entry) ? [styleOf(entry)!] : []))))
  const thumbIds = unique([...thumbnails.values()].map((thumbnail) => thumbnail.fileId))
  const thumbFiles = new Map(thumbIds.length > 0 ? (await client.storedFile.findMany({ where: { id: { in: thumbIds } }, select: { id: true, contentType: true, thumbnailKey: true } })).map((file) => [file.id, file]) : [])
  for (const entry of page) {
    const own = entry.row.pictureFileId ? chosenOf.get(entry.row.pictureFileId) : undefined
    const style = styleOf(entry)
    const thumbnail = style ? thumbnails.get(style) : undefined
    const file = own ?? (thumbnail ? thumbFiles.get(thumbnail.fileId) : undefined)
    if (file) out.set(entry.row.id, { fileId: file.id, contentType: file.contentType, small: hasSmallPreview(file) })
  }
  return out
}

