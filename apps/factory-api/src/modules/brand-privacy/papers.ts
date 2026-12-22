import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { PORTAL_PRIVATE_DETAILS_VIEW } from '@nexus/factory-domain/brand-privacy/permissions'
import { designerSees, isBrandPaper } from '@nexus/factory-domain/brand-privacy/rules'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { orderIdsOfShipments } from '../shipping/shipments/orders-of'
import { openSharesOf, recordRefsOf } from './facts'

/**
 * N22 (owner round 2026-12-17, session 6): the papers of a shipment (a delivery note, a label, a packing list; the customer's own label of a
 * package it asked for) print where it goes, so
 * the brand's designer opens them only when the Admin shares the addresses: always, or on an order the shipment carries. Asked by the ONE
 * wall of every portal read of files (platform/files/content-wall walledForOutside) and by the customer's documents.
 * Only the brand's papers (factory-domain isBrandPaper): a DDT to a workshop or a supplier is none, and its readers keep it.
 */

type Client = FactoryClient | Prisma.TransactionClient

/** The records whose files are a shipment's papers. */
const SHIPPING_RECORDS: readonly string[] = Object.freeze(['Shipment', 'Ddt', 'Parcel', 'Package'])

/** The ids among `fileIds` this portal person does not open (`client` reads the tenant). Anyone but a portal person: none. */
export async function shippingPapersHeld(client: Client, reader: { readonly actor: Actor; readonly partyId: string }, fileIds: Iterable<string>): Promise<Set<string>> {
  const wanted = [...new Set([...fileIds].filter((id) => isUuid(id)))]
  if (reader.actor.audience !== 'partner' || wanted.length === 0) return new Set()
  const { partyId } = reader
  const files = (await client.storedFile.findMany({ where: { id: { in: wanted }, recordType: { in: [...SHIPPING_RECORDS] } }, select: { id: true, companyId: true, recordType: true, recordId: true } })).filter(
    (file) => !can(reader.actor, PORTAL_PRIVATE_DETAILS_VIEW, { companyId: file.companyId, partyId }),
  )
  if (files.length === 0) return new Set()
  // A DDT to a workshop or a supplier is no brand paper.
  const ddtIds = files.filter((file) => file.recordType === 'Ddt').map((file) => file.recordId)
  const ddts = ddtIds.length > 0 ? await client.ddt.findMany({ where: { id: { in: ddtIds } }, select: { id: true, shipmentId: true, sourceType: true } }) : []
  const ddtOf = new Map(ddts.map((ddt) => [ddt.id, ddt]))
  const papers = files.filter((file) => isBrandPaper(file.recordType, ddtOf.get(file.recordId)))
  if (papers.length === 0) return new Set()
  const shares = (await openSharesOf(client, partyId)).filter((share) => share.what === 'ADDRESS')
  if (shares.length === 0) return new Set(papers.map((file) => file.id))
  if (shares.some((share) => share.recordId === null)) return new Set()
  // Shared on one order: the papers of the shipments that carry it.
  const idsOf = (recordType: string) => papers.filter((file) => file.recordType === recordType).map((file) => file.recordId)
  const shipmentOf = new Map<string, string>(idsOf('Shipment').map((id) => [id, id]))
  for (const id of idsOf('Ddt')) if (ddtOf.get(id)?.shipmentId) shipmentOf.set(id, ddtOf.get(id)!.shipmentId!)
  for (const parcel of await client.parcel.findMany({ where: { id: { in: idsOf('Parcel') } }, select: { id: true, shipmentId: true } })) shipmentOf.set(parcel.id, parcel.shipmentId)
  const shipments = await client.shipment.findMany({ where: { id: { in: [...new Set(shipmentOf.values())] }, partyId }, select: { id: true, salesOrderId: true } })
  const ordersOf = await orderIdsOfShipments(client, shipments)
  const opened = new Map<string, boolean>()
  for (const shipment of shipments) {
    const records = (await Promise.all((ordersOf.get(shipment.id) ?? []).map((salesOrderId) => recordRefsOf(client, { salesOrderId })))).flat()
    opened.set(shipment.id, designerSees({ isDesigner: true, shares, records }).address)
  }
  // The customer's own label for a package it asked for: the orders whose pieces it holds.
  const packageIds = idsOf('Package')
  const asked = packageIds.length > 0 ? await client.packageLine.findMany({ where: { packageId: { in: packageIds }, partyId, takenOutAt: null }, select: { packageId: true, salesOrderLineId: true } }) : []
  const lines = asked.length > 0 ? await client.salesOrderLine.findMany({ where: { id: { in: [...new Set(asked.map((line) => line.salesOrderLineId))] }, partyId }, select: { id: true, orderId: true } }) : []
  const orderOf = new Map(lines.map((line) => [line.id, line.orderId]))
  for (const packageId of new Set(packageIds)) {
    const orderIds = new Set(asked.flatMap((line) => (line.packageId === packageId && orderOf.has(line.salesOrderLineId) ? [orderOf.get(line.salesOrderLineId)!] : [])))
    const records = (await Promise.all([...orderIds].map((salesOrderId) => recordRefsOf(client, { salesOrderId })))).flat()
    opened.set(packageId, designerSees({ isDesigner: true, shares, records }).address)
  }
  return new Set(papers.filter((file) => opened.get(file.recordType === 'Package' ? file.recordId : (shipmentOf.get(file.recordId) ?? '')) !== true).map((file) => file.id))
}
