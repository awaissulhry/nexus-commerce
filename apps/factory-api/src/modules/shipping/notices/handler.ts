import { undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { events as shippingEvents } from '@nexus/factory-domain/shipping/events'
import { serverClock, type Clock } from '../../../core/time'
import { processEmail, type EmailRuntime } from '../../../platform/email-out/service'
import { companyNewsReady } from '../../../platform/email-out/outbound'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { sendNotice } from './notices'

/**
 * The worker's handler of the goods leaving for the shipping notice (B-W2b-398; LOG-061): shipment.status_changed → SHIPPED
 * sends the notice to the customer's ACTIVE orders contacts only while the site's switch ShippingSettings.customerNoticeOn is
 * on (OFF by default: the Owner's rule of 11-13), never for a shipment with a TEST label, once per leaving (noticeHeld: SENT; the
 * command's key is the event's; a held notice writes nothing). It waits the Undo's seconds (undoNoticeWaitMs) and reads the shipment again
 * (noticeHeld): one taken back by then has not left, and nothing is sent. FAKE e-mail locally and in tests.
 */

export const CUSTOMER_NOTICE_HANDLER = 'shipping.customerNotice'

const statusChanged = shippingEvents.find((event) => event.type === 'shipment.status_changed')!.payload

export function customerNoticeHandler(runtime: { readonly email?: () => EmailRuntime; readonly clock?: Clock } = {}): EventHandler {
  const email = runtime.email ?? processEmail
  const clock = runtime.clock ?? serverClock
  return defineHandler({
    name: CUSTOMER_NOTICE_HANDLER,
    queue: 'mail-sends', // it visits the mail service itself
    events: ['shipment.status_changed'],
    delayMs: undoNoticeWaitMs,
    async handle(event, tools) {
      const payload = statusChanged.parse(event.payload)
      if (payload.to !== 'SHIPPED') return
      // owr-ov-dundo (BLOCKS D47): a delivery or a return undone is no leaving (the goods left before).
      if (payload.from === 'DELIVERED' || payload.from === 'RETURNED') return
      // No mail can go from this company: the task of the papers' link says it (documents/by-hand.ts); nothing to try again here.
      const ready = await tools.caller.withClient(async (client) => {
        const shipment = await client.shipment.findUnique({ where: { id: payload.shipmentId }, select: { companyId: true } })
        return shipment !== null && (await companyNewsReady(client, shipment.companyId))
      })
      if (!ready) return
      await sendNotice({ caller: tools.caller, delivery: tools.caller, email: email(), clock, shipmentId: payload.shipmentId, automatic: true, sender: null, idempotencyKey: `customer-notice:${payload.shipmentId}:${event.eventId}`, causationId: event.eventId })
    },
  })
}
