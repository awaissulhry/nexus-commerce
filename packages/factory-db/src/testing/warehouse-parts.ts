import { seed as seedAuth } from '../../seed/auth'
import { seedUuid, type SeedContext } from '../seeding'
import { seedOrderWorkflow } from './order-workflow'

/**
 * Pieces of a shipment that left our warehouse on their own (…_shipping_warehouse_parts_guards): a row of each new table for the tests. No
 * CLI seed writes them. The generated isolation test writes them with this fixture in each tenant. Per tenant of seed/shipping.ts and
 * testing/order-workflow.ts (run before it: the warehouse site):
 *
 *   ShipmentWarehouseLeg        SEED-SH-0001 (it left) goes through the warehouse site and arrived there
 *   ShipmentWarehousePart       two sendings of one piece each: the first, the plain one a generated copy may repeat, to a made-up rider with
 *                               our own driver; the second waits for its line (a copied line goes to it)
 *   ShipmentWarehousePartLine   the first one's piece
 *   Shipment                    SEED-SH-FREE, an empty DRAFT with no leg: a copied leg goes to it
 *
 * Written as the app does, in the office scope. Idempotent: each row is inserted once. Every name is made up.
 */

const AT = new Date('2026-12-22T09:00:00.000Z')

export interface WarehousePartsFixture {
  readonly shipmentId: string
  readonly ids: { readonly leg: string; readonly first: string; readonly second: string; readonly line: string }
}

export async function seedWarehouseParts(context: SeedContext): Promise<WarehousePartsFixture> {
  const { db, namespace } = context
  const people = await seedAuth(context)
  const made = await seedOrderWorkflow(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const first = (key: string): string => `00000000${base(`warehouse-parts:${key}`).slice(8)}`
  const later = (key: string): string => `ffffffff${base(`warehouse-parts:${key}`).slice(8)}`
  const ids = { leg: later('leg'), first: first('one'), second: later('two'), line: first('one:line') }
  const shipmentId = made.shipmentIds.shipped
  await db.withScope({ audience: 'office', tenantId: base('tenant'), actorId: people.ownerId }, async (client) => {
    if (await client.shipmentWarehousePart.findUnique({ where: { id: ids.first }, select: { id: true } })) return
    await client.$transaction(async (tx) => {
      const where = { companyId: made.companyId, siteId: made.siteId, partyId: made.partyId, shipmentId }
      await tx.shipmentWarehouseLeg.create({ data: { id: ids.leg, ...where, warehouseSiteId: made.warehouseSiteId, createdAt: AT, updatedAt: AT, createdById: people.ownerId }, select: { id: true } })
      await tx.shipmentWarehouseLeg.update({ where: { id: ids.leg }, data: { arrivedAt: AT, arrivedById: people.ownerId, version: { increment: 1 } }, select: { id: true } })
      const part = { ...where, warehouseSiteId: made.warehouseSiteId, pieces: 1, shipTo: { name: 'Made-up Rider', line1: 'Demo Lane 2', postalCode: '00000', city: 'Seedport', country: 'IT' }, transportBy: 'SENDER' as const, packages: 1, grossWeightKg: '1.5', sentAt: AT, sentById: people.ownerId, createdAt: AT, updatedAt: AT }
      await tx.shipmentWarehousePart.create({ data: { id: ids.first, ...part, seq: 1 }, select: { id: true } })
      await tx.shipmentWarehousePart.create({ data: { id: ids.second, ...part, seq: 2 }, select: { id: true } })
      const left = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { salesOrderId: true, shipTo: true } })
      await tx.shipment.create({ data: { id: later('free'), companyId: made.companyId, siteId: made.siteId, partyId: made.partyId, salesOrderId: left.salesOrderId, number: 'SEED-SH-FREE', transportBy: 'SENDER', shipTo: left.shipTo as object, createdAt: AT, updatedAt: AT, createdById: people.ownerId }, select: { id: true } })
      const line = await tx.shipmentLine.findFirstOrThrow({ where: { shipmentId }, select: { id: true, serials: { select: { serial: true }, orderBy: { serial: 'asc' }, take: 1 } }, orderBy: { id: 'asc' } })
      await tx.shipmentWarehousePartLine.create({ data: { id: ids.line, siteId: made.siteId, partyId: made.partyId, shipmentId, partId: ids.first, shipmentLineId: line.id, quantity: 1, serials: line.serials.map((row) => row.serial), createdAt: AT }, select: { id: true } })
    })
  })
  return { shipmentId, ids }
}
