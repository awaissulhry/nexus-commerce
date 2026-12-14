/**
 * IB-3 (N11) — the two bars under the Arrivals strip (boards I01, I07, I40), so each part's number matches the list it
 * filters (eta=<part>):
 *   Arriving — shipments on the way (not arrived yet: Draft, Expected, In transit), their units still to come, and how
 *              many are in each ETA part (late · today · week · later · none, etaBucketWhere).
 *   Today    — shipments due today (Rome day) that arrived and that are not here yet, and the units received today.
 */
import prisma from '../../db.js'
import { dayStart } from './inbound-arrivals-tiles.js'
import { ETA_BUCKETS, etaBucketWhere, type EtaBucket } from './inbound-shipment.service.js'

const ON_THE_WAY = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT'] as const

export interface ArrivingBar {
  arriving: { shipments: number; units: number; parts: Record<EtaBucket, number> }
  today: { due: number; arrived: number; notHere: number; unitsIn: number }
}

export async function arrivingBar(now = new Date()): Promise<ArrivingBar> {
  const onTheWay = { deletedAt: null, status: { in: [...ON_THE_WAY] } }
  const todayStart = dayStart(now)
  const tomorrow = dayStart(new Date(todayStart.getTime() + 36 * 3_600_000))
  const [parts, lines, due, notHere, received] = await Promise.all([
    Promise.all(ETA_BUCKETS.map((b) => prisma.inboundShipment.count({ where: { AND: [onTheWay, etaBucketWhere(b, now)] } }))),
    prisma.inboundShipmentItem.findMany({ where: { inboundShipment: onTheWay }, select: { quantityExpected: true, quantityReceived: true } }),
    prisma.inboundShipment.count({ where: { deletedAt: null, status: { not: 'CANCELLED' }, expectedAt: { gte: todayStart, lt: tomorrow } } }),
    prisma.inboundShipment.count({ where: { ...onTheWay, expectedAt: { gte: todayStart, lt: tomorrow } } }),
    prisma.inboundReceipt.aggregate({ where: { receivedAt: { gte: todayStart, lt: tomorrow }, inboundShipmentItem: { inboundShipment: { deletedAt: null } } }, _sum: { quantity: true } }),
  ])
  return {
    arriving: {
      shipments: parts.reduce((a, b) => a + b, 0),
      units: lines.reduce((n, l) => n + Math.max(l.quantityExpected - l.quantityReceived, 0), 0),
      parts: Object.fromEntries(ETA_BUCKETS.map((b, i) => [b, parts[i]])) as Record<EtaBucket, number>,
    },
    today: { due, arrived: due - notHere, notHere, unitsIn: received._sum.quantity ?? 0 },
  }
}
