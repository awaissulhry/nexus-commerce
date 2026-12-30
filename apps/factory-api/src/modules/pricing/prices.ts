import { LEATHER_NAME, type ReaderLocale, leatherNameIn, namedFor, everyNameOf } from '../../platform/portal/product-name'
import { countedPrices, type CountedOrder } from '../sales/order-price/counted'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { said, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { minorPlaces } from '@nexus/factory-domain/core/money'
import { can, holds, NO_ROWS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { shares } from '@nexus/factory-domain/production-brand/levels' // owr-s4-20d: the share level gates the departments (as S2's portal list)
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions' // owr-s4-23: + ORDERS_MANAGE (the office discard's right)
import { AGREED_WORDS, priceText, stepFigures } from '@nexus/factory-domain/pricing/agreed'
import type { OfficePricesQuery, PortalPricesQuery, PriceLineView, PriceOrderView, PricesView } from '@nexus/factory-domain/pricing/contracts'
import { PRICED_ORDERS_READ, PRICED_REQUEST_STATUSES, orderStatusesOf, requestStatusesOf } from '@nexus/factory-domain/pricing/lives' // N33
import { compareLine, inTab, matchesSearch, orderTotals, priceKpis, tabCounts, type CompareLine, type PricesTab } from '@nexus/factory-domain/pricing/prices'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { PORTAL_ORDER_DRAFTS_EDIT } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { agreedFactOf, piecesByKey, priceKeyOf, type UnitPrice } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { typedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import { GOODS_LINE_KINDS, isGoodsLine, priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import { PRICED_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { PORTAL_PRICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal' // N33 F1
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { quotePartyOf } from '../sales/quotes/store'
import { vatOnTopOf } from './on-basis'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../platform/list-filters/where' // N33
import type { FilterChoice } from '../../platform/list-filters/source'
import { orderLabelOf } from '../sales/portal-documents/bar' // N33 F1: an order as its customer names it (the library's ONE rule)
import { appClock } from '../../platform/portal/tasks/clock'
import { contextOf } from '../parties/store'
import { NOT_A_PRICE_HOLDER } from '../sales/brand-prices/store'
import { PORTAL_PRICE_WORDS } from '../sales/brand-prices/portal'
import { mayOn } from '../sales/orders/access' // owr-s4-20d: the office orders sheet's production wall (orders.view OR workorders.view)
import { portalReader, type PortalReader } from '../sales/portal-orders/access'
import { orderDepartmentsIn, orderDepartmentsOf, type OrderDepartment } from '../sales/portal-orders/departments' // owr-s4-20d: S2's ONE rule
import { asCustomerSees, basketFacts, basketFar } from '../production/baskets/board-store' // owr-s4-f6: each line's slowest basket (S5's facts)
import { lineMockupsOf } from '../sales/portal-orders/line-mockups' // owr-s4-f2b
import { linePicturesFor } from '../sales/portal-orders/line-pictures'
import { orderSubjects, shareLevelOf } from '../sales/portal-orders/store' // owr-s4-20d: the customer's share level (S2's ONE read of it); owr-s4-f11: S2's ONE subject rule
import { systemCallerOf } from '../../platform/files/files'
import { factsOfLine, readCatalogue } from '../sales/portal-ordering/catalogue'
import { catalogueLines, readLines, type LineRow } from '../sales/portal-ordering/store'
import { requestYourNumber } from '../sales/portal-ordering/your-number' // owr-s4-16: S2's ONE rule of a request's "Your order n" (owr-s2-22)
import { officeStartedIds } from '../sales/portal-ordering/requests' // owr-s4-23: S2's ONE office-started rule, its batch twin (S2's yes 2026-12-01)
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { agreedOrListPrices, agreedSourcesOf, orderLineLeathers } from './agreed-or-list'
import { sheetPartiesOf } from './sheet'
import { portalDay } from '../../platform/portal/clock'
import { groupToday, onItsDay, type GroupToday } from '../../core/today'

/**
 * owr-s4-2 step 2.3 — THE TWO PRICES READS and THE ONE "NOT EQUAL" COUNT (§ Shape `PriceOrder` / `PriceLine`; design prototype sheet.js
 * prices sheet, core.js moneyOf; plan.md coverage O1 + P1). Orders × lines over the customer's DRAFT and SENT requests and its orders
 * (not withdrawn, not cancelled), each line with the customer's own price beside the factory's, compared in Decimal on the server
 * (factory-domain pricing/prices; amounts leave as decimal strings).
 *
 *   the factory price   DRAFT / SENT: the ONE price function, live (its leather, the pieces of its product + leather over the request,
 *                       R19 a — never `unitPriceShown`), with its source (AGREED · OFFER · LIST) and the agreed price + step behind it;
 *                       a described or made-to-measure line has none until Confirm. owb-of-wf4: OUR price typed by hand on the line
 *                       (`handUnitPrice`, the office's act below) comes first, source HAND, with the live price behind it as its
 *                       agreed one (an AGREED / OFFER price, else today's list price: the design knows no other kind); at the office door
 *                       the line's version is `factory.version` (the version the office's act sends). ORDER: the confirmed line's `unitPrice` (it never
 *                       moves with a new agreed price) and its `priceSource` (AGREED · HAND; none: LIST) with the agreed price it knew.
 *   the own price       DRAFT / SENT: the request line's `brandUnitPrice`. ORDER: the line's row of `OrderBrandPrice` (its unit price;
 *                       a row given as a line total counts per piece).
 *   GET /portal/pricing/prices      portal.salesOrders.view (the manifest) AND the price grain (else 403 "Prices are not part of your
 *                                   access."): the session's party in the portal's company only (customer B never reads A's).
 *   GET /pricing/prices?partyId=    pricelists.view (the manifest) AND the price grain (else 403 "Shown to people who see prices."):
 *                                   every customer pricelists.view reaches, or the one named ("Customer not found." out of reach).
 *   ?f= (both doors)                 N33: the filter bar, in the question itself (before the newest 500 of each are taken); its `price` is
 *                                   the tabs' own question and is asked with them. More than one read holds: `cut`. The office's bar is
 *                                   PRICED_ORDER_FILTERS (its customers); the portal's PORTAL_PRICES_FILTERS (N33 F1: the session's party
 *                                   only, every field behind the price grain, + a line's leather).
 *   ?tab=all|neq|open|eq&q=         the search narrows everything first; the tabs count the orders found; the list shows one tab;
 *                                   the KPIs count lines over every order found.
 *   the order's number              owr-s4-10 (B-TH-303, fix-portal-numbers-1): the office reads its own series (SO-…, a request's
 *                                   RQ-…); the portal reads ONLY the customer's own count — an order "Your order 14", a request none
 *                                   here (a SENT one: its `yourNumber`, below; a draft "Draft") — never the company's series, which
 *                                   would tell how much the others order. The search still finds a row by the office's number (as the
 *                                   portal's order list).
 *   yourNumber                      owr-s4-16 (look S4 P7; S2's owr-s2-22 shape, design core.js:352 `portalNo`): at the PORTAL door the
 *                                   customer's own number of the row, `{ seq, words }` — a SENT request's (`customerSeq`, given at its
 *                                   first Send; S2's ONE rule `requestYourNumber`: none on a DRAFT, D7) and an order's; the page says
 *                                   "Your order 7". `number` stays '' on a request (the RQ- wall, #2353). The office reads null (it
 *                                   names a row by its own series, as today). A portal search for the words finds the row.
 *   notEqualCount(db, scope)        the lines whose own price is not the factory's (the red count) — the SAME build and compare as
 *                                   the reads. BASE's Finance › Prices badge (owr-b-4 `officePricesNotEqualCount`) and the portal's
 *                                   Prices count call it, through GET /pricing/prices/not-equal and /portal/pricing/prices/not-equal.
 *
 * Reads only. The portal reads its party's rows in the tenant's scope as the person, for the session's party and company only (the
 * party comes from the signed-in session, never from the request): the catalogue and the price function live there.
 */

type Reader = FactoryClient | CommandTx

/** Who reads, and over which customers. */
export type PricesScope =
  | { readonly door: 'office'; readonly actor: Actor; readonly partyId?: string | undefined }
  | { readonly door: 'portal'; readonly actor: Actor; readonly companyId: string; readonly partyId: string; readonly locale: 'it' | 'en' }

/** The words of the Prices reads (English for the office; the portal person's language there). */
export const PRICES_WORDS = Object.freeze({
  officeOwn: { en: 'Only the customer changes its own price. You can change ours, or write to the customer.', it: 'Solo il cliente cambia il proprio prezzo. Puoi cambiare il nostro, o scrivere al cliente.' },
  draftReadsOnly: { en: 'Your price on a draft is typed by a colleague who orders for you.', it: 'Il vostro prezzo su una bozza lo indica un collega che ordina per voi.' },
  closed: PORTAL_PRICE_WORDS.closed,
  readsOnly: PORTAL_PRICE_WORDS.readsOnly,
  noOrder: { en: 'Order not found.', it: 'L’ordine non si trova.' },
} as const)

const CLOSED: ReadonlySet<string> = new Set(['CLOSED', 'CANCELLED'])

export interface BuiltLine {
  readonly view: PriceLineView
  readonly compare: CompareLine
  /** What the line names (product, material) for the search. */
  readonly words: readonly string[]
  /** The style and colour the line's picture is of (null: a line naming no style). */
  readonly styleId: string | null
  readonly colourwayId: string | null
}

export interface BuiltOrder {
  readonly kind: 'DRAFT' | 'SENT' | 'ORDER'
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  /** owr-s4-10: the office's own number (SO-…, RQ-…) — for the search only, never sent to the portal. */
  readonly officeNumber: string
  /** owr-s4-16: the customer's own number ("Your order 7") — the portal door only; null on a DRAFT (D7) and at the office door. */
  readonly yourNumber: CustomerNumber | null
  /** The office door: a private customer pays this VAT (percent) on top of each of our prices here; null: a business, and always at the portal. */
  readonly vatOnTop: string | null
  readonly subject: string
  readonly life: string
  readonly version: number
  readonly customer: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly lines: BuiltLine[]
  readonly at: Date
}

const text = (value: { toString(): string } | null | undefined): string | null => (value === null || value === undefined ? null : priceText(value.toString()))

const COLUMNS = { company: 'companyId', party: 'partyId' } as const

/** N33: the requests and the orders an office person may read here (the choices of the bar). */
export const pricedRequestWall = (actor: Actor): Prisma.PortalOrderRequestWhereInput => ({ AND: [scopeWhere(actor, PRICE_LISTS_VIEW, COLUMNS) as Prisma.PortalOrderRequestWhereInput, { status: { in: [...PRICED_REQUEST_STATUSES] } }] })
export const pricedOrderWall = (actor: Actor): Prisma.SalesOrderWhereInput => ({ AND: [scopeWhere(actor, PRICE_LISTS_VIEW, COLUMNS) as Prisma.SalesOrderWhereInput, { status: { not: 'CANCELLED' } }] })
/** N33: the goods lines of an order and the lines a request still has: what a row of this list names. */
export const PRICED_LINE = { kind: { in: [...GOODS_LINE_KINDS] } } satisfies Prisma.SalesOrderLineWhereInput
const NO_REQUEST: Prisma.PortalOrderRequestWhereInput = { id: { in: [] } }

/** N33: the filter bar beside the wall, for the requests and for the orders. */
function barWheres(actor: Actor, term: string | undefined, today: GroupToday): { readonly requests: Prisma.PortalOrderRequestWhereInput; readonly orders: Prisma.SalesOrderWhereInput } {
  const asks = asksOf(actor, PRICED_ORDER_FILTERS, term)
  return {
    requests: filterWhere<typeof PRICED_ORDER_FILTERS, Prisma.PortalOrderRequestWhereInput>(PRICED_ORDER_FILTERS, asks, {
      customer: ({ values }) => ({ partyId: { in: [...values] } }),
      order: () => NO_REQUEST,
      state: ({ values }) => ({ status: { in: requestStatusesOf(values) } }),
      price: null, // compared in code, with the tabs (pricesViewOf)
      ordered: () => NO_REQUEST,
      product: ({ values }) => ({ lines: { some: { removedAt: null, styleId: { in: [...values] } } } }),
    }),
    orders: filterWhere<typeof PRICED_ORDER_FILTERS, Prisma.SalesOrderWhereInput>(PRICED_ORDER_FILTERS, asks, {
      customer: ({ values }) => ({ partyId: { in: [...values] } }),
      order: ({ values }) => ({ id: { in: [...values] } }),
      state: ({ values }) => ({ status: { in: orderStatusesOf(values) } }),
      price: null,
      ordered: (ask) => onItsDay(today, (day) => dayWhere<Prisma.SalesOrderWhereInput>(ask, { today: day, column: (orderDate) => ({ orderDate: orderDate ?? { in: [] } }) })),
      product: ({ values }) => ({ lines: { some: { ...PRICED_LINE, styleId: { in: [...values] } } } }),
    }),
  }
}

/** N33 F1: what the portal's Prices bar asks (400: a field the list does not have; 403: a field the person may not use — every one without the price grain). */
export const portalPricesAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_PRICES_FILTERS, term)

/** A line's leather: its chosen option of a MATERIAL group (orderLineLeathers' rule), or none at all (`NONE`). */
const MATERIAL_GROUP = { group: { is: { takes: 'MATERIAL' } } } satisfies Prisma.SalesOrderLineOptionWhereInput
const ids = (values: readonly string[]): string[] => values.filter((value) => value !== 'NONE')

/**
 * N33 F1: the portal's bar beside the party's own where, for the requests and for the orders — in the question, so before the newest
 * 500 of each are taken. A request has no order and no order day (NO_REQUEST); a line counts while it is in its request (not taken
 * out) or on its order (a goods line not taken out): the lines the sheet shows.
 */
function portalBarWheres(actor: Actor, term: string | undefined, today: GroupToday): { readonly requests: Prisma.PortalOrderRequestWhereInput; readonly orders: Prisma.SalesOrderWhereInput } {
  const asks = portalPricesAsks(actor, term)
  const shownLine = { ...PRICED_LINE, takenOut: false } satisfies Prisma.SalesOrderLineWhereInput
  return {
    requests: filterWhere<typeof PORTAL_PRICES_FILTERS, Prisma.PortalOrderRequestWhereInput>(PORTAL_PRICES_FILTERS, asks, {
      order: () => NO_REQUEST,
      state: ({ values }) => ({ status: { in: requestStatusesOf(values) } }),
      price: null, // compared in code, with the tabs (pricesViewOf)
      ordered: () => NO_REQUEST,
      product: ({ values }) => ({ lines: { some: { removedAt: null, styleId: { in: [...values] } } } }),
      material: ({ values }) => ({ lines: { some: { removedAt: null, OR: [{ materialValueId: { in: ids(values) } }, ...(values.includes('NONE') ? [{ materialValueId: null }] : [])] } } }),
    }),
    orders: filterWhere<typeof PORTAL_PRICES_FILTERS, Prisma.SalesOrderWhereInput>(PORTAL_PRICES_FILTERS, asks, {
      order: ({ values }) => ({ id: { in: [...values] } }),
      state: ({ values }) => ({ status: { in: orderStatusesOf(values) } }),
      price: null,
      ordered: (ask) => onItsDay(today, (day) => dayWhere<Prisma.SalesOrderWhereInput>(ask, { today: day, column: (orderDate) => ({ orderDate: orderDate ?? { in: [] } }) })),
      product: ({ values }) => ({ lines: { some: { ...shownLine, styleId: { in: [...values] } } } }),
      material: ({ values }) => ({ lines: { some: { ...shownLine, OR: [{ options: { some: { ...MATERIAL_GROUP, valueId: { in: ids(values) } } } }, ...(values.includes('NONE') ? [{ options: { none: MATERIAL_GROUP } }] : [])] } } }),
    }),
  }
}

/** The requests and orders of the scope, each with its lines, prices and compare (see the module's head). */
export const buildPriceOrders = async (db: Reader, scope: PricesScope, today: GroupToday): Promise<BuiltOrder[]> => (await readPriceOrders(db, scope, today)).orders

/** The same, under the door's filter bar (the office's or the portal's, N33), and whether more wait than one read holds. */
export async function readPriceOrders(db: Reader, scope: PricesScope, /** A price holds on the day of the order's company. */ today: GroupToday, term?: string): Promise<{ readonly orders: BuiltOrder[]; readonly cut: boolean }> {
  let where: Prisma.PortalOrderRequestWhereInput
  let orderWhere: Prisma.SalesOrderWhereInput
  if (scope.door === 'portal') {
    // N33 F1: the party's own rows, then the bar beside them (it only narrows).
    const bar = portalBarWheres(scope.actor, term, today)
    where = { AND: [{ companyId: scope.companyId, partyId: scope.partyId }, bar.requests] }
    orderWhere = { AND: [{ companyId: scope.companyId, partyId: scope.partyId }, bar.orders] }
  } else {
    const reach = scopeWhere(scope.actor, PRICE_LISTS_VIEW, COLUMNS)
    const bar = barWheres(scope.actor, term, today)
    if (reach === NO_ROWS) return { orders: [], cut: false }
    const named = scope.partyId ? { partyId: scope.partyId } : {}
    where = { AND: [reach as Prisma.PortalOrderRequestWhereInput, named, bar.requests] }
    orderWhere = { AND: [reach as Prisma.SalesOrderWhereInput, named, bar.orders] }
  }
  const foundRequests = await db.portalOrderRequest.findMany({
    where: { AND: [where, { status: { in: [...PRICED_REQUEST_STATUSES] } }] },
    // owr-s4-16: + the customer's own number (`customerSeq`, partner-readable since #2391), for the portal's "Your order n".
    select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, subject: true, customerRef: true, status: true, version: true, updatedAt: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: PRICED_ORDERS_READ + 1, // N33: one more, to know it was cut
  })
  const foundOrders = await db.salesOrder.findMany({
    where: { AND: [orderWhere, { status: { not: 'CANCELLED' } }] },
    select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, customerRef: true, status: true, currency: true, taxMode: true, version: true, updatedAt: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: PRICED_ORDERS_READ + 1,
  })
  const requests = foundRequests.slice(0, PRICED_ORDERS_READ)
  const orders = foundOrders.slice(0, PRICED_ORDERS_READ)
  // owr-s4-f11 (walk W7; prototype sheet.js the order's subject "Race suits 2027"): an order's subject is S2's ONE rule (portal-orders
  // store orderSubjects: the subject of the Draft/Sent order it was confirmed from — the office orders sheet's and the portal's), else
  // the customer's reference as before (a request row says its own subject, else its reference, the same way).
  const subjects = await orderSubjects(db as FactoryClient /* it reads portalOrderRequest only: a transaction client reads it the same */, orders.map((order) => order.id))
  const lines = await readLines(db, requests.map((request) => request.id))
  const orderLines = orders.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { takenOut: false, orderId: { in: orders.map((order) => order.id) } }, select: { id: true, orderId: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, quantity: true, unitPrice: true, vatRatePct: true, priceToFollow: true, priceSource: true, agreedUnitPrice: true, version: true }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] })
  const goods = orderLines.filter(isGoodsLine)
  const brandRows = goods.length === 0 ? [] : await db.orderBrandPrice.findMany({ where: { salesOrderLineId: { in: goods.map((line) => line.id) } }, select: { salesOrderLineId: true, unitPrice: true, netAmount: true, version: true } })
  const ownOfLine = new Map(brandRows.flatMap((row) => (row.salesOrderLineId ? [[row.salesOrderLineId, row] as const] : [])))
  const leathers = await orderLineLeathers(db, goods.map((line) => line.id))
  // Where each order's work stands: its plain stage the customer reads (BrandOrderProduction, one row per order; none: unknown).
  const stages = new Map((orders.length === 0 ? [] : await db.brandOrderProduction.findMany({ where: { salesOrderId: { in: orders.map((order) => order.id) } }, select: { salesOrderId: true, stage: true } })).map((row) => [row.salesOrderId, row.stage as string]))
  const styleIds = [...new Set([...lines.flatMap((line) => (line.styleId ? [line.styleId] : [])), ...goods.map((line) => line.styleId)])]
  const valueIds = [...new Set([...lines.flatMap((line) => (line.materialValueId ? [line.materialValueId] : [])), ...[...leathers.values()].flatMap((value) => (value ? [value] : []))])]
  const kept = styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })
  const styles = new Map((await namedFor(db, kept, scope.door === 'portal' ? scope.locale : null)).map((style) => [style.id, style.name?.trim() || style.code]))
  // The search finds a line by any name of its product: the factory's stands on the papers.
  const everyName = scope.door === 'portal' ? await everyNameOf(db, styleIds) : null
  const values = new Map((valueIds.length === 0 ? [] : await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME })).map((value) => [value.id, leatherNameIn(value, scope.door === 'portal' ? scope.locale : null)]))
  const parties = new Map((await sheetPartiesOf(db, [...new Set([...requests.map((request) => request.partyId), ...orders.map((order) => order.partyId)])])).map((party) => [party.id, party]))
  const customerOf = (partyId: string) => {
    const party = parties.get(partyId)
    return party ? { id: party.id, code: party.code, name: party.name } : null
  }

  // ---- the requests: the live price of each catalogue line (one catalogue read per customer and company) ----------------------
  const catalogues = new Map<string, Awaited<ReturnType<typeof readCatalogue>>>()
  const onTop = new Map<string, string | null>()
  for (const request of requests) {
    const at = `${request.companyId}|${request.partyId}`
    if (catalogues.has(at)) continue
    if (scope.door === 'office') onTop.set(at, vatOnTopOf(await quotePartyOf(db, request.partyId, serverClock.now(), request.companyId)))
    const ids = [...new Set(lines.filter((line) => requests.some((entry) => entry.id === line.requestId && `${entry.companyId}|${entry.partyId}` === at)).flatMap((line) => (line.styleId ? [line.styleId] : [])))]
    catalogues.set(at, await readCatalogue(db, { companyId: request.companyId, partyId: request.partyId, day: today.of(request.companyId), styleIds: ids }))
  }
  const built: BuiltOrder[] = []
  for (const request of requests) {
    const own = lines.filter((line) => line.requestId === request.id)
    const listed = catalogueLines(own)
    const catalogue = catalogues.get(`${request.companyId}|${request.partyId}`)!
    const piecesOfLine = (line: LineRow): number => (line.sizes.length > 0 ? line.sizes.reduce((total, size) => total + size.quantity, 0) : (line.quantity ?? 0))
    const answers = await agreedOrListPrices(db, { companyId: request.companyId, partyId: request.partyId, day: today.of(request.companyId), chain: catalogue.chain.levels, lines: listed.map((line) => ({ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: line.materialValueId, pieces: piecesOfLine(line) })) })
    const steps = await stepWordsOf(db, request, today.of(request.companyId), listed.map((line) => ({ id: line.id, styleId: line.styleId, materialValueId: line.materialValueId, pieces: piecesOfLine(line) })), answers)
    const kind = request.status === 'DRAFT' ? 'DRAFT' : 'SENT'
    const editable = scope.door === 'portal' && can(scope.actor, kind === 'DRAFT' ? PORTAL_ORDER_DRAFTS_EDIT : PORTAL_SALES_ORDERS_ASK, { companyId: request.companyId, partyId: request.partyId })
    const why = editable ? null : scope.door === 'office' ? said(PRICES_WORDS.officeOwn.en, PRICES_WORDS.officeOwn.it) : kind === 'DRAFT' ? PRICES_WORDS.draftReadsOnly[scope.locale] : PRICES_WORDS.readsOnly[scope.locale]
    built.push({
      kind,
      id: request.id,
      companyId: request.companyId,
      partyId: request.partyId,
      number: scope.door === 'portal' ? '' : (request.number ?? ''),
      officeNumber: request.number ?? '',
      // owr-s4-16 (P7): a SENT request's own "Your order 7" at the portal (S2's ONE rule; a DRAFT none, D7); never its RQ- number.
      yourNumber: scope.door === 'portal' ? requestYourNumber(request) : null,
      vatOnTop: onTop.get(`${request.companyId}|${request.partyId}`) ?? null,
      subject: request.subject?.trim() || request.customerRef?.trim() || '',
      life: request.status,
      version: request.version,
      customer: customerOf(request.partyId),
      at: request.updatedAt,
      lines: own.map((line) => {
        const answer = answers.get(line.id) ?? null
        const catalogueLine = listed.find((entry) => entry.id === line.id)
        const live = catalogueLine ? (factsOfLine(catalogue, catalogueLine.styleId, catalogueLine.colourwayId, answer?.unitPrice ?? null)?.priceNow ?? null) : null
        const liveSource = live === null ? null : (answer?.source ?? null)
        const liveAgreed = liveSource === 'AGREED' || liveSource === 'OFFER' ? answer!.unitPrice : null
        // owb-of-wf4: our price typed by hand first (HAND), the live price behind it ("Back to the agreed price" returns to it).
        const hand = line.handUnitPrice === null ? null : line.handUnitPrice.toString()
        const factory = hand ?? live
        const source = hand !== null ? 'HAND' : liveSource
        const agreed = hand !== null ? (liveAgreed ?? live) : liveAgreed
        const product = line.styleId ? (styles.get(line.styleId) ?? line.description ?? '') : (line.description ?? line.garmentType ?? '')
        const material = line.materialValueId ? (values.get(line.materialValueId) ?? null) : null
        return lineOf({ lineId: line.id, seq: line.seq, product, names: everyName?.get(line.styleId ?? ''), material, pieces: piecesOfLine(line), own: text(line.brandUnitPrice), ownVersion: line.version, editable, why, factory: text(factory), source, agreed: text(agreed), step: liveAgreed === null ? null : (steps.get(line.id) ?? null), factoryVersion: scope.door === 'office' ? line.version : null, styleId: line.styleId, colourwayId: line.colourwayId, stage: null })
      }),
    })
  }

  // ---- the orders: the confirmed price (it never moves) and the customer's row of each line ----------------------------------
  // The customer never reads a new price that our own second person has not said yes to: the one they know stands there until then.
  const counted: ReadonlyMap<string, CountedOrder> = scope.door === 'portal' ? await countedPrices(db, orders.map((order) => order.id)) : new Map()
  for (const order of orders) {
    const editable = scope.door === 'portal' && !CLOSED.has(order.status) && can(scope.actor, PORTAL_SALES_ORDERS_ASK, { companyId: order.companyId, partyId: order.partyId })
    const why = editable ? null : scope.door === 'office' ? said(PRICES_WORDS.officeOwn.en, PRICES_WORDS.officeOwn.it) : CLOSED.has(order.status) ? PRICES_WORDS.closed[scope.locale] : PRICES_WORDS.readsOnly[scope.locale]
    const places = minorPlacesOf(order.currency)
    // The office reads and types our price without VAT, beside the customer's own; a private customer's order holds it with theirs.
    const typed = typedPrices({ withVat: scope.door === 'office' && priceBasisOf(order.taxMode) === 'GROSS', rate: orderLines.find((line) => line.orderId === order.id && line.vatRatePct !== null)?.vatRatePct?.toFixed(2) ?? null })
    const shown = (price: string | null): string | null => (price === null ? null : typed.shown(price))
    const ownNumber = customerNumberOf('ORDER', order.customerSeq)
    built.push({
      kind: 'ORDER',
      id: order.id,
      companyId: order.companyId,
      partyId: order.partyId,
      number: scope.door === 'portal' ? (ownNumber?.words[scope.locale] ?? '') : order.number,
      officeNumber: order.number,
      yourNumber: scope.door === 'portal' ? ownNumber : null, // owr-s4-16: the same words the portal's `number` carries
      vatOnTop: typed.vatOnTop,
      subject: subjects.get(order.id)?.subject?.trim() || order.customerRef?.trim() || '', // owr-s4-f11 (W7)
      life: order.status,
      version: order.version,
      customer: customerOf(order.partyId),
      at: order.updatedAt,
      lines: goods
        .filter((line) => line.orderId === order.id)
        .map((line) => {
          const row = ownOfLine.get(line.id) ?? null
          const own = row === null ? null : row.unitPrice !== null ? text(row.unitPrice) : row.netAmount !== null && line.quantity > 0 ? priceText(new Dec(row.netAmount).dividedBy(new Dec(10).pow(places)).dividedBy(line.quantity)) : null
          const leather = leathers.get(line.id) ?? null
          const known = counted.get(order.id)?.lines.get(line.id)
          return lineOf({
            lineId: line.id,
            seq: line.seq,
            product: styles.get(line.styleId) ?? line.description ?? '',
            names: everyName?.get(line.styleId),
            material: leather ? (values.get(leather) ?? null) : null,
            pieces: line.quantity,
            own,
            ownVersion: row?.version ?? null,
            editable,
            why,
            factory: (known ?? line).priceToFollow ? null : shown(text((known ?? line).unitPrice)), // to follow: no price yet, never a 0
            source: known?.other ? 'HAND' : (line.priceSource ?? 'LIST'),
            agreed: shown(text(line.agreedUnitPrice)),
            step: null,
            factoryVersion: line.version,
            styleId: line.styleId,
            colourwayId: line.colourwayId,
            stage: stages.get(order.id) ?? null,
          })
        }),
    })
  }
  return { orders: built.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id)), cut: foundRequests.length > PRICED_ORDERS_READ || foundOrders.length > PRICED_ORDERS_READ }
}

const minorPlacesOf = (currency: string): number => {
  try {
    return minorPlaces(currency as Parameters<typeof minorPlaces>[0])
  } catch {
    return 2
  }
}

/** The quantity step of each line's agreed (or offered) price, in figures ("51 – 100", "101+"). */
async function stepWordsOf(db: Reader, request: { readonly companyId: string; readonly partyId: string }, day: BusinessDate, lines: readonly { readonly id: string; readonly styleId: string; readonly materialValueId: string | null; readonly pieces: number }[], answers: ReadonlyMap<string, UnitPrice | null>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const agreedLines = lines.filter((line) => line.materialValueId !== null && (answers.get(line.id)?.source === 'AGREED' || answers.get(line.id)?.source === 'OFFER'))
  if (agreedLines.length === 0) return out
  const sources = await agreedSourcesOf(db, { companyId: request.companyId, partyId: request.partyId, day, styleIds: agreedLines.map((line) => line.styleId) })
  const pieces = piecesByKey(lines)
  for (const line of agreedLines) {
    const step = agreedFactOf({ styleId: line.styleId, materialValueId: line.materialValueId, orderQuantity: pieces.get(priceKeyOf(line.styleId, line.materialValueId)) ?? 0, day }, sources.agreed, sources.steps)
    if (!step) continue
    const steps = sources.steps.filter((entry) => entry.year === step.year).sort((a, b) => a.fromQuantity - b.fromQuantity)
    const next = steps.find((entry) => entry.fromQuantity > step.fromQuantity)
    out.set(line.id, stepFigures(step.fromQuantity, next ? next.fromQuantity - 1 : null))
  }
  return out
}

/** One line's view and compare (money marked). */
function lineOf(input: {
  lineId: string
  seq: number
  product: string
  /** Its product's other names, for the search. */
  names: readonly string[] | undefined
  material: string | null
  pieces: number
  own: string | null
  ownVersion: number | null
  editable: boolean
  why: string | null
  factory: string | null
  source: 'AGREED' | 'OFFER' | 'HAND' | 'LIST' | null
  agreed: string | null
  step: string | null
  /** The line's version the office's price writes name: an ORDER line's; owb-of-wf4: a request line's at the office door (null at the portal's). */
  factoryVersion: number | null
  styleId: string | null
  colourwayId: string | null
  /** The order's plain stage; null: unknown. */
  stage: string | null
}): BuiltLine {
  const compare: CompareLine = { pieces: input.pieces, own: input.own, factory: input.factory }
  const result = compareLine(compare)
  return {
    compare,
    words: [input.product, input.material ?? '', ...(input.names ?? [])],
    styleId: input.styleId,
    colourwayId: input.colourwayId,
    view: {
      lineId: input.lineId,
      seq: input.seq,
      product: input.product,
      material: input.material,
      pieces: input.pieces,
      own: { price: asMoney('price', input.own), total: asMoney('price', result.ownTotal), editable: input.editable, why: input.why, version: input.ownVersion },
      factory: { price: asMoney('price', input.factory), total: asMoney('price', result.factoryTotal), source: input.source, agreed: asMoney('price', input.agreed), step: input.step, version: input.factoryVersion },
      equal: result.equal,
      diff: asMoney('price', result.diff),
      // The picture is added by the read (withPictures: a presign, after the database read); the count never needs it.
      picture: null,
      where: input.stage === null ? null : { stage: input.stage },
    },
  }
}

/**
 * Each line's small picture, the portal sheet's own read (sales/portal-orders line-pictures linePicturesFor: the customer's own label
 * or our collection, the content wall, the small preview only, presigned as the tenant's system) — per customer, so the office reads
 * the very picture the customer sees and never another brand's. After the database read (a presign per distinct file).
 * owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128 "Open the mockup"): + each order line's mockup — the portal order page's ONE rule
 * (sales/portal-orders/line-mockups lineMockupsOf: the newest ARTWORK file shared with the customer, past the content wall); the sheet
 * is read only by people who see prices, so a priced file counts. The picture then opens it in the file viewer.
 */
export async function withPictures(built: readonly BuiltOrder[], inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>, system: CommandCaller): Promise<BuiltOrder[]> {
  const urls = new Map<string, string>()
  const mockups = new Map<string, { fileId: string; name: string }>()
  for (const partyId of [...new Set(built.map((order) => order.partyId))]) {
    const lines = built.filter((order) => order.partyId === partyId).flatMap((order) => order.lines.map((line) => ({ id: line.view.lineId, styleId: line.styleId, colourwayId: line.colourwayId })))
    const pictures = await linePicturesFor(inTenant, system, partyId, lines)
    for (const [lineId, picture] of pictures) if (picture?.small) urls.set(lineId, picture.small.url)
    const orderLines = built.filter((order) => order.partyId === partyId && order.kind === 'ORDER').flatMap((order) => order.lines.map((line) => line.view.lineId))
    for (const [lineId, mockup] of await inTenant((client) => lineMockupsOf(client, partyId, orderLines, true))) mockups.set(lineId, { fileId: mockup.fileId, name: mockup.name })
  }
  return built.map((order) => ({
    ...order,
    lines: order.lines.map((line) => {
      const url = urls.get(line.view.lineId)
      const mockup = mockups.get(line.view.lineId)
      return url || mockup ? { ...line, view: { ...line.view, ...(url ? { picture: { url } } : {}), ...(mockup ? { mockup } : {}) } } : line
    }),
  }))
}

/** An order's view (money marked). */
function orderViewOf(order: BuiltOrder): PriceOrderView {
  const totals = orderTotals(order.lines.map((line) => line.compare))
  return {
    kind: order.kind,
    id: order.id,
    number: order.number,
    yourNumber: order.yourNumber,
    vatOnTop: order.vatOnTop,
    subject: order.subject,
    life: order.life,
    version: order.version,
    customer: order.customer,
    picture: null,
    lines: order.lines.map((line) => line.view),
    totals: { pieces: totals.pieces, own: asMoney('price', totals.own), factory: asMoney('price', totals.factory), compared: totals.compared, unequal: totals.unequal, open: totals.open, diff: asMoney('price', totals.diff) },
  }
}

/** The sheet's answer from the built orders: searched, counted, one tab shown (see the module's head). `tabs`: N33, several of them asked in the bar; the counts stay each tab's own. */
export function pricesViewOf(built: readonly BuiltOrder[], tab: PricesTab, q: string | undefined, tabs?: readonly string[]): PricesView {
  const found = built.filter((order) => matchesSearch(q, [order.number, order.officeNumber, order.yourNumber?.words.en, order.yourNumber?.words.it, order.subject, order.customer?.name, order.customer?.code, ...order.lines.flatMap((line) => line.words)]))
  const totals = found.map((order) => orderTotals(order.lines.map((line) => line.compare)))
  const kpis = priceKpis(totals)
  const last = found.reduce<Date | null>((latest, order) => (latest === null || order.at > latest ? order.at : latest), null)
  return {
    currency: 'EUR',
    orders: found.filter((_, index) => inTab(totals[index]!, tab) && (tabs === undefined || tabs.some((one) => inTab(totals[index]!, one as PricesTab)))).map(orderViewOf),
    kpis: { notEqual: kpis.notEqual, notPriced: kpis.notPriced, equal: kpis.equal, ownTotal: asMoney('price', kpis.ownTotal), officialTotal: asMoney('price', kpis.officialTotal) },
    tabs: tabCounts(totals),
    lastChange: last === null ? null : toUtcIso(last),
  }
}

// ---- owr-s4-20d (look S4 K17, P1 / P8): each ORDER row's department bar ------------------------------------------------------

/**
 * owr-s4-20d (look S4 K17; prototype js/sheet.js:127 `deptBar(o)` after the order's name, js/ui.js:59): where an ORDER row's work stands,
 * department by department — `departments: [{ no, state: DONE | NOW | TO_COME }]`, numbers and states only (the web names them) — from S2's
 * ONE rule (sales/portal-orders/departments.ts `orderDepartmentsIn`, imported and called, never copied), behind the walls it has today:
 *   portal   as the portal orders list (sales/portal-orders/sheet.ts): only from share level PROGRESS on (a "Status" customer reads no
 *            department, owr-s2-21), and only the session's party's own orders (`orderDepartmentsOf` reads them again in the tenant's
 *            scope for THAT party: an id of another customer reads nothing).
 *   office   as the office orders sheet (sales/orders/sheet.ts `seesProduction`): the order's production wall — orders.view OR
 *            workorders.view on its customer (`mayOn`); without it the row reads none.
 * A DRAFT or SENT row (a request, not an order) has none (null). Only the ORDER rows the answer shows are read (the rule reads per
 * order): never in the count, the writes' answers or the KPIs, which need no bar.
 */
/**
 * owr-s4-f6 (PRODUCTS row 17; prototype sheet.js:105 `where` on a piece row): each order line's SLOWEST basket (the least of its route
 * done: progress done / total) — the department number it is at, and whether one of the line's baskets has an open problem (S5's
 * basketFacts: the ACTIVE baskets of released work, each at its step's department). Lines without a basket in work: none. The customer reads
 * each basket where asCustomerSees has it (the place of its bar on the same page), so a line never walks back.
 */
async function lineWhereIn(client: Reader, orders: readonly Pick<BuiltOrder, 'id' | 'partyId'>[], now: Date, reads: 'office' | 'customer' = 'office'): Promise<Map<string, { department: number | null; problem: boolean }>> {
  const out = new Map<string, { department: number | null; problem: boolean }>()
  if (orders.length === 0) return out
  const found = await basketFacts(client, { workOrder: { partyId: { in: [...new Set(orders.map((order) => order.partyId))] }, kind: { not: 'REPAIR' } }, workOrderSize: { salesOrderLine: { orderId: { in: orders.map((order) => order.id) }, takenOut: false /* s2-lines-tabs (R6) */ } } }, now)
  const facts = reads === 'office' ? found.facts : found.facts.map((fact) => asCustomerSees(fact, found.departments))
  const byLine = new Map<string, (typeof facts)[number][]>()
  for (const fact of facts) if (fact.salesOrderLineId && !fact.ready) byLine.set(fact.salesOrderLineId, [...(byLine.get(fact.salesOrderLineId) ?? []), fact])
  for (const [lineId, baskets] of byLine) {
    const slowest = baskets.reduce((a, b) => (basketFar(b, reads) < basketFar(a, reads) ? b : a))
    out.set(lineId, { department: slowest.department?.number ?? null, problem: baskets.some((fact) => fact.problem !== null) })
  }
  return out
}

/** owr-s4-f6: each shown ORDER line's slowest basket; the portal never gets the problem flag. */
export function withLineWhere(view: PricesView, where: ReadonlyMap<string, { department: number | null; problem: boolean }>, door: 'office' | 'portal'): PricesView {
  return {
    ...view,
    orders: view.orders.map((order) =>
      order.kind !== 'ORDER'
        ? order
        : {
            ...order,
            lines: order.lines.map((line) => {
              const found = where.get(line.lineId)
              return { ...line, where: { stage: line.where?.stage ?? null, department: found?.department ?? null, ...(door === 'office' ? { problem: found?.problem ?? false } : {}) } }
            }),
          },
    ),
  }
}

export function withDepartments(view: PricesView, departments: ReadonlyMap<string, OrderDepartment[] | null>): PricesView {
  return { ...view, orders: view.orders.map((order) => ({ ...order, departments: order.kind === 'ORDER' ? (departments.get(order.id) ?? null) : null })) }
}

/** The built ORDER rows the answer shows (a request has no department). */
function shownOrders(view: PricesView, built: readonly BuiltOrder[]): BuiltOrder[] {
  const shown = new Set(view.orders.flatMap((order) => (order.kind === 'ORDER' ? [order.id] : [])))
  return built.filter((order) => order.kind === 'ORDER' && shown.has(order.id))
}

/** The office's bars: the ORDER rows behind the order's production wall only (the office orders sheet's `seesProduction`). */
async function officeDepartments(caller: CommandCaller, context: OfficeContext, orders: readonly BuiltOrder[], now: Date): Promise<Map<string, OrderDepartment[] | null>> {
  const seen = orders.filter((order) => mayOn(context, ORDERS_VIEW, order) || mayOn(context, WORKORDERS_VIEW, order))
  if (seen.length === 0) return new Map()
  return caller.withClient((client) => orderDepartmentsIn(client, seen.map((order) => ({ id: order.id, partyId: order.partyId, status: order.life })), now))
}

/** owr-s4-f6: the office's piece rows — behind the same production wall as its bars. */
async function officeLineWhere(caller: CommandCaller, context: OfficeContext, orders: readonly BuiltOrder[], now: Date) {
  const seen = orders.filter((order) => mayOn(context, ORDERS_VIEW, order) || mayOn(context, WORKORDERS_VIEW, order))
  return caller.withClient((client) => lineWhereIn(client, seen, now))
}

/** owr-s4-f6: the portal's piece rows — from share level PROGRESS on (a "Status" customer: the order's life only, P sheet.js:105), its own orders. */
async function portalLineWhere(reader: PortalReader, orders: readonly BuiltOrder[], now: Date) {
  if (orders.length === 0) return new Map<string, { department: number | null; problem: boolean }>()
  if (!shares(await reader.inTenant((client) => shareLevelOf(client, reader.session.partyId)), 'progress')) return new Map<string, { department: number | null; problem: boolean }>()
  const own = orders.filter((order) => order.partyId === reader.session.partyId)
  return reader.inTenant((client) => lineWhereIn(client, own, now, 'customer'))
}

/** The portal's bars: from share level PROGRESS on, the session's party's own orders only (the portal orders list's read). */
async function portalDepartments(reader: PortalReader, orders: readonly BuiltOrder[], now: Date): Promise<Map<string, OrderDepartment[] | null>> {
  if (orders.length === 0) return new Map()
  if (!shares(await reader.inTenant((client) => shareLevelOf(client, reader.session.partyId)), 'progress')) return new Map()
  return orderDepartmentsOf(reader, orders.map((order) => order.id), now)
}

// ---- owr-s4-23 (S2's yes 2026-12-01): who may delete each office DRAFT row ------------------------------------------------------

/**
 * owr-s4-23 (prototype js/sheet.js:127 the draft's bin `maySell()`; lead af: honest UI): at the OFFICE door each shown DRAFT row says whether
 * this person may delete it — S2's office discard rule (sales/portal-ordering requests.ts `mayOn`, Owner yes 1a): orders.manage on its
 * customer (the same `can(…, ORDERS_MANAGE, { companyId, partyId })`) AND an office person started it (`officeStartedIds`, S2's batch twin
 * of `startedByOffice`, imported and called, never copied). ONE read of the shown drafts' creators and ONE of the people per answer, only
 * for the DRAFT rows the answer shows; none when it shows none. Never at the portal, never on a SENT or ORDER row, never in the count, the
 * writes' answers or the KPIs.
 */
async function officeDiscards(caller: CommandCaller, actor: Actor, view: PricesView, built: readonly BuiltOrder[]): Promise<Map<string, boolean>> {
  const shown = new Set(view.orders.flatMap((order) => (order.kind === 'DRAFT' ? [order.id] : [])))
  const drafts = built.filter((order) => order.kind === 'DRAFT' && shown.has(order.id))
  if (drafts.length === 0) return new Map()
  return caller.withClient(async (client) => {
    const creators = new Map((await client.portalOrderRequest.findMany({ where: { id: { in: drafts.map((draft) => draft.id) } }, select: { id: true, createdById: true } })).map((row) => [row.id, row.createdById]))
    const office = await officeStartedIds(client, [...creators.values()])
    return new Map(
      drafts.map((draft) => {
        const by = creators.get(draft.id) ?? null
        return [draft.id, can(actor, ORDERS_MANAGE, { companyId: draft.companyId, partyId: draft.partyId }) && by !== null && office.has(by)] as const
      }),
    )
  })
}

/** Each shown DRAFT row with its `mayDiscard` (the office door); every other row as it was. */
export function withDiscards(view: PricesView, discards: ReadonlyMap<string, boolean>): PricesView {
  return { ...view, orders: view.orders.map((order) => (order.kind === 'DRAFT' && discards.has(order.id) ? { ...order, mayDiscard: discards.get(order.id)! } : order)) }
}

/** THE ONE "not equal" count: the lines of the scope whose own price is not the factory's (the same build and compare as the reads). */
export async function notEqualCount(db: Reader, scope: PricesScope, today: GroupToday): Promise<number> {
  const built = await buildPriceOrders(db, scope, today)
  return built.reduce((total, order) => total + order.lines.filter((line) => line.view.equal === 'NOT_EQUAL').length, 0)
}

// ---- the doors -------------------------------------------------------------------------------------------------------------

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The office's scope: the price grain, and the customer named reached (else "Customer not found."). */
async function officeScope(caller: CommandCaller, partyId: string | undefined): Promise<PricesScope> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (partyId !== undefined) {
    const party = isUuid(partyId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { id: true, companyId: true } })) : null
    if (!party || !can(actor, PRICE_LISTS_VIEW, { companyId: party.companyId, partyId: party.id })) throw new NotFoundError('Customer not found.')
  }
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return { door: 'office', actor, partyId }
}

/** N33: the door of both price pages' choices: the office, with the price grain (a person without it reads no row here, so no name either). */
export function pricesDoor(caller: CommandCaller): OfficeContext {
  const context = officeOf(caller)
  if (!holds(actorOf(context), 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return context
}

/** The portal's scope: the session's party and company, with the price grain (else 403 in words). */
export function portalPricesScope(reader: PortalReader): PricesScope & { readonly door: 'portal' } {
  const locale = partnerLocaleOf(reader.session.person.locale)
  if (!reader.seesPrices) throw new ForbiddenError(AGREED_WORDS.forbiddenPortal[locale])
  return { door: 'portal', actor: reader.actor, companyId: reader.session.company.id, partyId: reader.session.partyId, locale }
}

/** GET /pricing/prices (see the module's head). */
export async function readOfficePrices(request: FastifyRequest, query: OfficePricesQuery): Promise<PricesView> {
  const scope = await officeScope(request, query.partyId)
  const context = officeOf(request)
  const { orders: built, cut } = await request.withClient(async (client) => readPriceOrders(client, scope, await groupToday(client, serverClock.now()), query.f))
  const answer = pricesViewOf(await withPictures(built, <T>(work: (client: FactoryClient) => Promise<T>) => request.withClient(work), systemCallerOf(request)(context.tenantId)), query.tab ?? 'all', query.q, choiceOf(asksOf(scope.actor, PRICED_ORDER_FILTERS, query.f), 'price'))
  const shown: PricesView = { ...answer, cut }
  // owr-s4-23 (S2's yes 2026-12-01): each shown DRAFT row says whether this person may delete it (S2's office discard rule).
  const view = withDiscards(shown, await officeDiscards(request, scope.actor, shown, built))
  // owr-s4-20d (K17): each shown ORDER row's department bar, behind the order's production wall; owr-s4-f6: each piece row's slowest basket.
  const now = serverClock.now()
  return withLineWhere(withDepartments(view, await officeDepartments(request, context, shownOrders(view, built), now)), await officeLineWhere(request, context, shownOrders(view, built), now), 'office')
}

/** GET /portal/pricing/prices (see the module's head). */
export async function readPortalPrices(app: FastifyInstance, request: FastifyRequest, query: PortalPricesQuery): Promise<PricesView> {
  const reader = portalReader(app, request)
  const scope = portalPricesScope(reader)
  // N33 F1: the term read before anything is read (400 / 403 in words); it narrows the question before the newest 500 are taken.
  const asks = portalPricesAsks(scope.actor, query.f)
  const { orders: built, cut } = await reader.inTenant(async (client) => readPriceOrders(client, scope, await groupToday(client, appClock(app).now()), query.f))
  const view: PricesView = { ...pricesViewOf(await withPictures(built, reader.inTenant, systemCallerOf(request)(reader.session.tenantId)), query.tab ?? 'all', query.q, choiceOf(asks, 'price')), cut }
  // owr-s4-20d (K17): each shown ORDER row's department bar, as the portal orders list reads it (share level, the party's own orders);
  // owr-s4-f6: each piece row's slowest basket, from share level PROGRESS on.
  const now = appClock(app).now()
  return withLineWhere(withDepartments(view, await portalDepartments(reader, shownOrders(view, built), now)), await portalLineWhere(reader, shownOrders(view, built), now), 'portal')
}

/** GET /pricing/prices/not-equal (the office's red count; see the module's head). */
export async function readOfficeNotEqual(caller: CommandCaller, query: { readonly partyId?: string | undefined }): Promise<{ notEqual: number }> {
  const scope = await officeScope(caller, query.partyId)
  return { notEqual: await caller.withClient(async (client) => notEqualCount(client, scope, await groupToday(client, serverClock.now()))) }
}

/** GET /portal/pricing/prices/not-equal (the portal's red count), with the new agreed prices that wait for this person's yes. */
export async function readPortalNotEqual(app: FastifyInstance, request: FastifyRequest): Promise<{ notEqual: number; offers: { count: number; year: number } | null }> {
  const reader = portalReader(app, request)
  const scope = portalPricesScope(reader)
  const notEqual = await reader.inTenant(async (client) => notEqualCount(client, scope, await groupToday(client, appClock(app).now())))
  // A yes is asked only of who may say it: the others read the price on the page.
  if (!can(reader.actor, PORTAL_SALES_ORDERS_ASK, { companyId: reader.session.company.id, partyId: reader.session.partyId })) return { notEqual, offers: null }
  // The partner's own scope: its own party's prices only. A yes that can still be taken back waits for nobody.
  const year = Number((await portalDay(request, appClock(app).now())).slice(0, 4))
  const waiting = await request.withClient((client) =>
    client.agreedPrice.groupBy({ by: ['year'], where: { companyId: reader.session.company.id, state: 'OFFER', yesHeldUntil: null, year: { gte: year } }, orderBy: { year: 'asc' }, _count: { _all: true } }),
  )
  return { notEqual, offers: waiting[0] ? { count: waiting[0]._count._all, year: waiting[0].year } : null }
}

// ---- N33 F1: the choices of the portal's Prices bar ------------------------------------------------------------------------------

/** An order of the bar, named as its customer names it (its own number and PO: portal-documents' ONE rule), never the office's series. */
export const priceOrderChoice = (order: { readonly id: string; readonly customerSeq: number | null; readonly customerRef: string | null }): FilterChoice => ({
  value: order.id,
  label: orderLabelOf({ yourNumber: customerNumberOf('ORDER', order.customerSeq), customerRef: order.customerRef }),
})

export interface PriceChoiceFacts {
  readonly orders: readonly FilterChoice[]
  readonly products: readonly FilterChoice[]
  /** The leathers named on the lines (the bar puts its "No material" first). */
  readonly materials: readonly FilterChoice[]
}

/**
 * The values of the portal's Prices bar: the session's party's own rows of this list in the portal's company — its drafts and sent
 * requests (the lines still in them) and its orders not cancelled (their goods lines not taken out) — every one of them, not only the
 * newest the page holds (the bar is how an older one is found). An order by the customer's own number; a product through the brand wall
 * (the customer's own label or our collection, as the orders sheet's choices); a leather by its name. Read in the tenant's scope as the
 * person, every where naming the party, as the page's own read.
 */
export async function portalPriceChoiceFacts(db: Reader, place: { readonly companyId: string; readonly partyId: string }, locale: ReaderLocale): Promise<PriceChoiceFacts> {
  const requests: Prisma.PortalOrderRequestWhereInput = { companyId: place.companyId, partyId: place.partyId, status: { in: [...PRICED_REQUEST_STATUSES] } }
  const orders: Prisma.SalesOrderWhereInput = { companyId: place.companyId, partyId: place.partyId, status: { not: 'CANCELLED' } }
  const goods: Prisma.SalesOrderLineWhereInput = { ...PRICED_LINE, takenOut: false, partyId: place.partyId, order: { is: orders } }
  const requestLines = await db.portalOrderRequestLine.findMany({ where: { partyId: place.partyId, removedAt: null, request: { is: requests } }, distinct: ['styleId', 'materialValueId'], select: { styleId: true, materialValueId: true } })
  const own = await db.salesOrder.findMany({ where: orders, select: { id: true, customerSeq: true, customerRef: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] })
  const orderStyles = await db.salesOrderLine.findMany({ where: goods, distinct: ['styleId'], select: { styleId: true } })
  const leathers = await db.salesOrderLineOption.findMany({ where: { ...MATERIAL_GROUP, partyId: place.partyId, line: { is: goods } }, distinct: ['valueId'], select: { valueId: true } })
  const styleIds = [...new Set([...requestLines.flatMap((line) => (line.styleId ? [line.styleId] : [])), ...orderStyles.map((line) => line.styleId)])]
  const valueIds = [...new Set([...requestLines.flatMap((line) => (line.materialValueId ? [line.materialValueId] : [])), ...leathers.map((option) => option.valueId)])]
  const styles = styleIds.length === 0 ? [] : await namedFor(db, await db.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: place.partyId }] }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] }), locale)
  const values = valueIds.length === 0 ? [] : await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME, orderBy: [{ name: 'asc' }, { id: 'asc' }] }).then((rows) => rows.map((row) => ({ id: row.id, name: leatherNameIn(row, locale) })))
  return {
    orders: own.map(priceOrderChoice),
    products: styles.map((style) => ({ value: style.id, label: style.name?.trim() ? `${style.code} · ${style.name.trim()}` : style.code })),
    materials: values.map((value) => ({ value: value.id, label: value.name })),
  }
}

/**
 * For BASE's Finance › Prices badge (owr-b-4 `platform/shell/prices-not-equal.ts officePricesNotEqualCount`): the office's count for a
 * person who holds pricelists.view AND the price grain; undefined (no badge, never a guessed 0) for anyone else.
 */
export async function officeNotEqualCountFor(caller: CommandCaller): Promise<number | undefined> {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') return undefined
  const actor = actorOf(context)
  if (!holds(actor, PRICE_LISTS_VIEW) || !holds(actor, 'money.price')) return undefined
  return caller.withClient(async (client) => notEqualCount(client, { door: 'office', actor }, await groupToday(client, serverClock.now())))
}

/** One built line of the scope by its order and line (for the writes' answers), or 404 in words. */
export async function builtLineOf(db: Reader, scope: PricesScope, today: GroupToday, orderId: string, lineId: string): Promise<{ order: BuiltOrder; line: BuiltLine }> {
  const built = await buildPriceOrders(db, scope, today)
  const order = built.find((entry) => entry.id === orderId)
  const line = order?.lines.find((entry) => entry.view.lineId === lineId)
  if (!order || !line) throw new NotFoundError(scope.door === 'portal' ? PRICES_WORDS.noOrder[scope.locale] : PRICES_WORDS.noOrder.en)
  return { order, line }
}

/** A typed own price: null takes it away; else 0 or more with at most 6 decimals, at most 999,999. */
export function ownPriceProblem(price: string | null | undefined, locale: 'it' | 'en'): ValidationError | null {
  if (price === null || price === undefined) return null
  if (!/^\d+(\.\d{1,6})?$/.test(price.trim()) || new Dec(price.trim()).greaterThan('999999')) return new ValidationError(AGREED_WORDS.price[locale], [{ path: 'body/price', message: AGREED_WORDS.price[locale] }])
  return null
}
