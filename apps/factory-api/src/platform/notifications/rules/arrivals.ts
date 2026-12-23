import { can } from '@nexus/factory-domain/core/permissions'
import { events as orderingEvents } from '@nexus/factory-domain/portal-ordering/events'
import { events as portalEvents } from '@nexus/factory-domain/portal/events'
import { events as returnEvents } from '@nexus/factory-domain/portal-returns/events'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { SALES_RETURNS_MANAGE, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { priceFactsOf, priceRecordOf } from '../../../modules/sales/order-price/facts'
import { setsPrices } from '../../../modules/sales/order-price/read'
import { whoHas } from '../../../modules/sales/orders/before-work'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'
import { openNoticesOn } from '../store'
import { officeActorOf } from '../view-follow/rules'
import { customerOf, orderManagersOf } from './brand-production'

/**
 * What a customer sends us rings at once (a bell, "Assigned to me"), one bell for a person and an act:
 *
 *   portal_order_request.sent   a new order, sent by the customer (an order the office typed and confirmed itself rings nobody): whoever takes
 *                               its orders (orders.manage over the company and the customer). Has a line no price yet, whoever of them sees
 *                               prices reads that they set it — the same card stands on their Today (modules/sales/order-price/read).
 *   open_order_point.reminded   a colleague asks once more: whoever sets prices, or the designers on the order, hear what is still open.
 *   sales_order.price_not_asked  our own yes to a price is there, and nobody of the customer can be asked here: who set it asks them.
 *   return.received             the goods of a return are here: its owner (nobody named: whoever keeps returns there). return.received_back: it was a mistake.
 *   return_request.sent         the customer wants to send something back: whoever keeps returns (sales.returns.manage), over the same place.
 *   partner_task.closed         the customer marked the goods of a return as sent: the same people hear that they are on their way.
 *   return.authorised, return.status_changed  the return was answered, taken back or arrived: its bells are settled.
 *
 * The customer's name and our number only: never an amount, never the customer's words. Somebody limited to other customers hears nothing.
 */

const payloadOf = <T>(type: string, raw: unknown): T => [...orderingEvents, ...returnEvents, ...salesEvents, ...portalEvents].find((event) => event.type === type)!.payload.parse(raw) as T

/** What was not asked after our second person's yes, in the words of who set it. */
const NOT_ASKED_KEYS = { PRICE: 'notifications.orders.priceNotAsked', DEPOSIT: 'notifications.orders.depositNotAsked', DEPOSIT_IN_WHOLE: 'notifications.orders.depositInWhole' } as const

/** One bell for everybody who keeps the returns of its customer, while the return still stands where the news left it. */
async function returnDrafts(context: RuleContext, returnId: string, status: 'REQUESTED' | 'AUTHORISED', category: Draft['category'], messageKey: Draft['messageKey']): Promise<Draft[]> {
  const row = await context.tx.returnAuthorisation.findUnique({ where: { id: returnId }, select: { id: true, number: true, companyId: true, partyId: true, status: true } })
  const customer = row?.status === status ? await customerOf(context, row.partyId) : null
  if (!row || !customer) return []
  const out: Draft[] = []
  for (const userId of await context.people()) {
    const reader = await context.reader(userId)
    if (!reader || !can(reader.actor, SALES_RETURNS_MANAGE, { companyId: row.companyId, partyId: row.partyId })) continue
    out.push({ userId, category, record: { type: 'ReturnAuthorisation', id: row.id, label: row.number }, companyId: row.companyId, anchor: null, messageKey, params: { customer: customer.name }, actorId: null })
  }
  return out
}

export const ARRIVAL_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'orders.cameIn',
    events: ['portal_order_request.sent'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { requestId } = payloadOf<{ requestId: string }>('portal_order_request.sent', raw)
      const row = await context.tx.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, sentById: true } })
      // Taken back or decided meanwhile, or sent by the office's own Confirm: it waits for nobody.
      if (!row || row.status !== 'SENT') return []
      const sender = row.sentById ? await context.tx.user.findUnique({ where: { id: row.sentById }, select: { audience: true } }) : null
      const customer = sender?.audience === 'PARTNER' ? await customerOf(context, row.partyId) : null
      if (!customer) return []
      const priced = await priceRecordOf(context.tx, 'REQUEST', row.id)
      const unpriced = priced !== null && (await priceFactsOf(context.tx, priced, context.now)).state === 'MISSING'
      const out: Draft[] = []
      for (const userId of await orderManagersOf(context, 'PortalOrderRequest', row.companyId, row.partyId)) {
        const reader = await context.reader(userId)
        const sets = unpriced && !!reader && setsPrices({ companyId: row.companyId, partyId: row.partyId })(reader.actor)
        out.push({ userId, category: 'ASSIGNMENT', record: { type: 'PortalOrderRequest', id: row.id, label: row.number ?? '—' }, companyId: row.companyId, anchor: null, messageKey: sets ? 'notifications.orders.cameWithoutPrice' : 'notifications.orders.cameIn', params: { customer: customer.name }, actorId: null })
      }
      return out
    },
  },
  {
    name: 'orders.pointReminded',
    events: ['open_order_point.reminded'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { recordType, recordId, what } = payloadOf<{ recordType: 'SalesOrder' | 'PortalOrderRequest'; recordId: string; what: 'PRICE' | 'DESIGN' }>('open_order_point.reminded', raw)
      const kind = recordType === 'SalesOrder' ? 'ORDER' : 'REQUEST'
      const record = await priceRecordOf(context.tx, kind, recordId)
      const customer = record ? await customerOf(context, record.partyId) : null
      if (!record || !customer) return []
      const actorId = await officeActorOf(context, recordType, recordId)
      const who = await whoHas(context.tx, context.tenantId, { kind, recordId, what }, context.now)
      return who.filter((person) => person.id !== actorId).map((person): Draft => ({ userId: person.id, category: 'ASSIGNMENT', record: { type: recordType, id: record.id, label: record.number ?? '—' }, companyId: record.companyId, anchor: null, messageKey: what === 'PRICE' ? 'notifications.orders.remindPrice' : 'notifications.orders.remindDesign', params: { customer: customer.name }, actorId }))
    },
  },
  {
    name: 'orders.priceNotAsked',
    events: ['sales_order.price_not_asked'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { orderId, what, setById } = payloadOf<{ orderId: string; what: keyof typeof NOT_ASKED_KEYS; setById: string }>('sales_order.price_not_asked', raw)
      const record = await priceRecordOf(context.tx, 'ORDER', orderId)
      const customer = record ? await customerOf(context, record.partyId) : null
      const reader = await context.reader(setById)
      if (!record || !customer || !reader || !setsPrices(record)(reader.actor)) return []
      return [{ userId: setById, category: 'ASSIGNMENT', record: { type: 'SalesOrder', id: record.id, label: record.number ?? '—' }, companyId: record.companyId, anchor: null, messageKey: NOT_ASKED_KEYS[what], params: { customer: customer.name }, actorId: null }]
    },
  },
  {
    name: 'returns.here',
    events: ['return.received', 'return.received_back'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const type = context.event?.type ?? 'return.received'
      const { returnId, receiptId, pieces } = payloadOf<{ returnId: string; receiptId: string; pieces: number }>(type, raw)
      const row = await context.tx.returnAuthorisation.findUnique({ where: { id: returnId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, ownerId: true } })
      const receipt = await context.tx.returnReceipt.findUnique({ where: { id: receiptId }, select: { createdById: true, receivedAt: true, back: { select: { id: true } } } })
      const customer = row ? await customerOf(context, row.partyId) : null
      // Taken back before anybody heard of it: nobody hears of it at all.
      if (!row || !receipt || !customer || (type === 'return.received' && receipt.back)) return []
      const place = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
      const may = async (userId: string): Promise<boolean> => {
        const reader = await context.reader(userId)
        return !!reader && can(reader.actor, SALES_RETURNS_VIEW, place)
      }
      // The return's owner; without one (or when they may not read it any more), whoever keeps returns there.
      const people: string[] = []
      if (row.ownerId && (await may(row.ownerId))) people.push(row.ownerId)
      else
        for (const userId of await context.people()) {
          const reader = await context.reader(userId)
          if (reader && can(reader.actor, SALES_RETURNS_MANAGE, place)) people.push(userId)
        }
      if (type === 'return.received_back') {
        // Only who heard that the goods are here hears that they are not.
        const told = await context.tx.notification.findMany({ where: { recordType: 'ReturnAuthorisation', recordId: row.id, messageKey: 'notifications.returns.here', createdAt: { gte: receipt.receivedAt } }, select: { userId: true } })
        const knew = new Set(told.map((notice) => notice.userId))
        people.splice(0, people.length, ...people.filter((userId) => knew.has(userId)))
      }
      const messageKey = type === 'return.received' ? 'notifications.returns.here' : 'notifications.returns.notHere'
      return people.filter((userId) => userId !== receipt.createdById).map((userId): Draft => ({ userId, category: 'ASSIGNMENT', record: { type: 'ReturnAuthorisation', id: row.id, label: row.number }, companyId: row.companyId, anchor: null, messageKey, params: { customer: customer.name, pieces: String(pieces) }, actorId: null }))
    },
  },
  {
    name: 'returns.asked',
    events: ['return_request.sent'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      return returnDrafts(context, payloadOf<{ returnId: string }>('return_request.sent', raw).returnId, 'REQUESTED', 'ASSIGNMENT', 'notifications.returns.customerAsks')
    },
  },
  {
    name: 'returns.onItsWay',
    events: ['partner_task.closed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = payloadOf<{ taskId: string; kind: string; status: string; byPartner: boolean }>('partner_task.closed', raw)
      if (event.kind !== 'SEND_GOODS_BACK' || !event.byPartner || event.status !== 'DONE') return []
      // Taken back meanwhile (their Undo): nothing is on its way.
      const task = await context.tx.partnerTask.findUnique({ where: { id: event.taskId }, select: { status: true, recordId: true } })
      return task?.status === 'DONE' ? returnDrafts(context, task.recordId, 'AUTHORISED', 'FOLLOWING', 'notifications.returns.customerSent') : []
    },
  },
  // Answered, taken back by the customer, or here at our door: the bells about it wait for nobody any more. Nothing new is told.
  {
    name: 'returns.settled',
    events: ['return.authorised', 'return.status_changed'],
    async drafts(): Promise<Draft[]> {
      return []
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const returnId = (raw as { returnId?: unknown }).returnId
      const row = typeof returnId === 'string' ? await context.tx.returnAuthorisation.findUnique({ where: { id: returnId }, select: { status: true } }) : null
      if (!row || row.status === 'REQUESTED') return []
      const over = ['notifications.returns.customerAsks', ...(row.status === 'AUTHORISED' ? [] : ['notifications.returns.customerSent'])]
      return (await openNoticesOn(context.tx, { eventTypes: ['return_request.sent', 'partner_task.closed'], messageKeys: over, recordType: 'ReturnAuthorisation', recordIds: [returnId as string] })).map((notice) => notice.id)
    },
  },
])
