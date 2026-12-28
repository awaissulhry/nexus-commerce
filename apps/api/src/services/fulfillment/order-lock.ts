/**
 * The locks of a change to an order that its parcels must not run into (the address, the size): no parcel is born, no label is
 * bought and no parcel leaves while it runs. Always in this order: the lock of the shipment creator, the order, its parcels. A
 * label claim waits for the change, then finds a newer version of the parcel and is refused (label-attempt.ts).
 */
import type { Prisma } from '@prisma/client'

/** The first of them alone: who sends this order, a parcel of our own (createOrderShipmentInTx) or Amazon for us (amazon-mcf.service.ts). */
export async function lockWhoShips(tx: Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>, orderId: string): Promise<void> {
  const [scope] = await tx.$queryRaw`SELECT COALESCE(NULLIF(current_setting('nexus.workspace_id', true), ''), '') AS "workspaceId"` as Array<{ workspaceId: string }>
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['nexus-shipment-create', scope?.workspaceId ?? '', orderId])}, 0))`
}

export async function lockOrderAndParcels(tx: Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>, orderId: string): Promise<void> {
  await lockWhoShips(tx, orderId)
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM "Shipment" WHERE "orderId" = ${orderId} FOR UPDATE`
}
