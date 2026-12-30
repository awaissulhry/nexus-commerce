import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, reachesEveryParty, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDayStart, toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { lineAmount } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { compareRequests, kindOfPath, needWeekOf, requestTiles, type RequestKind, type RequestStatus } from '@nexus/factory-domain/purchasing/requests/requests'
import { rankedSources } from '@nexus/factory-domain/purchasing/sources/sources'
import { requestStatusesOf } from '@nexus/factory-domain/purchasing/ask-to-buy/ask-to-buy'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officeContextOf, quantityText, seesCost, type Reader } from '../store'
import { coverView } from '../../planning/readiness/cover-contract'
import { activeSourcesOf } from '../supplier-items/store'
import { askedRaws, buildRequests, latestRuns, planRaws, planWhy, reorderRaws, type Built } from './build'
import { askedWall, assertEveryPartyAt } from '../plan-wall' // gh-c WS-PU-1
import { TO_BUY } from './listed'
// N33: the filter bar above the queue.
import { REQUEST_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'
import { groupToday, testOnItsDay, type GroupToday } from '../../../core/today'

/**
 * The buyer's queue (B-W2a-10; SCM-034; design purchasing.requests "To handle" tiles, "Requests", the Request detail):
 * every open need of the sites the caller reaches, from the sites' latest plans and their reorder rules, built by ./build
 * (one rule for the queue, the pop-up and the conversion). purchasing.view; a request with a supplier is seen when the
 * caller reaches that supplier too (as its purchase orders). Prices and values only with the cost grain. B-W2b-332: the
 * requests asked in the office are the kind ASKED (who asked, why, the work order, the shortage as seen); "Waiting
 * approval" counts those that wait for a yes.
 */

const DECISION_OF: Readonly<Record<Exclude<RequestStatus, 'WAITING_APPROVAL'>, 'OPEN' | 'ORDERED' | 'IGNORED'>> = { OPEN: 'OPEN', CONVERTED: 'ORDERED', SET_ASIDE: 'IGNORED' }

/** The request may be seen: its site, and its supplier when it has one. */
export const reaches = (actor: Actor, built: Pick<Built, 'companyId' | 'siteId' | 'supplier'>): boolean =>
  can(actor, PURCHASING_VIEW, { companyId: built.companyId, siteId: built.siteId, ...(built.supplier ? { partyId: built.supplier.id } : {}) })

/** A request as the routes answer it. `whole`: the reader reaches every customer, so the numbers over all orders are theirs to read. */
export function requestView(built: Built, withCost: boolean, whole: boolean) {
  const amount = withCost && built.unitPrice !== null && built.currency !== null ? safeAmount(built.quantity, built.unitPrice, built.currency) : null
  const plan = built.plan
  const reorder = built.reorder
  const asked = built.asked
  return {
    id: built.id,
    kind: built.kind,
    refId: built.refId,
    version: built.version,
    status: built.status,
    companyId: built.companyId,
    siteId: built.siteId,
    site: built.site,
    item: { id: built.item.id, code: built.item.code, name: built.item.name, kind: built.item.kind, baseUom: built.item.baseUom, purchaseUom: built.item.purchaseUom, requiresCrViTest: built.item.requiresCrViTest },
    colour: built.colour ? { id: built.colour.id, code: built.colour.code, name: built.colour.name } : null,
    needDate: built.needDate,
    needWeek: needWeekOf(built.needDate),
    orderBy: built.orderBy,
    quantity: built.quantity,
    uom: built.uom,
    baseQuantity: built.baseQuantity,
    baseUom: built.item.baseUom,
    estimatedHides: built.estimatedHides,
    quantityFrom: built.quantityFrom,
    rounding: built.rounding.map((step) => ({ rule: step.rule, quantity: step.quantity })),
    supplier: built.supplier ? { id: built.supplier.id, code: built.supplier.code, name: built.supplier.tradeName ?? built.supplier.legalName, status: built.supplier.status } : null,
    supplierFrom: built.supplierFrom,
    sourceId: built.source?.id ?? null,
    approvedSuppliers: built.approvedSupplierIds.length,
    supplierArticleCode: built.supplierArticleCode,
    supplierColourCode: built.supplierColourCode,
    currency: built.currency,
    ...(withCost ? { unitPrice: asMoney('cost', built.unitPrice), expectedAmount: asMoney('cost', amount) } : {}),
    hold: built.hold,
    warnings: [...built.warnings],
    cover: built.cover && whole ? coverView(built.cover) : null,
    replacement: built.replacement !== null ? { supplier: whole ? built.replacement : null } : null,
    plan: plan
      ? {
          runId: plan.runId,
          runStatus: plan.runStatus,
          runStartedAt: toUtcIso(plan.runStartedAt),
          trigger: plan.trigger,
          why: planWhy(plan.row),
          grossQuantity: quantityText(plan.row.grossQuantity),
          usableStock: quantityText(plan.row.usableStock),
          heldStock: quantityText(plan.row.heldStock),
          onOrder: quantityText(plan.row.onOrder),
          netQuantity: quantityText(plan.row.netQuantity),
          toBuy: plan.toBuy,
          suggestedQuantity: quantityText(plan.row.suggestedQuantity),
          suggestedUom: plan.row.suggestedUom,
          orders: [...plan.orders],
          workOrders: [...plan.workOrders],
          firm: plan.firm,
          decidedAt: plan.row.decidedAt ? toUtcIso(plan.row.decidedAt) : null,
          setAside: plan.setAside,
          purchaseOrder: plan.purchaseOrder,
        }
      : null,
    reorder: reorder
      ? {
          method: reorder.method,
          position: reorder.need.position,
          usable: reorder.stock.usable,
          waiting: reorder.stock.waiting,
          onOrder: reorder.stock.onOrder,
          reserved: reorder.stock.reserved,
          level: reorder.need.level,
          triggered: reorder.need.triggered,
          quantity: reorder.need.quantity,
          why: reorder.why,
          note: reorder.rule.note,
        }
      : null,
    // B-W2b-332: a request asked in the office.
    asked: asked
      ? {
          purchaseRequestId: asked.request.id,
          source: asked.request.source,
          status: asked.status,
          requestedBy: asked.requestedBy,
          requestedAt: toUtcIso(asked.request.requestedAt),
          reason: asked.request.reason,
          description: asked.request.description,
          quantity: quantityText(asked.request.quantity),
          uom: asked.request.uom,
          orderedSince: asked.orderedSince.length > 0 ? { orders: whole ? [...asked.orderedSince] : [] } : null,
          forOrders: whole ? asked.forOrders : null,
          here: whole ? asked.here : null,
          workOrder: asked.request.workOrder ? { id: asked.request.workOrder.id, number: asked.request.workOrder.number } : null,
          shortage: asked.shortage,
          approvalTaskId: asked.request.approvalTaskId,
          rejected: asked.request.rejectedAt ? { at: toUtcIso(asked.request.rejectedAt), reason: asked.request.rejectReason ?? '' } : null,
          convertedAt: asked.request.convertedAt ? toUtcIso(asked.request.convertedAt) : null,
          purchaseOrder: asked.purchaseOrder,
        }
      : null,
  }
}

/** quantity × price in minor units; null when it does not fit one line (the order refuses it anyway). */
export function safeAmount(quantity: string, unitPrice: string, currency: string): number | null {
  try {
    return lineAmount(quantity, unitPrice, currency)
  } catch {
    return null
  }
}

export const wholeOf = (actor: Actor, entry: { readonly companyId: string; readonly siteId: string }): boolean => reachesEveryParty(actor, PURCHASING_VIEW, { companyId: entry.companyId, siteId: entry.siteId })
/** gh-c WS-PU-1: the plan mixes customers (its lines name every customer's orders): its lines only where the caller reaches every party, as planning (B-PR-07). */
const runsOf = async (db: Reader, actor: Actor, siteId?: string) => (await latestRuns(db, siteId)).filter((run) => can(actor, PURCHASING_VIEW, { companyId: run.companyId, siteId: run.siteId }) && wholeOf(actor, run))

interface QueueScope {
  readonly siteId?: string | undefined
  readonly kind?: RequestKind | undefined
  /** Which plan lines (their decision, the tiles' "drafted today"); always only lines with something to buy. */
  readonly plan: Prisma.MaterialRequirementWhereInput | null
  readonly withReorder: boolean
  /** B-W2b-332: which requests asked in the office (null: none). */
  readonly asked: Prisma.PurchaseRequestWhereInput | null
}

/** Every request of the scope the caller reaches, built and in the queue's order. */
async function queueOf(db: Reader, actor: Actor, scope: QueueScope, today: GroupToday): Promise<Built[]> {
  // The reorder rows and the requests asked are listed whoever's customers they are for.
  const runs = await runsOf(db, actor, scope.siteId)
  const only = (kind: RequestKind) => scope.kind === undefined || scope.kind === kind
  const plans = only('PLAN') && scope.plan !== null ? await planRaws(db, runs, { AND: [TO_BUY, scope.plan] }) : []
  const ruleScope = scopeWhere(actor, PURCHASING_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.ItemPlanningWhereInput
  const reorders = !only('REORDER') || !scope.withReorder ? [] : await reorderRaws(db, { AND: [ruleScope, scope.siteId ? { siteId: scope.siteId } : {}] })
  const askedScope = { AND: [scopeWhere(actor, PURCHASING_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.PurchaseRequestWhereInput, askedWall(actor)] } // gh-c WS-PU-1
  const asked = !only('ASKED') || scope.asked === null ? [] : await askedRaws(db, { AND: [askedScope, scope.asked, scope.siteId ? { siteId: scope.siteId } : {}] })
  const built = await buildRequests(db, [...plans, ...reorders, ...asked], { today, triggeredOnly: true })
  return built.filter((entry) => reaches(actor, entry)).sort((a, b) => compareRequests({ ...a, orderBy: a.orderBy.date, code: a.item.code }, { ...b, orderBy: b.orderBy.date, code: b.item.code }))
}

// ---- N33: the filter bar ----
/** The queue is built whole in memory, so the bar and the search test its rows before any page is cut. The list and its tiles ask through here. */
function barTest(actor: Actor, query: { readonly q?: string | undefined; readonly f?: string | undefined }, today: GroupToday): (entry: Built) => boolean {
  const asks = asksOf(actor, REQUEST_FILTERS, query.f)
  const inBar = testOnItsDay<Built>(today, (day) => rowTest<typeof REQUEST_FILTERS, Built>(
    REQUEST_FILTERS,
    asks,
    {
      supplier: (entry) => entry.supplier?.id,
      source: (entry) => entry.kind,
      materialKind: (entry) => entry.item.kind,
      status: (entry) => entry.status,
      material: (entry) => entry.item.id,
      neededBy: (entry) => ({ day: entry.needDate, open: entry.status === 'OPEN' || entry.status === 'WAITING_APPROVAL' }),
      site: (entry) => entry.siteId,
      askedBy: (entry) => entry.asked?.requestedBy.id,
    },
    day,
  ), (entry) => entry.companyId)
  const q = query.q?.toLowerCase()
  return (entry) =>
    inBar(entry) &&
    (!q ||
      contains(entry.item.code, q) ||
      contains(entry.item.name, q) ||
      contains(entry.supplier?.tradeName ?? entry.supplier?.legalName, q) ||
      (entry.plan ? entry.plan.orders.some((order) => contains(order.number, q)) || entry.plan.workOrders.some((number) => contains(number, q)) : false) ||
      (entry.asked ? contains(entry.asked.request.workOrder?.number, q) || contains(entry.asked.requestedBy.name, q) || contains(entry.asked.request.reason, q) : false))
}

/** Every request this person reaches, in any state: the choices of the bar are what these rows say. */
export const everyRequest = async (db: Reader, actor: Actor): Promise<Built[]> =>
  queueOf(db, actor, { plan: {}, withReorder: true, asked: { status: { in: requestStatusesOf('ALL') } } }, await groupToday(db, serverClock.now()))

export const supplierNameOf = (supplier: NonNullable<Built['supplier']>): string => supplier.tradeName ?? supplier.legalName
/** A row's group: its supplier's id ('' for none) or its need week; the groups stand by the supplier's name (none last) or by the week. */
const groupOf = (entry: Built, group: 'supplier' | 'week'): { key: string; name: string } =>
  group === 'week' ? { key: needWeekOf(entry.needDate), name: needWeekOf(entry.needDate) } : { key: entry.supplier?.id ?? '', name: entry.supplier ? supplierNameOf(entry.supplier) : '\uffff' }
// ---- end N33

export interface ListRequestsQuery {
  readonly siteId?: string | undefined
  readonly kind?: RequestKind | undefined
  readonly status: RequestStatus | 'ALL'
  readonly supplierId?: string | undefined
  readonly itemId?: string | undefined
  readonly needBy?: string | undefined
  readonly held?: boolean | undefined
  readonly q?: string | undefined
  /** N33: the filter bar's term; put in an order today; the rows of one supplier or one need week together. */
  readonly f?: string | undefined
  readonly convertedToday?: true | undefined
  readonly group?: 'supplier' | 'week' | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const contains = (value: string | null | undefined, q: string): boolean => (value ?? '').toLowerCase().includes(q)

/** purchasing.view: the queue, filtered and paged (a cursor of request ids). */
export async function listRequests(caller: CommandCaller, query: ListRequestsQuery) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const today = await groupToday(client, now)
    // WAITING_APPROVAL is a state of the requests asked in the office only (B-W2b-332).
    const plan: Prisma.MaterialRequirementWhereInput | null =
      query.status === 'WAITING_APPROVAL' ? null : { ...(query.status === 'ALL' ? {} : { decision: DECISION_OF[query.status] }), ...(query.itemId ? { itemId: query.itemId } : {}) }
    const asked: Prisma.PurchaseRequestWhereInput = { status: { in: requestStatusesOf(query.status) }, ...(query.itemId ? { itemId: query.itemId } : {}) }
    const built = await queueOf(client, actor, { siteId: query.siteId, kind: query.kind, plan, withReorder: query.status === 'OPEN' || query.status === 'ALL', asked }, today)
    const runs = await runsOf(client, actor, query.siteId)
    const inBar = barTest(actor, query, today)
    const matching = built.filter(
      (entry) =>
        (!query.itemId || entry.item.id === query.itemId) &&
        (!query.supplierId || entry.supplier?.id === query.supplierId) &&
        (!query.needBy || entry.needDate <= query.needBy) &&
        (query.held === undefined || (entry.hold !== null) === query.held) &&
        (!query.convertedToday || entry.convertedOn === today.of(entry.companyId)) &&
        inBar(entry),
    )
    // N33: the groups are made over the whole queue, so a page never shows a part of one as if it were all of it (a stable sort: the queue's order inside a group).
    const { group } = query
    const groups: Record<string, number> = {}
    if (group) {
      matching.sort((a, b) => groupOf(a, group).name.localeCompare(groupOf(b, group).name) || groupOf(a, group).key.localeCompare(groupOf(b, group).key))
      for (const entry of matching) groups[groupOf(entry, group).key] = (groups[groupOf(entry, group).key] ?? 0) + 1
    }
    const start = query.cursor ? matching.findIndex((entry) => entry.id === query.cursor) + 1 : 0
    const page = matching.slice(start, start + query.limit)
    const withCost = seesCost(context)
    return {
      asOf: toUtcIso(now),
      requests: page.map((entry) => requestView(entry, withCost, wholeOf(actor, entry))),
      counted: runs.map((run) => ({ siteId: run.siteId, at: toUtcIso(run.startedAt) })),
      matching: matching.length,
      ...(group ? { groups } : {}),
      nextCursor: start + query.limit < matching.length ? page[page.length - 1]!.id : null,
    }
  })
}

/** purchasing.view: the "To handle" tiles over the same queue. N33: under the search and the filter bar, as the rows. */
export async function requestCounts(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly kind?: RequestKind | undefined; readonly q?: string | undefined; readonly f?: string | undefined }) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const today = await groupToday(client, now)
    // Since the earliest day began that it still is somewhere: which were on their company's today is counted below.
    const todayRange = { gte: new Date(Math.min(...today.clocks.map(({ day, zone }) => businessDayStart(day, zone).getTime()), now.getTime())) }
    const plan: Prisma.MaterialRequirementWhereInput = { OR: [{ decision: 'OPEN' }, { decision: 'ORDERED', decidedAt: todayRange }] }
    const asked: Prisma.PurchaseRequestWhereInput = { OR: [{ status: { in: ['OPEN', 'PENDING_APPROVAL'] } }, { status: 'CONVERTED', convertedAt: todayRange }] }
    const built = await queueOf(client, actorOf(context), { siteId: query.siteId, kind: query.kind, plan, withReorder: true, asked }, today)
    return { asOf: toUtcIso(now), ...requestTiles(built.filter(barTest(actorOf(context), query, today)), (row) => today.of(row.companyId)) }
  })
}

/** purchasing.view: one request with the sources the buyer may pick and, for a reorder row, the orders it counts. */
export async function getRequest(caller: CommandCaller, kindSegment: string, refId: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const kind = kindOfPath(kindSegment)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const raws = kind === 'PLAN' ? await planRaws(client, null, { id: refId, action: 'BUY' }) : kind === 'REORDER' ? await reorderRaws(client, { id: refId }) : kind === 'ASKED' ? await askedRaws(client, { AND: [{ id: refId }, askedWall(actor)] }) : []
    const [built] = await buildRequests(client, raws, { today: await groupToday(client, now), triggeredOnly: false })
    if (!built || !reaches(actor, built)) throw new NotFoundError('Request not found.', 'La richiesta non si trova.')
    if (built.kind === 'PLAN') assertEveryPartyAt(actor, PURCHASING_VIEW, built) // gh-c WS-PU-1: a line of the plan that mixes customers
    const withCost = seesCost(context)
    const sources = rankedSources(await activeSourcesOf(client, [built.item.id]), { companyId: built.companyId, itemId: built.item.id, itemColourId: built.colour?.id ?? null })
    const parties = new Map((sources.length === 0 ? [] : await client.party.findMany({ where: { id: { in: sources.map((source) => source.partyId) } }, select: { id: true, code: true, legalName: true, tradeName: true, status: true } })).map((party) => [party.id, party]))
    return {
      request: requestView(built, withCost, wholeOf(actor, built)),
      sources: sources
        .filter((source) => can(actor, PURCHASING_VIEW, { companyId: source.companyId, partyId: source.partyId }))
        .map((source) => {
          const party = parties.get(source.partyId)!
          return {
            id: source.id,
            partyId: source.partyId,
            supplier: { code: party.code, name: party.tradeName ?? party.legalName, status: party.status },
            preference: source.preference,
            purchaseUom: source.purchaseUom,
            ...(withCost ? { unitPrice: asMoney('cost', source.unitPrice) } : {}),
            currency: source.currency,
            minOrderQty: source.minOrderQty,
            orderMultiple: source.orderMultiple,
            leadTimeDays: source.leadTimeDays,
            supplierArticleCode: source.supplierArticleCode,
          }
        }),
      onOrder: built.reorder ? [...built.reorder.onOrderLines] : [],
    }
  })
}
