import { Decimal } from 'decimal.js'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { expediteOrder, type ExpediteReason } from '@nexus/factory-domain/purchasing/expediting/worklist'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { actorOf } from '../../../core/context'
import { dayOf, officeContextOf, officeOrder, readLines, type Reader } from '../store'
import { assertEveryPartyAt, assertPeggingReached } from '../plan-wall' // gh-c WS-PU-3
// N33: the filter bar of Purchasing › Orders, above this grid too.
import { PURCHASE_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { dayPasses } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, choiceOf } from '../../../platform/list-filters/where'
import { orderColumnsWhere } from '../orders'
import { atRiskOf, blocksOf, namesOf, orderFiltersOf, workLinesOf, type Blocked, type WorkLine } from './lines'
import { dayToSay, groupToday, type GroupToday } from '../../../core/today'

/**
 * The expediting worklist and the demand each line serves (B-W2b-305; SCM-068, SCM-064; the rules: factory-domain
 * purchasing/expediting/worklist.ts). Read only, purchasing.view over the orders' company, site and supplier; no money.
 *
 *   GET /purchasing/expediting ?companyId&siteId&partyId&reason&atRisk&q&f&cursor&limit
 *       the open lines late, not confirmed in time or confirmed later than needed, ranked by the customer orders they put
 *       at risk; tiles per reason; each line with what it blocks
 *   GET /purchasing/orders/:purchaseOrderId/demand
 *       every line of one order (any status: a draft is planned as supply too) with the demand the plan pegs on it
 */

export interface WorklistQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly partyId?: string | undefined
  readonly reason?: ExpediteReason | undefined
  /** Only lines that put a customer order or a work order late. */
  readonly atRisk?: boolean | undefined
  /** N33: in the order's number, and the filter bar's term (PURCHASE_ORDER_FILTERS). */
  readonly q?: string | undefined
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const offsetOf = (cursor: string | undefined): number => {
  const match = cursor ? /^o:(\d{1,6})$/.exec(cursor) : null
  return match ? Number.parseInt(match[1]!, 10) : 0
}

function rowOf(line: WorkLine, blocks: readonly Blocked[], names: Awaited<ReturnType<typeof namesOf>>) {
  const item = names.items.get(line.itemId)
  const colour = line.itemColourId ? names.colours.get(line.itemColourId) : undefined
  const risk = atRiskOf(blocks)
  return {
    lineId: line.lineId,
    seq: line.seq,
    purchaseOrderId: line.purchaseOrderId,
    number: line.order.number,
    status: line.order.status as PurchaseOrderStatus,
    revision: line.order.revision,
    version: line.order.version,
    companyId: line.order.companyId,
    siteId: line.order.siteId,
    partyId: line.order.partyId,
    supplierName: names.parties.get(line.order.partyId) ?? '',
    item: { code: item?.code ?? '', name: item?.name ?? '' },
    colour: colour ? { code: colour.code, name: colour.name } : null,
    baseUom: item?.baseUom ?? null,
    outstandingBase: line.outstandingBase,
    needDate: line.needDate,
    confirmedDate: line.confirmedDate,
    expectedDate: line.expectedDate,
    nextDelivery: line.nextDelivery,
    daysLate: line.daysLate,
    confirmedLaterBy: line.confirmedLaterBy,
    confirmBy: line.order.confirmBy ? toUtcIso(line.order.confirmBy) : null,
    reasons: line.reasons,
    blocks: { entries: [...blocks], salesOrdersAtRisk: risk.salesOrders, workOrdersAtRisk: risk.workOrders, earliestPromise: risk.earliestPromise },
  }
}

export async function expeditingWorklist(caller: CommandCaller, query: WorklistQuery) {
  // gh-c WS-PU-3: what each line blocks is the plan's pegging, which names every customer's orders: every party, as planning.
  assertEveryPartyAt(actorOf(officeContextOf(caller)), PURCHASING_VIEW, query)
  const now = serverClock.now()
  // N33: the bar's fields of the order in the question; a material and the expected day are the LINE's own here (each row is a line).
  const asks = asksOf(actorOf(officeContextOf(caller)), PURCHASE_ORDER_FILTERS, query.f)
  const materials = choiceOf(asks, 'material')
  const expected = asks.get('expectedOn')
  const inBar = (line: WorkLine, today: GroupToday) => (!materials || materials.includes(line.itemId)) && (expected?.kind !== 'day' || dayPasses(expected, line.expectedDate, today.of(line.order.companyId)))
  return caller.withClient(async (client) => {
    const today = await groupToday(client, now)
    const bar = orderColumnsWhere(asks, today)
    const filters = [...orderFiltersOf(caller, query), bar.rest, bar.status, query.q ? { number: { contains: query.q, mode: 'insensitive' as const } } : {}]
    const read = await workLinesOf(client, filters, today, now)
    const listed = read.lines.filter((line) => line.reasons.length > 0 && inBar(line, today))
    const { runs, blocks } = await blocksOf(client, listed.map((line) => ({ id: line.lineId, siteId: line.order.siteId, expectedDate: line.expectedDate })))
    const ranked = listed
      .map((line) => ({ line, blocks: blocks.get(line.lineId) ?? [] }))
      .map((entry) => ({ ...entry, risk: atRiskOf(entry.blocks) }))
      .sort((a, b) =>
        expediteOrder(
          { salesOrdersAtRisk: a.risk.salesOrders, earliestPromise: a.risk.earliestPromise, workOrdersAtRisk: a.risk.workOrders, daysLate: a.line.daysLate, expectedDate: a.line.expectedDate, number: a.line.order.number, seq: a.line.seq },
          { salesOrdersAtRisk: b.risk.salesOrders, earliestPromise: b.risk.earliestPromise, workOrdersAtRisk: b.risk.workOrders, daysLate: b.line.daysLate, expectedDate: b.line.expectedDate, number: b.line.order.number, seq: b.line.seq },
        ),
      )
    const atRisk = (entry: (typeof ranked)[number]) => entry.risk.salesOrders > 0 || entry.risk.workOrders > 0
    const chosen = ranked.filter((entry) => (!query.reason || entry.line.reasons.includes(query.reason)) && (!query.atRisk || atRisk(entry)))
    const offset = offsetOf(query.cursor)
    const page = chosen.slice(offset, offset + query.limit)
    const names = await namesOf(client, page.map((entry) => entry.line), page.map((entry) => entry.line.order.partyId))
    const count = (reason: ExpediteReason) => listed.filter((line) => line.reasons.includes(reason)).length
    const salesOrders = new Set(ranked.flatMap((entry) => entry.blocks.filter((block) => block.lateBy > 0 && block.salesOrder).map((block) => block.salesOrder!.id)))
    return {
      today: dayToSay(today, query.companyId),
      // Every open line was read (W2a reads at most 5000): when false, the tiles say "at least".
      complete: read.complete,
      tiles: { late: count('LATE'), notConfirmed: count('NOT_CONFIRMED'), confirmedLate: count('CONFIRMED_LATE'), atRisk: ranked.filter(atRisk).length, salesOrdersAtRisk: salesOrders.size },
      // The plan each site's "what it blocks" is read from (null: the site has no finished run yet).
      plans: [...runs.entries()].map(([siteId, run]) => ({ siteId, runId: run?.id ?? null, finishedAt: run?.finishedAt ? toUtcIso(run.finishedAt) : null })),
      rows: page.map((entry) => rowOf(entry.line, entry.blocks, names)),
      nextCursor: chosen.length > offset + query.limit ? `o:${offset + query.limit}` : null,
    }
  })
}

// ---- the demand each line serves (SCM-064) ----------------------------------------------------------------------------

/** Every line of one order with the demand the plan pegs on it (also a draft's or a received one's). */
export async function demandOf(db: Reader, order: { readonly id: string; readonly siteId: string; readonly partyId: string }, today: GroupToday, now: Date) {
  const lines = await readLines(db, order.id)
  const written = new Map((await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, createdAt: true } })).map((line) => [line.id, line.createdAt]))
  const open = await workLinesOf(db, [{ id: order.id }], today, now)
  const openById = new Map(open.lines.map((line) => [line.lineId, line]))
  const expectedOf = (line: (typeof lines)[number]) => openById.get(line.id)?.expectedDate ?? dayOf(line.confirmedDate) ?? dayOf(line.needDate)!
  const { runs, blocks } = await blocksOf(db, lines.map((line) => ({ id: line.id, siteId: order.siteId, expectedDate: expectedOf(line) })))
  const names = await namesOf(db, lines, [order.partyId])
  const run = runs.get(order.siteId) ?? null
  const all = lines.flatMap((line) => blocks.get(line.id) ?? [])
  const distinct = <T extends { readonly id: string }>(entries: readonly (T | null)[]): T[] => [...new Map(entries.flatMap((entry) => (entry ? [[entry.id, entry] as const] : []))).values()]
  return {
    orderId: order.id,
    plan: { runId: run?.id ?? null, finishedAt: run?.finishedAt ? toUtcIso(run.finishedAt) : null },
    lines: lines.map((line) => {
      const item = names.items.get(line.itemId)
      const entries = blocks.get(line.id) ?? []
      const risk = atRiskOf(entries)
      const live = openById.get(line.id)
      return {
        lineId: line.id,
        seq: line.seq,
        item: { code: item?.code ?? '', name: item?.name ?? '' },
        ended: line.cancelledAt !== null ? ('CANCELLED' as const) : line.closedShortAt !== null ? ('CLOSED_SHORT' as const) : null,
        expectedDate: expectedOf(line),
        outstandingBase: live ? live.outstandingBase : new Decimal(0).toFixed(4),
        // A count that began before the line was written knows nothing of it: its silence says nothing.
        counted: run !== null && run.startedAt >= written.get(line.id)!,
        demands: entries,
        salesOrdersAtRisk: risk.salesOrders,
        workOrdersAtRisk: risk.workOrders,
      }
    }),
    workOrders: distinct(all.map((entry) => entry.workOrder)),
    salesOrders: distinct(all.map((entry) => entry.salesOrder)),
  }
}

/** GET /purchasing/orders/:purchaseOrderId/demand (purchasing.view). */
export async function orderDemand(caller: CommandCaller, orderId: string) {
  const order = await officeOrder(caller, orderId)
  const now = serverClock.now()
  const demand = await caller.withClient(async (client) => demandOf(client, order, await groupToday(client, now), now))
  assertPeggingReached(actorOf(officeContextOf(caller)), PURCHASING_VIEW, order, demand) // gh-c WS-PU-3: the plan's pegging mixes customers
  return { demand }
}
