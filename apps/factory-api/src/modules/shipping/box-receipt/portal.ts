import { boxesNamedFor } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { SHOWN_SHIPMENT_STATUSES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { PORTAL_BOXES_RECEIVE } from '@nexus/factory-domain/shipping/box-receipt/permissions'
import type { CommandTools } from '../../../core/command'
import { ifNothingChanged } from '../../../core/nothing-changed'
import { portalOf } from '../../../platform/auth/portal/service'
import { portalReader, type PortalReader } from '../../sales/portal-orders/access'
import { readShipment, type ShipmentHeader } from '../store'
import { again } from './again'
import { receiveInCommand, undoInCommand, type BoxPerson } from './receive'
import { boxCodeOf, boxesOf, noBox, type BoxesView, type BoxReader, type BoxShipment } from './store'

/**
 * The brand's side of its boxes. The wall: a shipment is found in the PARTNER scope (row-level security: the party's rows only), of
 * the portal's company, with a status the customer sees; anything else answers as an unknown one. Only then the tenant's scope is
 * read or written for that one shipment, and the command checks the party again. The write runs as the person (the precedent:
 * ../warehouse-leg/portal.ts). A preview of the portal by the office marks nothing.
 */

const SHIPMENT = { id: true, companyId: true, siteId: true, partyId: true, status: true, deliveredAt: true, number: true, salesOrderId: true } as const

/** Whether this portal person may receive its organisation's boxes (never a preview). For the order's Shipments read too. */
export const portalBoxReader = (reader: PortalReader): BoxReader => {
  const { session, actor } = reader
  const may = !session.preview && can(actor, PORTAL_BOXES_RECEIVE, { companyId: session.company.id, partyId: session.partyId })
  return { door: 'portal', partyId: session.partyId, personId: session.userId, mayReceive: () => may }
}

const viewOf = async (reader: PortalReader, shipment: BoxShipment, now: Date): Promise<BoxesView> => (await reader.inTenant(async (client) => boxesNamedFor(client, await boxesOf(client, [(await readShipment(client, shipment.id)) ?? shipment], portalBoxReader(reader), now), reader.locale))).get(shipment.id)!

/** GET /portal/boxes/by-code. */
export async function portalBoxByCode(app: FastifyInstance, request: FastifyRequest, code: string) {
  const reader = portalReader(app, request)
  const { session } = reader
  const { numbers, seq } = boxCodeOf(code)
  const shipment = await request.withClient((client) =>
    client.shipment.findFirst({ where: { number: { in: numbers }, partyId: session.partyId, companyId: session.company.id, status: { in: [...SHOWN_SHIPMENT_STATUSES] }, parcels: { some: { seq } } }, select: SHIPMENT }),
  )
  if (!shipment || shipment.partyId !== session.partyId) throw noBox()
  return { number: shipment.number, seq, orderId: shipment.salesOrderId, boxes: await viewOf(reader, shipment, portalOf(app).auth.clock.now()) }
}

async function act(
  app: FastifyInstance,
  request: FastifyRequest,
  shipmentId: string,
  name: `${string}.${string}`,
  input: Record<string, string | null>,
  idempotencyKey: string | undefined,
  work: (tools: CommandTools, current: ShipmentHeader, person: BoxPerson) => Promise<unknown>,
): Promise<BoxesView> {
  const reader = portalReader(app, request)
  const { session } = reader
  const locale: 'en' | 'it' = session.person.locale === 'it' ? 'it' : 'en'
  if (session.preview) throw new ForbiddenError(locale === 'it' ? "Un'anteprima del portale non segna nulla." : 'A preview of the portal marks nothing.', 'Un’anteprima del portale non segna nulla.')
  const shipment = isUuid(shipmentId)
    ? await request.withClient((client) => client.shipment.findFirst({ where: { id: shipmentId, partyId: session.partyId, companyId: session.company.id, status: { in: [...SHOWN_SHIPMENT_STATUSES] } }, select: SHIPMENT }))
    : null
  if (!shipment || shipment.partyId !== session.partyId) throw new NotFoundError('Shipment not found.')
  const { auth } = portalOf(app)
  const person: BoxPerson = { door: 'portal', userId: session.userId, locale }
  await again(() =>
    auth.command(auth.contextFor(request, session.tenantId, session.userId), { name, idempotencyKey, input: { shipmentId, ...input, sessionId: session.id }, record: { type: 'Shipment', id: shipment.id } }, async (tools) => {
      const current = await readShipment(tools.tx, shipment.id)
      // Read again in the tenant's scope: still the party's own (the brand wall holds inside the command too).
      if (!current || current.partyId !== session.partyId) throw new NotFoundError('Shipment not found.')
      await work(tools, current, person)
      return { shipmentId: current.id }
    }),
  ).catch(ifNothingChanged(() => null))
  return viewOf(reader, shipment, auth.clock.now())
}

/** POST /portal/shipments/:shipmentId/boxes/:parcelId/received, and …/boxes/received for every box still to come. */
export const portalReceive = (app: FastifyInstance, request: FastifyRequest, shipmentId: string, parcelId: string | null, idempotencyKey?: string): Promise<BoxesView> =>
  act(app, request, shipmentId, 'shipping.boxReceived', { parcelId }, idempotencyKey, (tools, current, person) => receiveInCommand(tools, current, parcelId, person))

/** POST /portal/shipments/:shipmentId/boxes/:parcelId/scanned: the box in front of the person marks itself; the last one waits for their press. */
export const portalScanned = (app: FastifyInstance, request: FastifyRequest, shipmentId: string, parcelId: string, idempotencyKey?: string): Promise<BoxesView> =>
  act(app, request, shipmentId, 'shipping.boxScanned', { parcelId }, idempotencyKey, (tools, current, person) => receiveInCommand(tools, current, parcelId, person, { byScan: true }))

/** POST /portal/shipments/:shipmentId/boxes/:parcelId/received/undo. */
export const portalUndo = (app: FastifyInstance, request: FastifyRequest, shipmentId: string, parcelId: string, idempotencyKey?: string): Promise<BoxesView> =>
  act(app, request, shipmentId, 'shipping.boxReceivedUndone', { parcelId }, idempotencyKey, (tools, current, person) => undoInCommand(tools, current, parcelId, person))
