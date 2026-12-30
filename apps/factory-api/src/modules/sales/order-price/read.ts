import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, NO_ROWS, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { OrderPriceKind, OrderPriceStateView, OrderPriceView, OrderPriceWaiting, ShipmentPriceView } from '@nexus/factory-domain/sales/order-price/contracts'
import { orderPriceFrom, PRICE_TO_DO } from '@nexus/factory-domain/sales/order-price/rules'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { Prisma } from '@nexus/factory-db'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { peopleNames } from '../../../platform/approvals/store'
import { officePeopleWho } from '../../../platform/auth/who-may'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { officeShipment } from '../../shipping/shipments/shipments'
import { assertSees, officeContextOf } from '../orders/access'
import { notFound } from '../orders/not-found'
import { heardInPortal } from './ask'
import { vatOnTopOf } from '../../pricing/on-basis'
import { quotePartyOf } from '../quotes/store'
import { typedPricesOf } from './with-vat'
import { LEFT_STATUSES, lineOpen, priceFactsOf, priceRecordOf, pricesOpen, type PriceFacts, type PriceRecord, type Reader } from './facts'

/** Who sets our price on an order: the order's own right with the price right. No other right was made for it. */
export const setsPrices = (scope: { readonly companyId: string; readonly partyId: string }) => (actor: Actor): boolean => can(actor, ORDERS_MANAGE, scope) && can(actor, grainPermission('price') as Permission, scope)

/** The most names a sentence says ("Otto Owner or Ada Admin sets it"). */
export const NAMES_MAX = 2

/** The record as this person may see it: out of reach is not found (the brand wall), as on the order's own page. */
export async function seenRecord(caller: CommandCaller, kind: OrderPriceKind, id: string): Promise<{ readonly context: OfficeContext; readonly record: PriceRecord }> {
  const context = officeContextOf(caller)
  const record = isUuid(id) ? await caller.withClient((client) => priceRecordOf(client, kind, id)) : null
  if (!record) throw notFound(kind === 'REQUEST' ? 'Order request' : 'Sales order')
  await caller.withClient((client) => assertSees(client, context, ORDERS_VIEW, { companyId: record.companyId, partyId: record.partyId }, record.kind === 'REQUEST' ? { requestId: record.id } : { salesOrderId: record.id }, record.kind === 'REQUEST' ? 'Order request' : 'Sales order'))
  return { context, record }
}

/** The same, for who sets prices; anyone else reads why not. */
export async function pricedRecord(caller: CommandCaller, kind: OrderPriceKind, id: string) {
  const seen = await seenRecord(caller, kind, id)
  if (!setsPrices(seen.record)(actorOf(seen.context))) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return seen
}

async function stateOf(db: Reader, context: OfficeContext, facts: PriceFacts, now: Date): Promise<OrderPriceStateView> {
  const { record, state, ask } = facts
  const asks = state === 'WAITS' || state === 'YES' || state === 'TOO_HIGH'
  return {
    state,
    missing: facts.lines.filter((line) => line.from === 'NONE').length,
    from: orderPriceFrom(facts.lines),
    who: PRICE_TO_DO.includes(state) ? (await officePeopleWho(db, context.tenantId, setsPrices(record), now)).slice(0, NAMES_MAX).map((person) => person.name) : [],
    mine: setsPrices(record)(actorOf(context)),
    second: facts.second,
    at: state === 'YES' && facts.byHand ? toUtcIso(facts.byHand.at) : asks && ask ? toUtcIso(ask.answeredAt ?? ask.askedAt) : null,
    words: asMoney('price', state === 'TOO_HIGH' ? (ask?.answer ?? null) : null),
  }
}

/** GET /sales/order-price/:kind/:recordId/state — where the price stands, for everybody who reads the order. */
export async function readPriceState(caller: CommandCaller, kind: OrderPriceKind, id: string): Promise<OrderPriceStateView> {
  const { context, record } = await seenRecord(caller, kind, id)
  const now = serverClock.now()
  return caller.withClient(async (client) => stateOf(client, context, await priceFactsOf(client, record, now), now))
}

/** GET /sales/order-price/:kind/:recordId — the window "Set the price", for who sets prices. */
export async function readPrice(caller: CommandCaller, kind: OrderPriceKind, id: string): Promise<OrderPriceView> {
  const { context, record } = await pricedRecord(caller, kind, id)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const facts = await priceFactsOf(client, record, now)
    const typed = await typedPricesOf(client, record)
    const shown = (price: string | null): string | null => (price === null ? null : typed.shown(price))
    const party = await client.party.findUniqueOrThrow({ where: { id: record.partyId }, select: { legalName: true, tradeName: true } })
    return {
      kind: record.kind,
      recordId: record.id,
      number: record.number,
      subject: record.subject,
      companyId: record.companyId,
      partyId: record.partyId,
      customer: party.tradeName?.trim() || party.legalName,
      currency: record.currency,
      lines: facts.lines.map((line) => ({
        lineId: line.lineId,
        version: line.version,
        what: line.what,
        material: line.material,
        pieces: line.pieces,
        price: asMoney('price', shown(line.price)),
        bySize: line.bySize ? line.bySize.map((size) => ({ size: size.size, pieces: size.pieces, price: asMoney('price', typed.shown(size.price)) })) : null,
        open: lineOpen(record, line),
        listed: asMoney('price', shown(line.behind)),
        agreed: line.agreed,
        from: line.from,
        keepable: line.styleId !== null && line.materialValueId !== null,
        styleId: line.styleId,
        materialValueId: line.materialValueId,
      })),
      vatOnTop: record.kind === 'REQUEST' ? vatOnTopOf(await quotePartyOf(client, record.partyId, now, record.companyId)) : typed.vatOnTop,
      state: await stateOf(client, context, facts, now),
      heard: await heardInPortal(client, context.tenantId, record, now),
      open: pricesOpen(record, facts.lines),
      invoiceWaits: record.kind === 'ORDER' ? ([...facts.holds.values()].find((hold) => hold !== 'TO_FOLLOW') ?? null) : null,
      agreedElsewhere: facts.byHand && facts.state === 'YES' ? { id: facts.byHand.id, by: facts.byHand.byId ? ((await peopleNames(client, [facts.byHand.byId])).get(facts.byHand.byId) ?? null) : null, at: toUtcIso(facts.byHand.at), words: asMoney('price', facts.byHand.words) } : null,
    }
  })
}

const LEFT = ['PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED'] as const
/** Its goods are on an invoice that was issued: nothing waits for the price any more. */
const invoiced = async (db: Reader, orderId: string): Promise<boolean> => (await db.invoiceLine.count({ where: { kind: 'GOODS', salesOrderLine: { orderId }, invoice: { docType: { in: ['TD01', 'TD24'] }, status: { not: 'DRAFT' } } } })) > 0
/** The most sent orders one read looks through for a missing price, oldest first. */
const SENT_MAX = 60
const COLUMNS = { company: 'companyId', party: 'partyId' } as const

/**
 * GET /sales/order-price/waiting — the orders whose price somebody has to set, for who sets prices (anyone else: none, never a refusal): a sent
 * order with a line no price is known for, a confirmed one saved with its price to come (also after its goods left: nothing of it can be invoiced),
 * one the customer finds too high, and one whose goods left while the customer did not say yes: its invoice waits.
 */
export async function readPricesWaiting(caller: CommandCaller): Promise<{ rows: OrderPriceWaiting[] }> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const reach = scopeWhere(actor, ORDERS_MANAGE, COLUMNS)
  if (reach === NO_ROWS) return { rows: [] }
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const requests = await client.portalOrderRequest.findMany({ where: { AND: [reach as Prisma.PortalOrderRequestWhereInput, { status: 'SENT', salesOrderId: null, lines: { some: { removedAt: null, handUnitPrice: null } } }] }, select: { id: true, companyId: true, partyId: true }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: SENT_MAX })
    const orders = await client.salesOrder.findMany({ where: { AND: [reach as Prisma.SalesOrderWhereInput, { status: { in: ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', ...LEFT] }, lines: { some: { takenOut: false, priceToFollow: true } } }] }, select: { id: true, companyId: true, partyId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: SENT_MAX })
    const refused = await client.approvalRequest.findMany({ where: { AND: [scopeWhere(actor, ORDERS_MANAGE, COLUMNS) as Prisma.ApprovalRequestWhereInput, { kind: 'ORDER_PRICE', status: { in: ['REFUSED', 'OPEN', 'EXPIRED'] } }] }, select: { recordType: true, recordId: true, companyId: true, partyId: true }, orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }], take: SENT_MAX })
    const asked: { readonly kind: OrderPriceKind; readonly id: string; readonly companyId: string; readonly partyId: string }[] = [
      ...requests.map((row) => ({ kind: 'REQUEST' as const, ...row })),
      ...orders.map((row) => ({ kind: 'ORDER' as const, ...row })),
      ...refused.map((row) => ({ kind: row.recordType === 'SalesOrder' ? ('ORDER' as const) : ('REQUEST' as const), id: row.recordId, companyId: row.companyId, partyId: row.partyId })),
    ]
    const rows = new Map<string, OrderPriceWaiting>()
    for (const entry of asked) {
      if (!setsPrices(entry)(actor)) continue
      const record = await priceRecordOf(client, entry.kind, entry.id)
      if (!record || rows.has(record.id)) continue
      const facts = await priceFactsOf(client, record, now)
      const left = record.kind === 'ORDER' && LEFT_STATUSES.includes(record.status)
      const state = facts.state === 'MISSING' || (facts.state === 'TOO_HIGH' && !left) ? facts.state : left && [...facts.holds.values()].some((hold) => hold !== 'YES_WAITS' && hold !== 'YES_NO') && !(await invoiced(client, record.id)) ? ('NOT_AGREED' as const) : null
      if (state === null || (state !== 'NOT_AGREED' && !pricesOpen(record, facts.lines))) continue
      const party = await client.party.findUniqueOrThrow({ where: { id: record.partyId }, select: { legalName: true, tradeName: true } })
      rows.set(record.id, {
        kind: record.kind,
        recordId: record.id,
        number: record.number,
        subject: record.subject,
        customer: party.tradeName?.trim() || party.legalName,
        pieces: facts.lines.reduce((sum, line) => sum + line.pieces, 0),
        state,
        left,
        since: toUtcIso(state !== 'MISSING' ? (facts.ask?.answeredAt ?? record.since) : record.since),
      })
    }
    return { rows: [...rows.values()].sort((a, b) => a.since.localeCompare(b.since)) }
  })
}

/** GET /sales/order-price/shipment/:shipmentId (shipping.view) — the goods that would leave without a price; never an amount. */
export async function readShipmentPrice(caller: CommandCaller, shipmentId: string): Promise<ShipmentPriceView> {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_VIEW)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const rows = await client.shipmentLine.findMany({ where: { shipmentId: shipment.id, salesOrderLine: { priceToFollow: true, takenOut: false } }, select: { salesOrderLineId: true, salesOrderLine: { select: { order: { select: { id: true, number: true, companyId: true, partyId: true } } } } } })
    const orders = new Map<string, { readonly number: string; readonly scope: { readonly companyId: string; readonly partyId: string }; readonly lines: Set<string> }>()
    for (const row of rows) {
      if (!row.salesOrderLine || !row.salesOrderLineId) continue
      const { order } = row.salesOrderLine
      const entry = orders.get(order.id) ?? { number: order.number, scope: { companyId: order.companyId, partyId: order.partyId }, lines: new Set<string>() }
      entry.lines.add(row.salesOrderLineId)
      orders.set(order.id, entry)
    }
    const out: ShipmentPriceView['orders'] = []
    for (const [orderId, entry] of orders) {
      const mine = setsPrices(entry.scope)(actorOf(context))
      out.push({ orderId, number: entry.number, missing: entry.lines.size, mine, who: mine ? [] : (await officePeopleWho(client, context.tenantId, setsPrices(entry.scope), now)).slice(0, NAMES_MAX).map((person) => person.name) })
    }
    return { orders: out.sort((a, b) => a.number.localeCompare(b.number)) }
  })
}
