import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { ORDER_HOWS, orderMailMessage, orderWaitMs, OUTSIDE_REASON } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { purchaseOrderDocumentNumber } from '@nexus/factory-domain/purchasing/document'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { SENT_OUTSIDE } from '@nexus/factory-domain/purchasing/send-overrides'
import { z } from 'zod'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { processEmail } from '../../../platform/email-out/service'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { tellAskers } from '../ask-to-buy/convert'
import { asPerson, codesOf } from '../po-approvals/approved-send'
import { sendAs, type SendHost } from '../send'
import { ORDER_BACK_ACTION } from './order'
import { noteForPerson } from './tell-person'

/**
 * The order goes when its Undo is over: the worker's handler of purchase_order.going. It waits what is left of the seconds, reads the order
 * again and sends it exactly as the Send window does (../send `sendAs`), as the person who pressed, with their rights as they are now:
 * mailed with the confirm link, or noted as ordered by WhatsApp or by phone (nothing leaves the app). Then the people who asked for what is
 * on it hear that it is ordered.
 *
 * Only the draft that was pressed goes: taken back or sent by hand meanwhile, nothing happens. Changed meanwhile, or refused in words (the
 * supplier blocked, the mail not accepted), it stays where it is and its person reads why: an internal note on the order's conversation that
 * names them, and purchase_order.going_held. A person closed, or without the right, since the press sends nothing: the note names the
 * colleagues who may send it. Anything else is the job's error and is tried again; one key per press, so a repeated job sends nothing twice.
 */

export const ORDER_GOES_HANDLER = 'purchasing.orderGoes'

const payload = z.object({ purchaseOrderId: z.uuid(), number: z.string(), orderVersion: z.number().int(), how: z.enum(ORDER_HOWS), askedById: z.uuid(), passedCodes: z.array(z.string()) })

export const GOING_WORDS = Object.freeze({
  held: (number: string, reasons: string) => `Order ${number} did not go to the supplier: ${reasons} It waits as a draft under Buying › Ordered.`,
  changed: (number: string) => `Order ${number} did not go to the supplier: it changed right after the press. Read it and send it again under Buying › Ordered.`,
  /** The person who pressed is closed or lost the right in those seconds: a colleague who may send reads it. */
  gone: (number: string, name: string) => `Order ${number} did not go to the supplier: ${name} pressed "Send" and may not send orders any more. It waits as a draft under Buying › Ordered: read it and send it.`,
  mail: (number: string) => `Order ${number} is written down, but its mail did not leave. Send the mail again from the order ("New link").`,
})

interface GoingOrder {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
}

async function tellPresser(system: CommandCaller, order: GoingOrder, personId: string, words: string, codes: readonly string[], key: string): Promise<void> {
  await command(system, { name: 'purchasing.orderHeld', idempotencyKey: `po-going-held-${key}`, input: { purchaseOrderId: order.id } }, async (tools) => {
    await noteForPerson(tools, { record: { type: 'PurchaseOrder', id: order.id }, place: { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId }, permission: PURCHASING_SEND, personId, words })
    tools.audit({ action: 'purchasing.orderHeld', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { codes: [...codes], words } })
    tools.emit({ type: 'purchase_order.going_held', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, codes: [...codes] } })
    return { held: true }
  })
}

export type Went = 'SENT' | 'ASKED' | 'HELD' | 'SETTLED'

/** Sends one pressed order now (the handler after its wait; tests call it with the system caller). */
export async function orderGoes(system: CommandCaller, event: { readonly eventId: string; readonly occurredAt: string; readonly payload: unknown }): Promise<Went> {
  const { purchaseOrderId, orderVersion, how, askedById, passedCodes } = payload.parse(event.payload)
  const read = () =>
    system.withClient(async (client) => {
      const order = await client.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { id: true, number: true, revision: true, status: true, version: true, companyId: true, siteId: true, partyId: true, contactId: true, note: true } })
      if (!order || order.status !== 'DRAFT') return null
      const takenBack = (await client.auditLog.count({ where: { recordType: 'PurchaseOrder', recordId: order.id, action: ORDER_BACK_ACTION, at: { gte: new Date(event.occurredAt) } } })) > 0
      return { order, takenBack }
    })
  const found = await read()
  if (!found || found.takenBack) return 'SETTLED'
  const { order } = found
  if (order.version !== orderVersion) {
    await tellPresser(system, order, askedById, GOING_WORDS.changed(order.number), ['CHANGED'], event.eventId)
    return 'HELD'
  }
  const now = serverClock.now()
  const person = await asPerson(system, askedById, now)
  if (!can(actorOf(person.factoryContext!), PURCHASING_SEND, { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId })) {
    const presser = await system.withClient((client) => client.user.findUnique({ where: { id: askedById }, select: { displayName: true } }))
    await tellPresser(system, order, askedById, GOING_WORDS.gone(order.number, presser?.displayName ?? 'The person who pressed'), ['PERSON_MAY_NOT'], event.eventId)
    return 'HELD'
  }
  const outside = how !== 'MAIL'
  const people = await system.withClient(async (client) => ({
    party: await client.party.findUniqueOrThrow({ where: { id: order.partyId }, select: { language: true } }),
    contact: order.contactId ? await client.partyContact.findUnique({ where: { id: order.contactId }, select: { name: true, language: true } }) : null,
  }))
  // A later revision's mail says what changed by itself; the person's word stands on the paper then.
  const message = order.revision > 1 ? null : orderMailMessage({ language: supplierLanguageOf(people.contact?.language, people.party.language), number: purchaseOrderDocumentNumber(order.number, order.revision), recipientName: people.contact?.name ?? null, note: order.note })
  const codes = [...(outside ? [SENT_OUTSIDE] : []), ...passedCodes]
  const reason = how === 'MAIL' ? 'Passed when the order was pressed.' : OUTSIDE_REASON[how]
  const email = processEmail()
  const host: SendHost = { caller: person, link: (token) => `${email.webOrigin}/l#token=${encodeURIComponent(token)}`, system: () => system }
  try {
    const result = await sendAs(host, order.id, { version: orderVersion, message, ...(outside ? { outside: true } : {}), ...(codes.length > 0 ? { override: { codes, reason } } : {}) }, `po-going-${event.eventId}`)
    await askersHear(system, order, event.eventId)
    if ('approval' in result) return 'ASKED'
    if (result.delivery === 'failed') await tellPresser(system, order, askedById, GOING_WORDS.mail(order.number), ['MAIL_FAILED'], event.eventId)
    return 'SENT'
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    // Taken back, or sent by hand, in the same moment: that one won, and nothing is wrong.
    const again = await read()
    if (!again || again.takenBack) return 'SETTLED'
    await tellPresser(system, order, askedById, GOING_WORDS.held(order.number, error.message), codesOf(error), event.eventId)
    return 'HELD'
  }
}

async function askersHear(system: CommandCaller, order: GoingOrder, key: string): Promise<void> {
  const asked = await system.withClient((client) => client.purchaseRequest.count({ where: { status: 'CONVERTED', purchaseOrderLine: { is: { purchaseOrderId: order.id } } } }))
  if (asked === 0) return
  await command(system, { name: 'purchasing.tellAskers', idempotencyKey: `po-askers-${key}`, input: { purchaseOrderId: order.id } }, async (tools) => {
    const told = await tellAskers(tools, order)
    tools.audit({ action: 'purchasing.tellAskers', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { told } })
    return { told }
  })
}

export function orderGoesHandler(): EventHandler {
  return defineHandler({
    name: ORDER_GOES_HANDLER,
    events: ['purchase_order.going'],
    delayMs: orderWaitMs,
    async handle(event, tools) {
      // A job may run early (a retry, another clock): never before the Undo is over.
      const wait = orderWaitMs(event, serverClock.now())
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      await orderGoes(tools.caller, event)
    },
  })
}
