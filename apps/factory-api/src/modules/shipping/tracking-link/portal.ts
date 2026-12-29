import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { SHOWN_SHIPMENT_STATUSES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { PRIVACY_WORDS } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules' // N22
import { makeHeld, MAKE_HELD_WORDS } from '@nexus/factory-domain/shipping/tracking-link/rules'
import type { CommandCaller } from '../../../core/command'
import { portalOf } from '../../../platform/auth/portal/service'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { processEmail } from '../../../platform/email-out/service'
import { systemCallerOf } from '../../../platform/files/files'
import { orderPrivacy } from '../../brand-privacy/portal' // N22
import { partnerOrder, portalReader } from '../../sales/portal-orders/access'
import { readShipment } from '../store'
import { makeTrackingLinks } from './make'
// B-OP-042 (order page N6, lines-derived): the orders a shipment carries.
import { ordersOfShipment } from '../shipments/orders-of'

/**
 * "Copy tracking link" in the portal (B-W2b-170; design portal.customer.orders › Shipments: "copies the branded tracking
 * page (links.tracking) to share with a store"): POST /portal/sales-orders/:orderId/shipments/:shipmentId/tracking-link
 * (partner, portal.salesOrders.view, the party's scope). The order is the party's in the portal's company (read in the
 * partner scope, else 404); the shipment is one of that order the customer sees (packed, on the way, delivered, back);
 * an office preview changes nothing (403). ONE command as the person in the tenant's office scope (the partner role makes
 * no link): a tracking link to pass on, at most ten live per shipment; its address is in this answer only.
 */

/** A view of the request in another context (the person in the tenant's office scope): `withClient` and command() follow it. */
function asCaller(request: FastifyRequest, context: NonNullable<FastifyRequest['factoryContext']>): CommandCaller {
  const view = Object.create(request) as FastifyRequest
  view.factoryContext = context
  return view
}

export async function copyFromPortal(app: FastifyInstance, request: FastifyRequest, orderId: string, shipmentId: string, idempotencyKey: string | undefined) {
  const reader = portalReader(app, request)
  const { session } = reader
  if (session.preview) throw new ForbiddenError('A preview of the portal changes nothing.', 'Questa è solo un’anteprima del portale: qui non si cambia niente.')
  const order = await partnerOrder(request, reader, orderId)
  // N22 (session 6): the link's page names the place and its papers the address: a designer who does not see them passes no link on.
  const { sees } = await orderPrivacy(request, reader, { salesOrderId: order.id })
  if (!sees.address) throw new ForbiddenError(PRIVACY_WORDS.addressHidden[partnerLocaleOf(session.person.locale)])
  const shipment = await reader.inTenant((client) => readShipment(client, shipmentId))
  // B-OP-042 (order page N6): a shipment is on the order when it carries its garments (or was made for it); the customer's own.
  // R-18 (lead decision): the link's page still names the shipment's first order, plus "and N pieces of other orders".
  const carries = shipment ? (await reader.inTenant((client) => ordersOfShipment(client, shipment))).includes(order.id) : false
  if (!shipment || !carries || shipment.partyId !== session.partyId || shipment.companyId !== session.company.id || !SHOWN_SHIPMENT_STATUSES.includes(shipment.status)) {
    throw new NotFoundError('Shipment not found.', 'La spedizione non si trova.')
  }
  const auth = officeAuthOf(app)
  const held = makeHeld(shipment, auth.clock.now())
  if (held) throw new InvalidStateError(MAKE_HELD_WORDS[held])
  const person = asCaller(request, portalOf(app).auth.contextFor(request, session.tenantId, session.userId))
  const made = await makeTrackingLinks({
    caller: person,
    delivery: systemCallerOf(request)(session.tenantId),
    email: processEmail(),
    clock: auth.clock,
    linkUrl: (token) => auth.link('/l', token),
    shipment,
    via: 'PORTAL',
    to: [],
    sender: null,
    createdById: session.userId,
    idempotencyKey,
  })
  const link = made.links[0]
  if (!link) throw new InvalidStateError('No tracking link was made: try again.', 'Il link di tracking non è stato fatto: riprovate.')
  return { link: { id: link.id, expiresAt: link.expiresAt }, url: made.url }
}
