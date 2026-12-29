import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'

/*
 * It imports no module: the walls ask it too (platform/files/content-wall by shipments/orders-of), and from sales/portal-orders/store the way led
 * in a circle back to them.
 */

/** Each shipment's live DDT (the newest one not cancelled): number and date. */
export async function liveDdts(db: FactoryClient | CommandTx, shipmentIds: readonly string[]): Promise<Map<string, { number: string; date: BusinessDate }>> { // owb-po-f1b: also inside a command (the claim link)
  if (shipmentIds.length === 0) return new Map()
  const ddts = await db.ddt.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: { id: true, shipmentId: true, number: true, documentDate: true, issuedAt: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }] })
  if (ddts.length === 0) return new Map()
  const cancelled = new Set((await db.ddtCancellation.findMany({ where: { ddtId: { in: ddts.map((row) => row.id) } }, select: { ddtId: true } })).map((row) => row.ddtId))
  const live = new Map<string, { number: string; date: BusinessDate }>()
  for (const ddt of ddts) if (ddt.shipmentId && !cancelled.has(ddt.id) && !live.has(ddt.shipmentId)) live.set(ddt.shipmentId, { number: ddt.number, date: ddt.documentDate.toISOString().slice(0, 10) })
  return live
}
