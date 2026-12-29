import type { Prisma } from '@nexus/factory-db'
import { orderIdsOfShipments, shipmentsOfOrdersWhere } from '../../shipping/shipments/orders-of'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { collectStateOf, worthByCurrency, worthGroupOf, type CollectState, type CollectStepFacts, type CollectStepKind, type WorthOrder } from '@nexus/factory-domain/sales/orders/customer-worth'
import { orderMoneyPartsOf } from '@nexus/factory-domain/sales/orders/later-columns' // step 5c: the order's ONE money rule
import { coverageOf, type PlanStep } from '@nexus/factory-domain/sales/orders/money-plan' // step 5c: what the goods' invoices cover
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { PARTY_SCOPE } from '../../parties/store'
import { priceChecksOf } from '../brand-prices/columns'
import { officeContextOf } from './access'
import { hearsWaitsOf } from './money-waits'
import { ownOrdersOf } from './on-the-order'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
import { orderMoneyFactsOf } from './later-columns' // step 5c
import { whereOf } from './orders'
import { dayOrNull, LEFT, type Reader } from './store'
import { groupToday, type GroupToday } from '../../../core/today'

/**
 * owr-s2-32 (C-O10c, the customer's Money tab: the design's green line "Orders in work: € … Delivered: € …" and Balance's "In work ·
 * Delivered · Orders", prototype rec.js:221-224) — GET /sales/customers/:partyId/order-worth (./customer-worth-contract.ts). ADDITIVE:
 * a read of its own; no other route's answer changes. A read: no command, no event, nothing written.
 *
 * THE BRAND WALL. The customer first, as customer-waits.ts: it exists and the reader reaches it — orders.view over it (the orders' own
 * scope) or parties.view over it (the customer page's) — else 404 "Customer not found." (a person limited to customer B asking for
 * customer A learns nothing, not even that A exists). Its orders then as the orders list scopes them (./orders.ts whereOf: orders.view
 * over the order, or the designer's own orders: on-the-order.ts ownOrdersOf), of THIS customer only (partyId equality, in SQL), and of
 * the page's company when `companyId` is named. Every fact below is read for those orders only.
 *
 * THE MONEY GRAIN. The counts are every reader's. Each amount (the nets, the lines not equal) is computed and sent ONLY for a reader
 * holding the price grain, and is money.price-marked in the contract besides (the serializer drops it for anyone else): Sales, the
 * designers and the floor read no amount.
 *
 * THE GROUPS (factory-domain sales/orders/customer-worth.ts, the base's nine words): a SHIPPED order is Delivered once every shipment
 * that left arrived and no leg waits at our warehouse — the facts the orders sheet reads for its life word (./sheet.ts), read here only
 * for the SHIPPED orders. Waiting for a yes and cancelled orders have no worth (left out in SQL).
 *
 * TO COLLECT (step 5c; prototype rec.js:225): each order in work with its payment steps and their state (collectOf below); the states
 * are every reader's (the order's schedule read says them with orders.view), each step's amount only the price grain's.
 */

const NO_WORTH: readonly SalesOrderStatus[] = ['PENDING_APPROVAL', 'CANCELLED']
const CHUNK = 500

export interface CustomerWorthQuery {
  readonly companyId?: string | undefined
}

/** GET /sales/customers/:partyId/order-worth (see the file's head). */
export async function customerWorth(caller: CommandCaller, partyId: string, query: CustomerWorthQuery = {}) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!isUuid(partyId)) throw new NotFoundError('Customer not found.')
  const withPrice = heldGrains(actor).has('price')
  return caller.withClient(async (db) => {
    // ONE clause for "either right" (anyOf), as customer-waits.ts: Prisma drops an empty object inside OR.
    const reached = await db.party.findFirst({
      where: { AND: [{ id: partyId }, anyOf([scopeWhere(actor, ORDERS_VIEW, { party: 'id' }), scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE)]) as Prisma.PartyWhereInput] },
      select: { id: true },
    })
    if (!reached) throw new NotFoundError('Customer not found.')
    const where: Prisma.SalesOrderWhereInput = {
      AND: [whereOf(context, { partyId, ...(query.companyId ? { companyId: query.companyId } : {}) }, await groupToday(db, serverClock.now()), await ownOrdersOf(db, context)), { partyId }, { status: { notIn: [...NO_WORTH] } }],
    }
    const orders = await db.salesOrder.findMany({ where, select: { id: true, companyId: true, partyId: true, number: true, status: true, currency: true, netAmount: true, grossAmount: true }, orderBy: [{ orderDate: 'asc' }, { number: 'asc' }, { id: 'asc' }] })
    const facts = await shippedFactsOf(
      db,
      orders.filter((order) => order.status === 'SHIPPED').map((order) => order.id),
    )
    const counted: WorthOrder[] = []
    const countedIds: string[] = []
    const inWork: typeof orders = []
    for (const order of orders) {
      const group = worthGroupOf({ status: order.status, ...(facts.get(order.id) ?? {}) })
      if (!group) continue
      counted.push({ currency: order.currency, net: order.netAmount, group })
      countedIds.push(order.id)
      if (group === 'IN_WORK') inWork.push(order)
    }
    // What is still to pay, step by step: only the orders of which this person hears that they wait for money.
    const collect = await collectOf(
      db,
      inWork.filter((order) => hearsWaitsOf(actor, order)),
      await groupToday(db, serverClock.now()),
    )
    const currencies = worthByCurrency(counted).map((entry) => ({
      currency: entry.currency,
      inWork: { orders: entry.inWork.orders, ...(withPrice ? { amount: asMoney('price', entry.inWork.net) } : {}) },
      delivered: { orders: entry.delivered.orders, ...(withPrice ? { amount: asMoney('price', entry.delivered.net) } : {}) },
    }))
    return {
      partyId,
      orders: counted.length,
      currencies,
      ...(withPrice ? { linesNotEqual: asMoney('price', await linesNotEqualOf(db, where, new Set(countedIds))) } : {}),
      // owr-s2-32 step 5c: To collect — each order in work, its payment steps and their state; each amount only with the price grain.
      collect: collect.map((order) => ({
        orderId: order.id,
        number: order.number,
        currency: order.currency,
        steps: order.steps.map((step) => ({ kind: step.kind, state: step.state, ...(withPrice ? { amount: asMoney('price', step.amount) } : {}) })),
      })),
    }
  })
}

/**
 * owr-s2-32 step 5c (To collect; prototype rec.js:225 payPlan) — each order IN WORK with its payment steps, in the order Money tab's order:
 * its schedule's live steps by seq (a cancelled step is an earlier one, not shown), a live request no step names (an EXTRA deposit)
 * right after the deposit; each step's state by factory-domain collectStateOf — what is placed on its request (allocations less their
 * reversals), what the goods' invoices cover of an on-invoice step (the order's ONE money rule: later-columns orderMoneyFactsOf →
 * orderMoneyPartsOf, money-plan coverageOf, as the order's schedule read), whether a goods' invoice is out. An order whose schedule has
 * no step owes on its invoice (the order Money tab: "paid on invoice terms"): one ON_INVOICE step of its gross.
 */
async function collectOf(db: Reader, orders: readonly { readonly id: string; readonly number: string; readonly status: SalesOrderStatus; readonly companyId: string; readonly currency: string; readonly grossAmount: number }[], today: GroupToday) {
  const out: { id: string; number: string; currency: string; steps: { kind: CollectStepKind; state: CollectState; amount: number }[] }[] = []
  for (let start = 0; start < orders.length; start += CHUNK) {
    const chunk = orders.slice(start, start + CHUNK)
    const ids = chunk.map((order) => order.id)
    const milestones = await db.salesOrderMilestone.findMany({ where: { orderId: { in: ids }, status: { not: 'CANCELLED' } }, select: { id: true, orderId: true, seq: true, kind: true, status: true, amount: true, dueDate: true, depositRequestId: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
    const named = [...new Set(milestones.flatMap((step) => (step.depositRequestId ? [step.depositRequestId] : [])))]
    const requests = await db.depositRequest.findMany({ where: { OR: [{ orderId: { in: ids } }, ...(named.length > 0 ? [{ id: { in: named } }] : [])] }, select: { id: true, orderId: true, status: true, amount: true, dueDate: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const requestOf = new Map(requests.map((request) => [request.id, request]))
    const paid = await paidOnDeposits(db, requests.map((request) => request.id))
    const lines = await db.salesOrderLine.findMany({ where: { orderId: { in: ids } }, select: { id: true, orderId: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true, vatAmount: true } })
    const money = await orderMoneyFactsOf(db, ids, lines)
    const namedSet = new Set(named)
    for (const order of chunk) {
      const parts = orderMoneyPartsOf(money.factsOf({ id: order.id, grossAmount: order.grossAmount, status: order.status }))
      const goodsMoney = money.goodsMoneyOf(order.id, parts)
      const invoiced = money.invoicesOf(order.id).length > 0
      const own = milestones.filter((step) => step.orderId === order.id)
      const coverage = coverageOf(
        own.map((step): PlanStep => ({ id: step.id, seq: step.seq, kind: step.kind, status: step.status, amount: step.amount, dueDate: dayOrNull(step.dueDate), paidSoFar: step.depositRequestId === null ? null : (paid.get(step.depositRequestId) ?? 0) })),
        goodsMoney,
      )
      const facts: CollectStepFacts[] = own.map((step) => ({
        kind: step.kind,
        status: step.status,
        amount: step.amount,
        dueDate: dayOrNull(step.dueDate),
        asked: step.depositRequestId !== null && requestOf.get(step.depositRequestId)?.status === 'OPEN',
        paid: step.depositRequestId === null ? 0 : (paid.get(step.depositRequestId) ?? 0),
        covered: coverage.get(step.id) ?? 0,
        invoiced,
      }))
      const extras: CollectStepFacts[] = requests
        .filter((request) => request.orderId === order.id && !namedSet.has(request.id) && request.status !== 'CANCELLED')
        .map((request) => ({ kind: 'EXTRA', status: request.status, amount: request.amount, dueDate: dayOrNull(request.dueDate), asked: request.status === 'OPEN', paid: paid.get(request.id) ?? 0, covered: 0, invoiced }))
      const afterDeposit = facts.filter((step) => step.kind === 'DEPOSIT').length
      const steps: CollectStepFacts[] = [...facts.slice(0, afterDeposit), ...extras, ...facts.slice(afterDeposit)]
      if (steps.length === 0) steps.push({ kind: 'ON_INVOICE', status: 'OPEN', amount: order.grossAmount, dueDate: null, asked: false, paid: 0, covered: Math.min(order.grossAmount, Math.max(0, goodsMoney)), invoiced })
      out.push({ id: order.id, number: order.number, currency: order.currency, steps: steps.map((step) => ({ kind: step.kind, state: collectStateOf(step, today.of(order.companyId)), amount: step.amount })) })
    }
  }
  return out
}

/** A SHIPPED order's shipments that left and arrived, and whether a leg waits at our warehouse (the sheet's facts), by order id. */
async function shippedFactsOf(db: Reader, ids: readonly string[]): Promise<Map<string, { shipments: { left: number; delivered: number }; atOurWarehouse: boolean }>> {
  const out = new Map<string, { shipments: { left: number; delivered: number }; atOurWarehouse: boolean }>()
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK)
    for (const id of chunk) out.set(id, { shipments: { left: 0, delivered: 0 }, atOurWarehouse: false })
    // One shipment may carry two orders: it counts for each order it carries.
    const shipments = await db.shipment.findMany({ where: { AND: [shipmentsOfOrdersWhere(chunk), { status: { in: [...LEFT] } }] }, select: { id: true, salesOrderId: true, status: true } })
    const legs = await db.shipmentWarehouseLeg.findMany({ where: { shipment: shipmentsOfOrdersWhere(chunk), arrivedAt: { not: null }, forwardedAt: null }, select: { shipment: { select: { id: true, salesOrderId: true } } } })
    const carries = await orderIdsOfShipments(db, [...shipments, ...legs.map((leg) => leg.shipment)])
    const entriesOf = (shipmentId: string) => (carries.get(shipmentId) ?? []).flatMap((orderId) => (chunk.includes(orderId) ? [out.get(orderId)!] : []))
    for (const shipment of shipments) {
      for (const entry of entriesOf(shipment.id)) {
        entry.shipments.left += 1
        if (shipment.status === 'DELIVERED') entry.shipments.delivered += 1
      }
    }
    for (const leg of legs) for (const entry of entriesOf(leg.shipment.id)) entry.atOurWarehouse = true
  }
  return out
}

/**
 * The lines of the counted orders whose price is not equal to the customer's own (the price check's ONE rule, brand-prices/columns.ts
 * priceChecksOf; a difference accepted by hand is no longer "not equal"). Only the orders with a customer's price are checked.
 */
async function linesNotEqualOf(db: Reader, where: Prisma.SalesOrderWhereInput, counted: ReadonlySet<string>): Promise<number> {
  const priced = (await db.salesOrder.findMany({ where: { AND: [where, { brandPrices: { some: {} } }] }, select: { id: true }, orderBy: [{ id: 'asc' }] })).map((row) => row.id).filter((id) => counted.has(id))
  if (priced.length === 0) return 0
  let lines = 0
  for (const check of (await priceChecksOf(db, priced)).values()) if (check.priceMatch === 'NOT_EQUAL' && !check.accepted) lines += check.priceNotEqualLines
  return lines
}
