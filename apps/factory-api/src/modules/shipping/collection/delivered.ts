import { z } from 'zod'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { COLLECTED_WORDS } from '@nexus/factory-domain/shipping/collection/rules'
import { leavingStands, undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { command } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
// owb- (order workflow, S3 ss1): a shipment through our warehouse first.
import { legOf } from '../warehouse-leg/store'

/**
 * The customer's collection is its delivery (B-W2b-395; LOG-053; Incoterms 2020 EXW and FCA at our premises: the risk passes
 * when the customer's carrier takes the goods). Handler `shipping.collectionDelivered` (worker): shipment.status_changed to
 * SHIPPED of a shipment the customer collects (transportBy RECIPIENT; W1's leaving command refused it without who collected,
 * the plate and the signed DDT) → ONE command: a MANUAL tracking event DELIVERED of the whole shipment at the time it left,
 * the shipment DELIVERED then, W1's shipment.tracking_recorded and shipment.status_changed (the order follows, as for a
 * delivery typed by hand). It waits the Undo's seconds and reads the shipment again: a leaving taken back by then is no arrival. Keyed by
 * the leaving (its event): once for each, also for goods that came back and left again. "Undo delivered" says SHIPPED too: that is no
 * new leaving. Any other shipment, or one that moved on meanwhile: nothing.
 */

export const COLLECTION_DELIVERED_HANDLER = 'shipping.collectionDelivered'

const payloadSchema = z.object({ shipmentId: z.uuid(), from: z.string().optional(), to: z.string() })
/** Back on its way after an arrival or a return: no leaving. */
const NO_LEAVING: readonly (string | undefined)[] = ['DELIVERED', 'RETURNED']

export function collectionDeliveredHandler(): EventHandler {
  return defineHandler({
    name: COLLECTION_DELIVERED_HANDLER,
    events: ['shipment.status_changed'],
    attempts: 5,
    delayMs: undoNoticeWaitMs,
    async handle(event, { caller }) {
      const payload = payloadSchema.parse(event.payload)
      if (payload.to !== 'SHIPPED' || NO_LEAVING.includes(payload.from)) return
      const found = await caller.withClient((client) => client.shipment.findUnique({ where: { id: payload.shipmentId }, select: { status: true, transportBy: true, shippedAt: true } }))
      if (!found || found.transportBy !== 'RECIPIENT' || found.status !== 'SHIPPED' || !leavingStands(found, event)) return
      await command(caller, { name: 'shipping.collectionDelivered', idempotencyKey: `collection-delivered:${payload.shipmentId}:${event.eventId}`, input: { shipmentId: payload.shipmentId }, causationId: event.eventId }, async (tools) => {
        const rows = await tools.tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "Shipment" WHERE id = ${payload.shipmentId}::uuid FOR UPDATE`
        const shipment = await tools.tx.shipment.findUniqueOrThrow({ where: { id: payload.shipmentId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, transportBy: true, shippedAt: true } })
        // owb- (order workflow, S3 ss1; G9): a shipment through our warehouse first is delivered only after Send on — never here.
        const leg = await legOf(tools.tx, shipment.id)
        if (rows[0]?.status !== 'SHIPPED' || !leavingStands({ status: 'SHIPPED', shippedAt: shipment.shippedAt }, event) || shipment.transportBy !== 'RECIPIENT' || (leg && leg.forwardedAt === null)) {
          tools.audit({ action: 'shipping.collectionDelivered', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { moved: false, status: rows[0]?.status ?? null } })
          return { moved: false }
        }
        const at = shipment.shippedAt ?? tools.now
        const eventId = newId()
        await tools.tx.trackingEvent.create({
          data: { id: eventId, siteId: shipment.siteId, partyId: shipment.partyId, shipmentId: shipment.id, parcelId: null, status: 'DELIVERED', description: COLLECTED_WORDS, location: null, occurredAt: at, recordedAt: tools.now, source: 'MANUAL', externalEventId: null, createdById: null },
          select: { id: true },
        })
        await tools.tx.shipment.update({ where: { id: shipment.id }, data: { status: 'DELIVERED', deliveredAt: at }, select: { id: true } })
        tools.audit({ action: 'shipping.collectionDelivered', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { status: 'SHIPPED' }, after: { moved: true, status: 'DELIVERED', at: toUtcIso(at), trackingEventId: eventId } })
        tools.emit({ type: 'shipment.tracking_recorded', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, number: shipment.number, events: 1, status: 'DELIVERED', source: 'MANUAL', partyId: shipment.partyId /* B-SA-004 */ } })
        tools.emit({ type: 'shipment.status_changed', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, number: shipment.number, from: 'SHIPPED', to: 'DELIVERED', partyId: shipment.partyId /* B-SA-004 */ } })
        return { moved: true }
      })
    },
  })
}
