import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { hasTestLabel } from '@nexus/factory-domain/shipping/exceptions/rules'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import type { CommandCaller } from '../../../core/command'
import type { Clock } from '../../../core/time'
import type { EmailRuntime } from '../../../platform/email-out/service'
import { companyNewsReady } from '../../../platform/email-out/outbound'
import type { ShipmentHeader } from '../store'
import { noticeInside } from '../notices/notices'
import { makeTrackingLinks } from './make'
import { recipientsOf } from './office'

/**
 * The mail that the goods left (B-W2b-170; LOG-062; plan "a SHIPMENT_TRACK link made when a shipment leaves"): each of the customer's ACTIVE ORDERS
 * contacts gets ONE mail with the parcel's own page and, beside it, the papers' own link (once per address: a repeated event finds the link and mails
 * nothing; a suppressed address is skipped). A customer with no such contact gets nothing (the office sends it from the shipment's Tracking &
 * delivery tab). While the site's shipping notice is switched on, the mail lists the parcels too and stands as the notice. The worker's job of the goods leaving calls it before it mails the papers to whoever has no link to them yet
 * (../documents/handler): one job, so nobody gets two mails for one parcel. The command takes a key made from the event, so a repeated job answers
 * from its receipt. Mail goes through the company's mail account: FAKE locally and in tests.
 */
export async function mailParcelLeft(run: { readonly caller: CommandCaller; readonly email: () => EmailRuntime; readonly clock: Clock }, event: { readonly eventId: string }, shipment: ShipmentHeader): Promise<void> {
  // Delivered before the job ran: the link still goes (the page answers until 60 days after delivery).
  if (shipment.status !== 'SHIPPED' && shipment.status !== 'DELIVERED') return
  // B-W2b-398: a shipment that left with TEST labels (test mode, B-W2b-390) mails nothing: no customer gets a TEST tracking number.
  const parcels = await run.caller.withClient((client) => client.parcel.findMany({ where: { shipmentId: shipment.id }, select: { carrierParcelId: true, trackingNumber: true } }))
  if (hasTestLabel(parcels)) return
  const to = (await recipientsOf(run.caller, shipment.partyId)).map(({ email: address, contactId, language }) => ({ email: address, contactId, language }))
  if (to.length === 0) return
  // No mail can go from this company: the task of the papers' link says it (documents/by-hand.ts); nothing to try again here.
  if (!(await run.caller.withClient((client) => companyNewsReady(client, shipment.companyId)))) return
  const email = run.email()
  try {
    await makeTrackingLinks({
      caller: run.caller,
      delivery: run.caller,
      email,
      clock: run.clock,
      linkUrl: (token) => `${email.webOrigin}/l#token=${encodeURIComponent(token)}`,
      shipment,
      via: 'SHIPPED',
      to,
      sender: null,
      createdById: SYSTEM_ACTOR_ID,
      idempotencyKey: `tracking-link:${event.eventId}`,
      causationId: event.eventId,
      notice: noticeInside,
    })
  } catch (error) {
    // The shipment moved on before the job ran (cancelled cannot happen after SHIPPED; delivered 60 days ago is long past).
    if (error instanceof InvalidStateError) return
    throw error
  }
}
