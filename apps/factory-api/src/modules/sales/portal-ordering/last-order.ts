import type { FactoryClient } from '@nexus/factory-db'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'
import { companyZone } from '../../../core/zones'

/**
 * The last order of a customer with a product, and its lines of that product: what "Order again" copies with one press. Its OWN orders only
 * (its party, this portal's company), never a cancelled one, never a fee or a line taken out. Read in the tenant's scope, for products of the
 * customer's own catalogue read; no price, no office number.
 */
export interface LastOrder {
  readonly orderId: string
  readonly lineIds: string[]
  readonly yourNumber: CustomerNumber | null
  readonly day: BusinessDate
  readonly pieces: number
}

export async function lastOrdersOf(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly styleIds: readonly string[] }): Promise<Map<string, LastOrder>> {
  const out = new Map<string, LastOrder>()
  if (input.styleIds.length === 0) return out
  const mine = { partyId: input.partyId, companyId: input.companyId, kind: { not: 'FEE' as const }, takenOut: false }
  const newest = await db.salesOrderLine.findMany({
    where: { ...mine, styleId: { in: [...new Set(input.styleIds)] }, order: { status: { not: 'CANCELLED' } } },
    select: { styleId: true, orderId: true, order: { select: { customerSeq: true, createdAt: true } } },
    orderBy: [{ order: { createdAt: 'desc' } }, { orderId: 'desc' }],
    distinct: ['styleId'],
  })
  if (newest.length === 0) return out
  const lines = await db.salesOrderLine.findMany({
    where: { ...mine, OR: newest.map((row) => ({ orderId: row.orderId, styleId: row.styleId })) },
    select: { id: true, styleId: true, orderId: true, quantity: true },
    orderBy: [{ orderId: 'asc' }, { seq: 'asc' }],
  })
  const zone = await companyZone(db, input.companyId)
  for (const row of newest) {
    const own = lines.filter((line) => line.orderId === row.orderId && line.styleId === row.styleId)
    out.set(row.styleId, { orderId: row.orderId, lineIds: own.map((line) => line.id), yourNumber: customerNumberOf('ORDER', row.order.customerSeq), day: businessDate(row.order.createdAt, zone), pieces: own.reduce((sum, line) => sum + line.quantity, 0) })
  }
  return out
}
