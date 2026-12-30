import { handStepOf, shownCountsOf, shownStepWhere, standingStepsOf } from './step-read' // N16: the step shown (the ONE read)
// N33: the filter bar.
import { SALES_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { asksOf, choiceOf, dayWhere, filterWhere, numberRange } from '../../../platform/list-filters/where'
import type { Prisma } from '@nexus/factory-db'
import { saidAlways, inWords, DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { BOARD_LANES, daysLate, OPEN_STATUSES, SALES_ORDER_STATUSES, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { customFilter } from '../../../platform/fields/registry' // B-TH-057 (SHEET-G05)
import { type OrderSortKey, type OrderSortTerm } from './sort' // B-TH-057 (SHEET-G15)
// B-CW-030: "Most urgent first" — the pure rule, planning's level type, the customer's Urgent marks of the view.
import type { PriorityLevel } from '@nexus/factory-domain/planning/backlog/rank'
import { orderUrgentIn } from './customer-urgency'
import { urgentOrderOf } from './sort'
import { ORDER_DEPOSIT_ONLY } from '../deposits/deposits'
import { assertMay, mayOn /* owr-s2-34 */, officeContextOf, seenOrdersWhere } from './access'
// owb-of1a (R20): a list adds the orders the designer is on (orders.view.own), ids in SQL before paging.
import { refFor, typedFor } from '../../brand-privacy/mask'
import { ownOrdersOf } from './on-the-order'
import { makeOrderInCommand } from './make'
// B-TH-017: what each row carries beside the order (picture, labels, Invoiced, the ids its doors open).
import { orderRowExtras } from './row-extras'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-ov3 (BLOCKS A16, A17)
// B-TH-058 / B-TH-059: the later columns, the view's facts in bulk, the customer's own urgency (read-only).
import type { InvoicedState } from '@nexus/factory-domain/sales/orders/invoiced'
import { customerUrgencyWhere, type CustomerUrgency } from './customer-urgency'
import { orderLaterColumns } from './later-columns'
import { atRiskWhere, invoicedByOrder, riskRulesOf } from './view-facts'
import { piecesOf } from './view-facts' // B-TH-244
// B-SA-021: the rider term and the rider-name search, only for a reader of measurements.
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { chainWhere } from '../mtm/profiles'
import { shippedNotInvoiced } from '@nexus/factory-domain/sales/orders/invoiced' // B-TH-244
import { officeOrder, recordAfter } from './moves'
// B-SA-070: the production columns, the `waiting=us` term and the `ids=` re-read (the customer's Work tab).
import { idsTermOf, orderProductionColumns, waitingUsWhere } from './production-columns'
// B-CW-002 / B-CW-003 (customer Work tab): the `phase` term and the board's counts by phase — one rule.
import { ORDER_PHASES, phaseCountsOf, type OrderPhase } from '@nexus/factory-domain/production-brand/stages'
import { phaseWhere } from './production-columns'
import type { SalesOrderPriorityLevel } from '@nexus/factory-domain/sales/orders-depth/rules' // B-CL-005
import { depositOpenFor, hearsAnyWaits, hearsWaitsOf } from './money-waits'
import { floorLateWhere, floorSaysOf, lateWhere, orderLateOf, type FloorSays } from './late'
import { asDay, dayOf, dayOrNull, LEFT } from './store'
import { officeWaitsReader, orderWaitsOf, waitingForTheYes, waitingForTheYesWhere, waitsOfKind } from './waits' // next round 2026-12-18 (B5, saysPaid)
import type { OrderView } from './views'
// B-OP-043 (order page N6, lines-derived): the orders a shipment carries.
import { orderIdsOfShipments, piecesByOrderOf, shipmentsOfOrdersWhere } from '../../shipping/shipments/orders-of'
import { orderSubjects } from '../portal-orders/store' // owr-s2-29: a row's subject by the portal rows' ONE rule
// owr-s2-34 (C-O10a): the department bar of "Where it is" — the orders sheet's and the portal's ONE rule, behind the sheet's production wall
import { orderDepartmentsIn } from '../portal-orders/departments'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
// B-CP-018 (customer page plan C2d): the price check's term and columns (the price grain only).
import type { PriceMatch } from '@nexus/factory-domain/sales/brand-prices/match'
import { orderPriceColumns, priceMatchWhere } from '../brand-prices/columns'
import { waitingForMeasuresOnly } from '../orders-depth/approval'
import { groupToday, onItsDay, type GroupToday } from '../../../core/today'

/** gh-s1-quote (D7): no SALES_ORDER number series — said with its path `numbering/SALES_ORDER`. */
const NO_ORDER_SERIES = saidAlways('The company has no active SALES_ORDER number series: an administrator adds one under Numbering, then the order can be made.', 'L’azienda non ha una numerazione attiva per gli ordini: un amministratore la aggiunge in Numerazione, poi l’ordine si può fare.')

/**
 * The office's sales orders (B-W1-25; SAL-200, SAL-204, SAL-206, SAL-214; A2 SCR-038 "Orders", SCR-039 "Order record"):
 * the list with its filters, the board's counts by state and the tiles (in W1 the board is these counts and saved rows:
 * the design's board view is W2a), the record, and the order of an accepted version made by the office when the
 * acceptance could not make it (no SALES_ORDER series then). The moves are ./moves.
 */

/** The day of each company, now: an order is late, at risk and "promised today" on the clock of its own company. */
const todayNow = (client: Reader): Promise<GroupToday> => groupToday(client, serverClock.now())

export async function getOrder(caller: CommandCaller, orderId: string): Promise<{ order: OrderView }> {
  // owr-s2-1 O16: the page read — a designer of the order's scope who is not on it reads "This order is with sales." (403, its issue).
  const order = await officeOrder(caller, orderId, ORDERS_VIEW, { page: true })
  return { order: await recordAfter(caller, order.id) }
}

// ---- the list, the board, the tiles ------------------------------------------------------------------------------------

export interface ListFilters {
  readonly status?: SalesOrderStatus | undefined
  /** Only orders not shipped yet (CONFIRMED, IN_PRODUCTION, READY, PARTLY_SHIPPED). */
  readonly open?: 'true' | 'false' | undefined
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
  /** The promise passed and the order is not shipped yet. */
  readonly late?: 'true' | 'false' | undefined
  /** The order needs a deposit and a request of it is still OPEN. */
  readonly deposit?: 'OPEN' | undefined
  /** B-W2b-323: a change waits for the customer to accept it. */
  readonly reaccept?: 'true' | 'false' | undefined
  readonly ours?: 'true' | 'false' | undefined
  readonly promiseFrom?: BusinessDate | undefined
  readonly promiseTo?: BusinessDate | undefined
  /** Number or customer reference, case-insensitive. B-TH-057: also the customer, a line's style code and the garment's label. */
  readonly q?: string | undefined
  /** B-TH-225: the label on the garment — a line's style of this brand party, or `own` (our own collection: no brand). */
  readonly brand?: string | undefined
  /** B-TH-057 (SHEET-G05): the custom fields' `cf` term (platform/fields filters), applied by the list as by its file. */
  readonly cf?: string | undefined
  // ── B-TH-058 / B-TH-059 (threads plan TH-4): the terms the overall view's doors open, each the list's own ──
  /** None / Part / All (the row's Invoiced, rule C8). */
  readonly invoiced?: InvoicedState | undefined
  /** The ORDER_LATE_RISK rule calls it at risk now (its company's threshold; the row's `atRisk`). */
  readonly atRisk?: 'true' | 'false' | undefined
  /** The customer's own mark, read-only (./customer-urgency). */
  readonly customerUrgency?: CustomerUrgency | undefined
  /** The order's currency (a money total per currency opens its own rows). */
  readonly currency?: string | undefined
  // ── end B-TH-058 / B-TH-059 ──
  /** B-TH-244: shipped goods no issued invoice bills yet (factory-domain sales/orders/invoiced shippedNotInvoiced). */
  readonly shippedNotInvoiced?: 'true' | 'false' | undefined
  /** B-SA-020: `mtm` — orders with a made-to-measure unit. */
  readonly kind?: 'mtm' | undefined
  /** B-SA-021: a rider's orders: a unit of any revision of that rider's garment profile (sales.measurements.view only). */
  readonly profile?: string | undefined
  /** B-SA-070: `us` — the keeper says the order waits on us, or a customer request on it is still OPEN ("Waiting on us"). */
  readonly waiting?: 'us' | undefined
  /** B-CP-018: the orders whose price check reads so (a price holder's term: 403 in words otherwise). */
  readonly priceMatch?: PriceMatch | undefined
  /** B-CW-002: the orders in one phase (factory-domain orderPhaseOf, as ./production-columns phaseWhere): the list, the totals and the file. */
  readonly phase?: OrderPhase | undefined
  // ── B-CL-005 (customers list): the door of a customer's "Top n" / "High n" — our own level (office only, never the portal's) ──
  /** The orders at this level of OUR priority (SalesOrder.priorityLevel): the list, the totals and the file. */
  readonly priority?: SalesOrderPriorityLevel | undefined
  // ── end B-CL-005 ──
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
}

export interface ListQuery extends ListFilters {
  /** Without `sort`: the last id read (newest first). With `sort`: the opaque cursor of the page before (sort key + id). */
  readonly cursor?: string | undefined
  readonly limit: number
  /** B-TH-057 (SHEET-G15): `customer`, `brand`, `promise`, `daysLate`, `ordered`; `-` in front: the other way round. */
  readonly sort?: OrderSortTerm | undefined
  /** B-TH-059: count each row's production progress (the Progress column is shown, or the file writes it). */
  readonly progress?: 'true' | 'false' | undefined
  /** B-SA-070: the production columns (stage, health, waiting on, held, supervisor mark, open requests and issues). */
  readonly production?: 'true' | 'false' | undefined
  /** B-SA-070: only these orders (≤ 50 ids, comma separated): the rows in view, read again. */
  readonly ids?: string | undefined
}


/** `open=true` and the board's `open`: the orders not shipped yet, by the facts (as Late). */
const openWhere: Prisma.SalesOrderWhereInput = { status: { in: [...OPEN_STATUSES] } }

// ── B-TH-057 (ORD-G07): the search reads the number, the customer PO, the customer (name, trade name, code), a line's style
// code and the label on the garment (a brand's name or code) — a label only of a party the reader's orders.view reaches, as
// the Brand cell names it (row-extras.ts), so a person limited to some customers never finds an order by a hidden label. ──
function searchWhere(context: OfficeContext, q: string): Prisma.SalesOrderWhereInput {
  const words = { contains: q, mode: 'insensitive' as const }
  const named: Prisma.PartyWhereInput = { OR: [{ legalName: words }, { tradeName: words }, { code: words }] }
  const reached = scopeWhere(actorOf(context), ORDERS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput
  return {
    OR: [
      { number: words },
      { customerRef: words },
      { party: named },
      { lines: { some: { style: { code: words } } } },
      { lines: { some: { style: { brandParty: { AND: [reached, named] } } } } },
      // B-SA-021: a made-to-measure unit's rider, only for a reader of measurements (over the rider's customer; never otherwise).
      ...(holds(actorOf(context), SALES_MEASUREMENTS_VIEW) ? [{ lines: { some: { kind: 'MADE_TO_MEASURE' as const, measurementProfile: { is: { AND: [scopeWhere(actorOf(context), SALES_MEASUREMENTS_VIEW, { party: 'partyId' }) as Prisma.MeasurementProfileWhereInput, { riderName: words }] } } } } }] : []),
    ],
  }
}
// ── end B-TH-057 ──

// B-TH-019: exported for the Customer switcher (./customers): the same scope and terms as the list.
// owb-of1a (R20): `own` = on-the-order.ts ownOrdersOf (the orders a designer is on); left out, the scope is orders.view's alone.
export function whereOf(context: OfficeContext, filters: ListFilters, today: GroupToday, own: { readonly salesOrderIds: readonly string[] } | null = null, /** For `late`: read before (./late floorSaysOf). */ floor: FloorSays = new Map()): Prisma.SalesOrderWhereInput {
  return {
    AND: [
      seenOrdersWhere(context, own),
      filters.status ? shownStepWhere([filters.status]) : {}, // N16: the step SHOWN (a standing hand step's, else the facts)
      filters.open === 'true' ? openWhere : {},
      filters.companyId ? { companyId: filters.companyId } : {},
      filters.partyId ? { partyId: filters.partyId } : {},
      filters.late === 'true' ? lateWhere(today, floor) : {},
      filters.deposit === 'OPEN' ? depositOpenFor(actorOf(context)) : {},
      // B-W2b-323 `reaccept`: read in viewWhere (./waits.ts waitingForTheYesWhere — the page's own ACCEPT rows, next round 2026-12-18 B5).
      filters.promiseFrom ? { promiseDate: { gte: asDay(filters.promiseFrom) } } : {},
      filters.promiseTo ? { promiseDate: { lte: asDay(filters.promiseTo) } } : {},
      filters.q ? searchWhere(context, filters.q) : {}, // B-TH-057 (ORD-G07)
      filters.brand ? labelWhere(context, filters.brand) : {}, // B-TH-225; N33: another's label keeps no order, as in the bar
      filters.currency ? { currency: filters.currency } : {}, // B-TH-058
      filters.customerUrgency ? customerUrgencyWhere(filters.customerUrgency) : {}, // B-TH-059 (agreement T10)
      filters.kind === 'mtm' ? MTM_WHERE : {}, // B-SA-020
      filters.waiting === 'us' ? waitingUsWhere : {}, // B-SA-070
      filters.phase ? phaseWhere(filters.phase) : {}, // B-CW-002
      filters.priority ? { priorityLevel: filters.priority } : {}, // B-CL-005
    ],
  }
}

// ── B-SA-020 (sales page plan N7, pick P12; 12-lists-board §4.1): one definition of a made-to-measure order ──
/** An order with a made-to-measure unit: the list, the board's counts and tiles, the switcher's counts, the totals and the file. */
const MTM_WHERE: Prisma.SalesOrderWhereInput = { lines: { some: { kind: 'MADE_TO_MEASURE', takenOut: false /* s2-lines-tabs */ } } }
// ── end B-SA-020 ──

// ── B-SA-021 (sales page plan N7, pick P12; 12-lists-board §4.2): the rider term ──
/** The refusal of the rider term to a person who does not read measurements (the riders are body data). */
export const RIDER_TERM_REFUSAL = saidAlways('You may not narrow orders by rider.', 'Non puoi cercare gli ordini per persona.')

/**
 * `profile=<id>`: the orders with a made-to-measure unit of ANY revision of that rider's garment profile — the chain the rider list
 * counts with (mtm/profiles.ts chainWhere: one customer, one rider name, one garment type). Only with sales.measurements.view (403 in
 * words); a profile the reader's measurements scope does not reach (another customer's rider, or none) keeps no row and counts
 * nothing — the same answer as a rider without orders, so nothing says another customer's rider exists.
 */
async function profileWhere(client: Reader, context: OfficeContext, profileId: string): Promise<Prisma.SalesOrderWhereInput> {
  const actor = actorOf(context)
  if (!holds(actor, SALES_MEASUREMENTS_VIEW)) throw new ForbiddenError(RIDER_TERM_REFUSAL)
  const profile = await client.measurementProfile.findFirst({ where: { AND: [scopeWhere(actor, SALES_MEASUREMENTS_VIEW, { party: 'partyId' }) as Prisma.MeasurementProfileWhereInput, { id: profileId }] }, select: { partyId: true, riderName: true, garmentType: true } })
  if (!profile) return { id: { in: [] } }
  return { lines: { some: { kind: 'MADE_TO_MEASURE', takenOut: false /* s2-lines-tabs */, measurementProfile: { is: chainWhere(profile) } } } }
}
// ── end B-SA-021 ──

type DepositState = 'NOT_NEEDED' | 'MISSING' | 'OPEN' | 'PAID' | 'WAIVED'

// ── B-TH-057 (SHEET-G05, SHEET-G15) ─────────────────────────────────────────────────────────────────────────────────────
type Reader = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]

/**
 * The `cf` term as a filter on the orders (platform/fields registry customFilter, the one the export wrapper applies): the
 * records its clauses keep, less those a "has none" clause drops; no term: every order. A clause on a field the person does
 * not see is refused (400 at query/cf), never dropped — the screen holds what the file holds.
 */
async function customWhere(client: Reader, context: OfficeContext, cf: string | undefined): Promise<Prisma.SalesOrderWhereInput> {
  const match = await customFilter(client as unknown as Prisma.TransactionClient, 'SalesOrder', cf, actorOf(context))
  if (!match) return {}
  return { AND: [match.include ? { id: { in: [...match.include] } } : {}, match.exclude.size > 0 ? { id: { notIn: [...match.exclude] } } : {}] }
}

// ── N33 ──
/** The orders with a style of this label: named only to who may read it, as the Brand cell names it (row-extras.ts); another's label keeps no order. s2-lines-tabs: never by a line an order change took out, here and in the bar's product and site (the cells leave it out too). */
const labelWhere = (context: OfficeContext, brand: string): Prisma.SalesOrderWhereInput =>
  brand === 'own'
    ? { lines: { some: { takenOut: false, style: { brandPartyId: null } } } }
    : { OR: [{ partyId: brand, lines: { some: { takenOut: false, style: { brandPartyId: brand } } } }, { lines: { some: { takenOut: false, style: { brandParty: { AND: [scopeWhere(actorOf(context), ORDERS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput, { id: brand }] } } } } }] }

/** The filter bar (`f`): "late" is the list's own late (not shipped yet); a site is one of its lines' or of its work orders', as the Site cell says. */
export function barWhere(context: OfficeContext, f: string | undefined, today: GroupToday, floor: FloorSays = new Map()): Prisma.SalesOrderWhereInput {
  const asks = asksOf(actorOf(context), SALES_ORDER_FILTERS, f)
  if (choiceOf(asks, 'brand')?.some((brand) => brand !== 'own' && !isUuid(brand))) throw new ValidationError('A filter of this list is not valid.', [{ path: 'query/f', message: 'brand: expected ids, or own.' }], 'Un filtro di questo elenco non è valido.')
  return filterWhere<typeof SALES_ORDER_FILTERS, Prisma.SalesOrderWhereInput>(SALES_ORDER_FILTERS, asks, {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    status: ({ values }) => shownStepWhere(values as readonly SalesOrderStatus[]), // N16: the step SHOWN, as the list's own status
    brand: ({ values }) => ({ OR: values.map((brand) => labelWhere(context, brand)) }),
    product: ({ values }) => ({ lines: { some: { takenOut: false, styleId: { in: [...values] } } } }),
    promised: (ask) => onItsDay(today, (day) => dayWhere<Prisma.SalesOrderWhereInput>(ask, { today: day, column: (promiseDate) => ({ promiseDate }), open: { status: { in: [...OPEN_STATUSES] } }, late: floorLateWhere(floor) })),
    ordered: (ask) => onItsDay(today, (day) => dayWhere<Prisma.SalesOrderWhereInput>(ask, { today: day, column: (orderDate) => (orderDate ? { orderDate } : NO_ORDER) })),
    site: ({ values }) => ({ lines: { some: { takenOut: false, OR: [{ siteId: { in: [...values] } }, { workOrderSizes: { some: { workOrder: { siteId: { in: [...values] }, kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' } } } } }] } } }),
    priority: ({ values }) => ({ priorityLevel: { in: [...values] as SalesOrderPriorityLevel[] } }),
    net: (ask) => ({ netAmount: numberRange(ask) }),
  })
}
const NO_ORDER: Prisma.SalesOrderWhereInput = { id: { in: [] } }
// ── end N33 ──

// ── B-TH-058 / B-TH-059 ──
/**
 * The whole filter of a view: the list's terms (whereOf), the custom field filter (`cf`), the ORDER_LATE_RISK reading
 * (`atRisk=true`) and the Invoiced state (`invoiced`: computed per order by rule C8 over the orders the other terms keep, an
 * order without lines being None). The list, the board's counts, the overall view's totals (./summary) and the file all read
 * this one filter, so a total opens exactly the rows it counts.
 */
export async function viewWhere(client: Reader, context: OfficeContext, filters: ListFilters, today: GroupToday): Promise<Prisma.SalesOrderWhereInput> {
  const floor = filters.late === 'true' || filters.f?.includes('late') ? await floorSaysOf(client) : new Map<string, number>()
  const own = whereOf(context, filters, today, await ownOrdersOf(client, context), floor) // owb-of1a (R20)
  const terms: Prisma.SalesOrderWhereInput = {
    AND: [
      own,
      filters.ours === 'true' ? { AND: [{ status: 'PENDING_APPROVAL' }, { id: { notIn: await waitingForMeasuresOnly(client, own) } }] } : {},
      filters.reaccept === 'true' ? await waitingForTheYesWhere(client, own) : {}, // next round 2026-12-18 (B5): the page's own ACCEPT rows
      await customWhere(client, context, filters.cf),
      filters.atRisk === 'true' ? atRiskWhere(await riskRulesOf(client), today) : {},
      filters.profile ? await profileWhere(client, context, filters.profile) : {}, // B-SA-021
      barWhere(context, filters.f, today, floor), // N33
    ],
  }
  // ── B-CP-018: the price check term narrows the terms' own orders (403 in words without the price grain; ≤ 2 000 checked) ──
  const base = filters.priceMatch ? await priceMatchWhere(client, actorOf(context), terms, filters.priceMatch) : terms
  // ── end B-CP-018 ──
  // B-TH-244: + shipped goods not invoiced yet (the Orders sheet's built-in view "Shipped, not invoiced").
  const uninvoiced = filters.shippedNotInvoiced === 'true'
  if (!filters.invoiced && !uninvoiced) return base
  const states = await invoicedByOrder(client, base)
  const pieces = uninvoiced ? await piecesOf(client, base) : null
  const ids = (await client.salesOrder.findMany({ where: base, select: { id: true } })).map((row) => row.id)
  const kept = ids.filter((id) => (!filters.invoiced || (states.get(id)?.state ?? 'NONE') === filters.invoiced) && (!pieces || shippedNotInvoiced(pieces.get(id)?.shipped ?? 0, states.get(id))))
  return { AND: [base, { id: { in: kept } }] }
}
// ── end B-TH-058 / B-TH-059 ──

const collator = new Intl.Collator('it', { sensitivity: 'base', numeric: true })
/** A sort key: a group (a value, a label of our own collection, a hidden label, nothing to sort by) and the value inside it. */
type SortKey = readonly [group: number, value: string | number | null]
/** The groups after the values stay last whichever way the sort runs (no promise, no lateness, no label). */
const LAST_GROUP = 3

function compareKeys(a: SortKey, b: SortKey, desc: boolean): number {
  const lastA = a[0] === LAST_GROUP
  const lastB = b[0] === LAST_GROUP
  if (lastA !== lastB) return lastA ? 1 : -1
  const way = desc ? -1 : 1
  if (a[0] !== b[0]) return (a[0] - b[0]) * way
  const [x, y] = [a[1], b[1]]
  if (x === y) return 0
  if (x === null || y === null) return x === null ? 1 : -1
  return (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))) * way
}

interface SortCursor {
  readonly s: OrderSortTerm
  readonly k: SortKey
  readonly i: string
}
const cursorOf = (cursor: SortCursor): string => Buffer.from(JSON.stringify(cursor)).toString('base64url')
function readCursor(text: string, sort: OrderSortTerm): SortCursor {
  try {
    const cursor = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<SortCursor>
    if (cursor.s === sort && typeof cursor.i === 'string' && isUuid(cursor.i) && Array.isArray(cursor.k) && cursor.k.length === 2 && typeof cursor.k[0] === 'number') return cursor as SortCursor
  } catch {
    // said below
  }
  throw new ValidationError('This page belongs to another sort: read the list from its start again.', [{ path: 'query/cursor', ...inWords('The cursor of a page of this sort.', 'La pagina di questo ordinamento.') }], 'Questa pagina è di un altro ordinamento: rileggi l’elenco dall’inizio.')
}

/**
 * One page of the orders in a server sort (SHEET-G15): every order the terms keep is read once with only what its key needs,
 * sorted here by its key and then its id (the same way round), and the page starts after the cursor's key and id — a row
 * added or moved meanwhile never repeats nor hides a row already read. The keys:
 *   customer  the customer's name;      ordered  the order date;      promise  the promise (none: last);
 *   daysLate  its days late (./late: over the promise, or what the floor says; on time 0, shipped or no promise: last);
 *   brand     the first label the Brand cell names (row-extras.ts): a label's name the reader may see, then our own collection,
 *             then a label the reader may not see whose it is (all alike: its name never orders a row), then no line (last).
 *   urgent    B-CW-030 "Most urgent first" (./sort urgentOrderOf): the orders production still has to do with by our level, our
 *             number, the promise and the customer's own Urgent places (the brand-slot pass), then the orders that left, newest
 *             first (last whichever way the sort runs). Its key is a PLACE in that order, not a value: the next page starts after
 *             the cursor's row where it stands NOW (only when that row left the view: after the cursor's place). An order moved
 *             between two pages may show twice or wait for the next full read — the sheet's "N updates · Show" reads it again.
 */
async function sortedPage(client: Reader, context: OfficeContext, where: Prisma.SalesOrderWhereInput, query: ListQuery & { readonly sort: OrderSortTerm }, today: GroupToday): Promise<{ ids: string[]; nextCursor: string | null }> {
  const sort = query.sort
  const desc = sort.startsWith('-')
  const key = (desc ? sort.slice(1) : sort) as OrderSortKey
  // B-CW-030: + the number, our priority and level, the customer's code (four small columns: what the key `urgent` reads).
  const rows = await client.salesOrder.findMany({ where, select: { id: true, companyId: true, partyId: true, status: true, orderDate: true, promiseDate: true, number: true, priority: true, priorityLevel: true, party: { select: { legalName: true, code: true } } } })
  const actor = actorOf(context)
  const floor = key === 'daysLate' ? await floorSaysOf(client) : new Map<string, number>()
  // The brand sort's facts: each order's lines in their order with their style's label, and the labels' names.
  const linesOf = new Map<string, (string | null)[]>()
  if (key === 'brand' && rows.length > 0) {
    const lines = await client.salesOrderLine.findMany({ where: { takenOut: false, orderId: { in: rows.map((row) => row.id) } }, select: { orderId: true, style: { select: { brandPartyId: true } } }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] })
    for (const line of lines) linesOf.set(line.orderId, [...(linesOf.get(line.orderId) ?? []), line.style.brandPartyId])
  }
  const labels = [...new Set([...linesOf.values()].flat().filter((party): party is string => party !== null))]
  const labelNames = new Map(labels.length > 0 ? (await client.party.findMany({ where: { id: { in: labels } }, select: { id: true, legalName: true } })).map((party) => [party.id, party.legalName]) : [])
  // ── B-CW-030: each order's place under "Most urgent first" — ONE more read, only for this key: the customer's Urgent marks
  // that count inside the view (the reader's own where: nothing of an order outside it is read) ──
  const urgentKeys = new Map<string, SortKey>()
  if (key === 'urgent' && rows.length > 0) {
    const marks = await orderUrgentIn(client, where)
    const order = urgentOrderOf(
      rows.map((row) => ({ id: row.id, number: row.number, status: row.status as SalesOrderStatus, orderDate: dayOf(row.orderDate), promise: dayOrNull(row.promiseDate), priority: row.priority, priorityLevel: row.priorityLevel as PriorityLevel, customerCode: row.party.code })),
      marks,
    )
    order.open.forEach((id, place) => urgentKeys.set(id, [0, place]))
    order.left.forEach((id, place) => urgentKeys.set(id, [LAST_GROUP, place]))
  }
  // ── end B-CW-030 ──
  const keyOf = (row: (typeof rows)[number]): SortKey => {
    if (key === 'urgent') return urgentKeys.get(row.id) ?? [LAST_GROUP, null] // B-CW-030
    if (key === 'customer') return [0, row.party.legalName]
    if (key === 'ordered') return [0, dayOf(row.orderDate)]
    const promise = dayOrNull(row.promiseDate)
    if (key === 'promise') return promise === null ? [LAST_GROUP, null] : [0, promise]
    if (key === 'daysLate') {
      const day = today.of(row.companyId)
      const days = daysLate(row.status as SalesOrderStatus, promise, day)
      const late = orderLateOf({ id: row.id, status: row.status as SalesOrderStatus, promiseDate: promise }, day, floor)
      return late ? [0, late.days] : days === null ? [LAST_GROUP, null] : [0, 0]
    }
    const own = linesOf.get(row.id) ?? []
    if (own.length === 0) return [LAST_GROUP, null]
    const names = own.flatMap((party) => (party && (party === row.partyId || can(actor, ORDERS_VIEW, { partyId: party })) ? [labelNames.get(party) ?? ''] : []))
    if (names.length > 0) return [0, [...names].sort(collator.compare)[0]!]
    if (own.includes(null)) return [1, null]
    return [2, null]
  }
  const keyed = rows.map((row) => ({ id: row.id, key: keyOf(row) }))
  const compare = (a: { id: string; key: SortKey }, b: { id: string; key: SortKey }): number => compareKeys(a.key, b.key, desc) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) * (desc ? -1 : 1)
  keyed.sort(compare)
  const after = query.cursor ? readCursor(query.cursor, sort) : null
  // B-CW-030: a place is not a value — for `urgent` the page starts after the cursor's row where it stands now.
  const at = after && key === 'urgent' ? keyed.findIndex((row) => row.id === after.i) : -1
  const start = !after ? 0 : at >= 0 ? at + 1 : keyed.findIndex((row) => compare(row, { id: after.i, key: after.k }) > 0)
  const page = start < 0 ? [] : keyed.slice(start, start + query.limit)
  const more = start >= 0 && keyed.length > start + query.limit
  return { ids: page.map((row) => row.id), nextCursor: more ? cursorOf({ s: sort, k: page.at(-1)!.key, i: page.at(-1)!.id }) : null }
}
// ── end B-TH-057 ──

/** The orders the caller may see (its companies and parties), newest first, with SCR-038's columns. */
// B-TH-057: + the `cf` term, and a server sort (`sort`) with its own cursor.
export async function listOrders(caller: CommandCaller, query: ListQuery) {
  const context = officeContextOf(caller)
  if (!query.sort && query.cursor !== undefined && !isUuid(query.cursor)) throw new ValidationError('This page belongs to a sorted list: read the list from its start again.', [{ path: 'query/cursor', ...inWords('The last id read.', 'L’ultima riga letta.') }], 'Questa pagina è di un elenco ordinato: rileggi l’elenco dall’inizio.')
  const only = query.ids !== undefined ? idsTermOf(query.ids) : null // B-SA-070
  return caller.withClient(async (client) => {
    const today = await todayNow(client)
    const viewed = await viewWhere(client, context, query, today) // B-TH-058 / B-TH-059: the view's one filter
    const scoped: Prisma.SalesOrderWhereInput = only ? { AND: [viewed, { id: { in: only } }] } : viewed // B-SA-070: the rows in view
    // B-TH-059: + the office's priority and the order note (the later columns).
    const select = { id: true, number: true, companyId: true, partyId: true, customerRef: true, customerSeq: true /* B-SA-070b */, status: true, orderDate: true, requestedDate: true, promiseDate: true, currency: true, netAmount: true, grossAmount: true, depositRequired: true, quoteVersionId: true, version: true, updatedAt: true, priority: true, priorityLevel: true, urgentReason: true, internalNote: true, reapprovalNeededAt: true /* B-CW-011 */, floorRestricted: true /* owr-s2-34 */ } as const
    let page: Prisma.SalesOrderGetPayload<{ select: typeof select }>[]
    let nextCursor: string | null
    if (query.sort) {
      const sorted = await sortedPage(client, context, scoped, { ...query, sort: query.sort }, today)
      const found = sorted.ids.length > 0 ? await client.salesOrder.findMany({ where: { AND: [scoped, { id: { in: sorted.ids } }] }, select }) : []
      const byId = new Map(found.map((row) => [row.id, row]))
      page = sorted.ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
      nextCursor = sorted.nextCursor
    } else {
      const rows = await client.salesOrder.findMany({ where: { AND: [scoped, query.cursor ? { id: { lt: query.cursor } } : {}] }, orderBy: { id: 'desc' }, take: query.limit + 1, select })
      page = rows.slice(0, query.limit)
      nextCursor = rows.length > query.limit ? page[page.length - 1]!.id : null
    }
    const ids = page.map((row) => row.id)
    const lines = ids.length > 0 ? await client.salesOrderLine.groupBy({ by: ['orderId'], where: { takenOut: false, orderId: { in: ids } }, _sum: { quantity: true }, _count: { _all: true } }) : []
    // B-TH-017: + the request's id (its deposit invoice) and every shipment (their delivery notes).
    const deposits = ids.length > 0 ? await client.depositRequest.findMany({ where: { orderId: { in: ids }, ...ORDER_DEPOSIT_ONLY }, select: { id: true, orderId: true, status: true, dueDate: true }, orderBy: { dueDate: 'asc' } }) : []
    // B-OP-043 (order page N6, lines-derived): the orders' shipments — made for them or carrying their garments — each with the
    // page's orders it carries; an order's shipped pieces are its own lines' (a shared shipment counts on each order).
    const shipmentRows = ids.length > 0 ? await client.shipment.findMany({ where: shipmentsOfOrdersWhere(ids), select: { id: true, salesOrderId: true, status: true } }) : []
    const carried = await orderIdsOfShipments(client, shipmentRows)
    const allShipments = shipmentRows.map((row) => ({ ...row, salesOrderIds: (carried.get(row.id) ?? [row.salesOrderId]).filter((orderId) => ids.includes(orderId)) }))
    const shipments = allShipments.filter((row) => (LEFT as readonly string[]).includes(row.status))
    const shippedPieces = await piecesByOrderOf(client, shipments.map((row) => row.id), ids)
    const versionIds = page.flatMap((row) => (row.quoteVersionId ? [row.quoteVersionId] : []))
    const versions = versionIds.length > 0 ? await client.quoteVersion.findMany({ where: { id: { in: versionIds } }, select: { id: true, quoteId: true, revision: true } }) : []
    const quotes = versions.length > 0 ? await client.quote.findMany({ where: { id: { in: [...new Set(versions.map((row) => row.quoteId))] } }, select: { id: true, number: true } }) : []
    const parties = new Map((await client.party.findMany({ where: { id: { in: [...new Set(page.map((row) => row.partyId))] } }, select: { id: true, legalName: true } })).map((row) => [row.id, row.legalName]))
    // B-TH-017
    const extras = await orderRowExtras(
      client,
      actorOf(context),
      page.map((row) => {
        const version = versions.find((entry) => entry.id === row.quoteVersionId)
        return { id: row.id, companyId: row.companyId, partyId: row.partyId, quote: version ? { id: version.quoteId, versionId: version.id } : null, status: row.status /* B-SA-012 */ }
      }),
      deposits,
      allShipments,
    )
    const shippedOf = new Map<string, number>()
    for (const [orderId, pieces] of shippedPieces) shippedOf.set(orderId, pieces) // B-OP-043
    // B-TH-059: the later columns (open pieces, progress when asked, paid and balance, sites, note, priority, at risk, customer urgency).
    const later = await orderLaterColumns(
      client,
      actorOf(context),
      page.map((row) => ({ id: row.id, companyId: row.companyId, status: row.status, promiseDate: dayOrNull(row.promiseDate), grossAmount: row.grossAmount, priority: row.priority, priorityLevel: row.priorityLevel, urgentReason: row.urgentReason, internalNote: row.internalNote })),
      shippedOf,
      { today, progress: query.progress === 'true' },
    )
    // B-SA-070: the production columns, only when asked (the Work tab, or the file).
    const production = query.production === 'true' ? await orderProductionColumns(client, actorOf(context), context.actorId, page, today) : null
    // B-CP-018: the price check of each row, only for a price holder (null otherwise: the fields stay absent).
    const prices = await orderPriceColumns(client, actorOf(context), ids)
    // owr-s2-29 (C-O10a): each row's subject, from the customer's order it was confirmed from (the page's own ids: one query).
    const subjects = await orderSubjects(client, ids)
    // owr-s2-34 (look round 5, C-O10a; prototype rec.js ordersGrid "Where it is": the chip, then ui.js deptBar): with the production
    // columns, each row's department bar — orderDepartmentsIn, the ONE rule of the orders sheet (orders/sheet.ts) and the portal, for the
    // rows whose production the reader may read (the sheet's wall: orders.view or workorders.view over the row); every other row null.
    const seesProduction = (row: { readonly companyId: string; readonly partyId: string }) => mayOn(context, ORDERS_VIEW, row) || mayOn(context, WORKORDERS_VIEW, row)
    const departments = query.production === 'true' ? await orderDepartmentsIn(client, page.filter(seesProduction).map((row) => ({ id: row.id, partyId: row.partyId, status: row.status })), serverClock.now()) : null
    // N16 (owner round 2026-12-17): the step set by hand of each row while it stands (the export's Status says the step shown).
    const standing = await standingStepsOf(client, ids)
    const reaccepting = await waitingForTheYes(client, page) // next round 2026-12-18 (B5)
    const floor = await floorSaysOf(client, ids)
    return {
      orders: page.map((row) => {
        const own = deposits.filter((deposit) => deposit.orderId === row.id && deposit.status !== 'CANCELLED')
        const open = own.find((deposit) => deposit.status === 'OPEN')
        const state: DepositState = !row.depositRequired ? 'NOT_NEEDED' : open ? 'OPEN' : own.some((deposit) => deposit.status === 'PAID') ? 'PAID' : own.some((deposit) => deposit.status === 'WAIVED') ? 'WAIVED' : 'MISSING'
        const version = versions.find((entry) => entry.id === row.quoteVersionId)
        const quote = version ? quotes.find((entry) => entry.id === version.quoteId) : undefined
        const count = lines.find((entry) => entry.orderId === row.id)
        const promiseDate = dayOrNull(row.promiseDate)
        return {
          id: row.id,
          number: row.number,
          companyId: row.companyId,
          partyId: row.partyId,
          partyName: parties.get(row.partyId) ?? '',
          customerRef: refFor(actorOf(context), row, row.customerRef),
          customerSeq: row.customerSeq ?? null, // B-SA-070b
          subject: typedFor(actorOf(context), row, subjects.get(row.id)?.subject ?? null), // owr-s2-29
          status: row.status,
          stepByHand: ((hand) => (hand ? { step: hand } : null))(handStepOf(row.status, standing.get(row.id))), // N16: the step shown, set by hand
          // B-CW-012: + an EXTRA deposit still open on an order that needs none (money to collect, never a production gate: the
          // state stays NOT_NEEDED). A due day only, never an amount.
          // Null: this person does not hear that an order waits for money (./money-waits).
          deposit: hearsWaitsOf(actorOf(context), row) ? { state, dueDate: open ? dayOf(open.dueDate) : null, extraOpenDue: !row.depositRequired && open ? dayOf(open.dueDate) : null } : null,
          // B-CW-011: a change waits for the customer's new yes (the `reaccept` term's own rule: next round 2026-12-18 B5, waitingForTheYes).
          reaccept: reaccepting.has(row.id),
          lineCount: count?._count._all ?? 0,
          units: count?._sum.quantity ?? 0,
          shippedUnits: shippedOf.get(row.id) ?? 0,
          orderDate: dayOf(row.orderDate),
          requestedDate: dayOrNull(row.requestedDate),
          promiseDate,
          daysLate: daysLate(row.status, promiseDate, today.of(row.companyId)),
          late: orderLateOf({ id: row.id, status: row.status, promiseDate }, today.of(row.companyId), floor),
          currency: row.currency,
          netAmount: asMoney('price', row.netAmount),
          grossAmount: asMoney('price', row.grossAmount),
          quote: quote && version ? { id: quote.id, number: quote.number, versionId: version.id, revision: version.revision } : null,
          version: row.version,
          updatedAt: toUtcIso(row.updatedAt),
          // B-TH-017
          ...extras.get(row.id)!,
          // B-TH-059
          ...later.get(row.id)!,
          // B-SA-070
          ...(production ? { production: production.get(row.id)! } : {}),
          // owr-s2-34 (C-O10a): restricted on the floor (the Urgency column's "Restricted"); the department bar with the production columns.
          restricted: row.floorRestricted,
          ...(departments ? { departments: departments.get(row.id) ?? null } : {}),
          // B-CP-018
          ...(prices?.get(row.id) ?? {}),
        }
      }),
      nextCursor, // B-TH-057
    }
  })
}

/** The tiles (the design's saved-filter tiles): each count is the list's total under its filter. */
// B-W2b-323: + waitingForCustomer. B-SA-012: + waitingForApproval (second place: the board's first lane).
const TILES = ['late', 'waitingForApproval', 'waitingForDeposit', 'inProduction', 'readyToShip', 'waitingForCustomer'] as const

/**
 * The board (SAL-214; W1: the state counts as tiles and lanes, the drag-free board view is W2a): the count of every
 * state under the list's filters (scope, company, party, promise range, search), the board's lanes, and the tiles with
 * the filter each stands for.
 *
 * N16 (owner round 2026-12-17): a state is the step SHOWN (a standing hand step's, else the facts) in the counts, the tiles and the phases,
 * as the list's `status` and `phase` terms keep their rows. Late, and `open` (the orders not shipped yet, what Late is a part of), keep
 * following the facts, as the list's `late` and `open` terms do.
 */
export async function orderBoard(caller: CommandCaller, filters: Pick<ListFilters, 'f' /* N33 */ | 'companyId' | 'partyId' | 'promiseFrom' | 'promiseTo' | 'q' | 'brand' /* B-TH-225 */ | 'cf' /* B-TH-057 */ | 'invoiced' | 'atRisk' | 'customerUrgency' | 'currency' /* B-TH-058 / B-TH-059 */ | 'shippedNotInvoiced' /* B-TH-244 */ | 'kind' /* B-SA-020 */ | 'profile' /* B-SA-021 */ | 'waiting' /* B-SA-070 */>) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const today = await todayNow(client)
    // B-TH-057 (SHEET-G05): the counts follow the custom field filter as the rows do.
    // B-TH-058 / B-TH-059: and every other term of the view (Invoiced, At risk, customer urgency, currency).
    const base = await viewWhere(client, context, filters, today)
    const shown = await shownCountsOf(client, base) // N16
    const countOf = (status: SalesOrderStatus) => shown[status] ?? 0
    const open = await client.salesOrder.count({ where: { AND: [base, openWhere] } }) // N16: no longer the sum of the open states (those are shown steps)
    const late = await client.salesOrder.count({ where: { AND: [base, lateWhere(today, await floorSaysOf(client))] } })
    const deposit = await client.salesOrder.count({ where: { AND: [base, depositOpenFor(actorOf(context))] } })
    // B-W2b-323; next round 2026-12-18 (B5): the orders whose page has an ACCEPT row (base already holds the `reaccept` term when asked).
    const reaccept = await client.salesOrder.count({ where: { AND: [base, await waitingForTheYesWhere(client, base)] } })
    // ── B-CW-003: the seven phases' counts (the counts by status above + ONE count of the started orders, through the one rule
    // phaseCountsOf) and the exact why inside "Not sent": waiting for a yes (the status count). owr-s2-f15dep (the Owner's word
    // 2026-12-03): an open deposit is never a why — production does not wait for it (the tile `waitingForDeposit` stays: money) ──
    const started = await client.salesOrder.count({ where: { AND: [base, phaseWhere('IN_PRODUCTION')] } })
    const phases = phaseCountsOf(shown, started)
    // Waiting for OUR yes: an order that waits for more of the customer's measures counts with "waits for the customer".
    const oursToSay = Math.max(0, countOf('PENDING_APPROVAL') - (await waitingForMeasuresOnly(client, base)).length)
    // ── end B-CW-003 ──
    // owr-s2-32 step 3b (look r3b / C-O9; prototype rec.js:59 the Money tab's count "The customer says it paid"): the customer's "I paid"
    // notices on the orders under the view — ONE count, never an amount (as the sheet's row count paymentNotices). Next round 2026-12-18 (PR-2's
    // leftover): the PAYMENT_NOTICE rows of the order page (orderWaitsOf: an OPEN notice, or a RECORDED one whose step is still asked), money-
    // gated as they are — 0 to a reader without the price right over the order.
    const noticed = await client.salesOrder.findMany({ where: { AND: [base, { paymentNotices: { some: { state: { in: ['OPEN', 'RECORDED'] } } } }] }, select: { id: true } })
    const noticeWaits = await orderWaitsOf(client, officeWaitsReader(context), { orderIds: noticed.map((row) => row.id) })
    const saysPaid = noticed.reduce((sum, row) => sum + waitsOfKind(noticeWaits.get(row.id), 'PAYMENT_NOTICE'), 0)
    const counts: Record<(typeof TILES)[number], { count: number; filter: Record<string, string> }> = {
      late: { count: late, filter: { late: 'true' } },
      waitingForApproval: { count: oursToSay, filter: { status: 'PENDING_APPROVAL', ours: 'true' } }, // B-SA-012; less those that wait for the customer's measures
      waitingForDeposit: { count: deposit, filter: { deposit: 'OPEN' } },
      inProduction: { count: countOf('IN_PRODUCTION'), filter: { status: 'IN_PRODUCTION' } },
      readyToShip: { count: countOf('READY'), filter: { status: 'READY' } },
      waitingForCustomer: { count: reaccept, filter: { reaccept: 'true' } }, // B-W2b-323
    }
    return {
      byStatus: SALES_ORDER_STATUSES.map((status) => ({ status, count: countOf(status) })),
      // B-CW-003: the seven phases in order (0 is sent as 0); they add up to the sum of byStatus.
      byPhase: ORDER_PHASES.map((phase) => ({ phase, count: phases[phase] })),
      notSent: { waitsForYes: oursToSay },
      lanes: [...BOARD_LANES],
      // Who hears of no open deposit gets no count of them, not even 0.
      tiles: TILES.filter((key) => key !== 'waitingForDeposit' || hearsAnyWaits(actorOf(context))).map((key) => ({ key, ...counts[key] })),
      open, // N16
      saysPaid, // owr-s2-32 step 3b
      asOf: toUtcIso(serverClock.now()),
    }
  })
}

// ---- the order of an accepted version, by the office ------------------------------------------------------------------

/**
 * orders.manage: the order of an accepted quote version, when the acceptance could not make it (its company had no
 * active SALES_ORDER series then): 201 with the new order, 200 with the one that exists. The version's row is locked
 * first, as the acceptance's own step does, so the two never make two orders.
 */
export async function makeOrder(caller: CommandCaller, body: { readonly quoteVersionId: string; readonly customerRef?: string | null | undefined; readonly override?: OverrideInput | undefined }, idempotencyKey?: string): Promise<{ created: boolean; order: OrderView }> {
  const context = officeContextOf(caller)
  const scope = isUuid(body.quoteVersionId)
    ? await caller.withClient(async (client) => {
        const version = await client.quoteVersion.findUnique({ where: { id: body.quoteVersionId }, select: { quoteId: true } })
        return version ? client.quote.findUnique({ where: { id: version.quoteId }, select: { companyId: true, partyId: true } }) : null
      })
    : null
  assertMay(context, ORDERS_MANAGE, scope, 'Quote version')
  const { result } = await command(caller, { name: 'orders.make', idempotencyKey, input: body }, async (tools) => {
    const locked = await tools.tx.$queryRaw<{ id: string }[]>`SELECT id FROM "QuoteVersion" WHERE id = ${body.quoteVersionId}::uuid FOR UPDATE`
    if (locked.length === 0) throw new NotFoundError('Quote version not found.')
    // B-W2b-290 / owr-s2-ov3 (BLOCKS A16, A17): the customer on hold for the company and its PO number missing where its terms require
    // one are the kit's warnings here — ONE 409 naming both, passed with the body's reason (makeOrderInCommand's `office`).
    const made = await makeOrderInCommand(tools, body.quoteVersionId, body.customerRef, { override: body.override })
    // gh-s1-quote (glitch hunt 12-07, D7): the refusal names its path, so the quote page says the real reason (no number series) and where
    // to fix it, never "the quote is in a state that does not allow this".
    if (!made.order) throw new DomainError('conflict', NO_ORDER_SERIES, [{ path: 'numbering/SALES_ORDER', message: NO_ORDER_SERIES }])
    if (!made.created) tools.audit({ action: 'orders.make', recordType: 'SalesOrder', recordId: made.order.id, companyId: scope!.companyId, after: { existing: true, linkedDepositRequestIds: made.linkedDepositRequestIds } })
    return { created: made.created, orderId: made.order.id }
  })
  return { created: result.created, order: await recordAfter(caller, result.orderId) }
}
