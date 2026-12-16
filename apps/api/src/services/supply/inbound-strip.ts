/**
 * ISR v2 IN-1 — the Inbound flow strip (boards I00, I00P): one block on GET /fulfillment/inbound/kpis (`strip`), so the
 * strip and the menu badges read the same numbers.
 *
 *   expected   Draft + Expected (SUBMITTED) shipments; dueToday = of those, ETA today (Rome day)
 *   inTransit  IN_TRANSIT shipments; late = ETA before today (Rome day); units = units still to come on them
 *   receiving  Arrived + Receiving + Partly received; notStarted = none of their units received yet
 *   qc         held + failed units on shipments not closed; over7d = of those, held longer than 7 days (= kpis.second)
 *   done       Received, Reconciled, Closed, Cancelled in the last 30 days (closedAt, else updatedAt; board I04) = the list's
 *              stage done + doneDays=30; closedShort = closed with a line short
 *   late       on the way (Draft, Expected, In transit) with ETA before today = the list's eta=late on those stages;
 *              oldestDays = Rome days from the oldest ETA to today
 *   problems   open problems (New + Acknowledged, RULINGS L2) and the money at stake per currency (= kpis.second)
 *
 * A shipment in the bin counts nowhere.
 */
import prisma from '../../db.js'
import { dayStart, type ArrivalsSecondLines } from './inbound-arrivals-tiles.js'
import { DONE_STATUSES } from './inbound-shipment.service.js'

const DAY_MS = 86_400_000
export const DONE_DAYS = 30
const ON_THE_WAY = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT'] as const
const RECEIVING = ['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] as const

export interface InboundStrip {
  expected: { count: number; dueToday: number }
  inTransit: { count: number; late: number; units: number }
  receiving: { count: number; notStarted: number }
  qc: { units: number; over7d: number }
  done: { count: number; closedShort: number; days: number }
  late: { count: number; oldestDays: number | null }
  problems: { open: number; atStake: Array<{ currencyCode: string; cents: number }>; unpriced: number }
}

/** Whole Rome days from the day of `from` to the day of `to`. */
function romeDays(from: Date, to: Date): number {
  return Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / DAY_MS)
}

/** The strip's "late": on the way (Draft, Expected, In transit) with ETA before today. FB-3c lateUrgent counts on this same set. */
export function stripLateWhere(now = new Date()) {
  return { deletedAt: null, status: { in: [...ON_THE_WAY] }, expectedAt: { lt: dayStart(now) } }
}

export async function inboundStrip(second: ArrivalsSecondLines, now = new Date()): Promise<InboundStrip> {
  const today = dayStart(now)
  const tomorrow = dayStart(new Date(today.getTime() + 36 * 3_600_000))
  const since = new Date(now.getTime() - DONE_DAYS * DAY_MS)
  const live = { deletedAt: null }

  const [expected, dueToday, inTransit, inTransitLate, inTransitLines, receiving, done, late] = await Promise.all([
    prisma.inboundShipment.count({ where: { ...live, status: { in: ['DRAFT', 'SUBMITTED'] } } }),
    prisma.inboundShipment.count({ where: { ...live, status: { in: ['DRAFT', 'SUBMITTED'] }, expectedAt: { gte: today, lt: tomorrow } } }),
    prisma.inboundShipment.count({ where: { ...live, status: 'IN_TRANSIT' } }),
    prisma.inboundShipment.count({ where: { ...live, status: 'IN_TRANSIT', expectedAt: { lt: today } } }),
    prisma.inboundShipmentItem.findMany({
      where: { inboundShipment: { ...live, status: 'IN_TRANSIT' } },
      select: { quantityExpected: true, quantityReceived: true },
    }),
    prisma.inboundShipment.findMany({
      where: { ...live, status: { in: [...RECEIVING] } },
      select: { items: { select: { quantityReceived: true } } },
    }),
    prisma.inboundShipment.findMany({
      where: {
        ...live,
        status: { in: [...DONE_STATUSES] },
        OR: [{ closedAt: { gte: since } }, { closedAt: null, updatedAt: { gte: since } }],
      },
      select: { status: true, items: { select: { quantityExpected: true, quantityReceived: true } } },
    }),
    prisma.inboundShipment.findMany({
      where: stripLateWhere(now),
      orderBy: { expectedAt: 'asc' },
      select: { expectedAt: true },
    }),
  ])

  return {
    expected: { count: expected, dueToday },
    inTransit: {
      count: inTransit,
      late: inTransitLate,
      units: inTransitLines.reduce((n, l) => n + Math.max(l.quantityExpected - l.quantityReceived, 0), 0),
    },
    receiving: {
      count: receiving.length,
      notStarted: receiving.filter((s) => s.items.every((i) => i.quantityReceived === 0)).length,
    },
    qc: { units: second.heldUnits, over7d: second.heldOver7d },
    done: {
      count: done.length,
      closedShort: done.filter((s) => s.status === 'CLOSED' && s.items.some((i) => i.quantityReceived < i.quantityExpected)).length,
      days: DONE_DAYS,
    },
    late: { count: late.length, oldestDays: late[0]?.expectedAt ? romeDays(late[0].expectedAt, now) : null },
    problems: { open: second.openProblems, atStake: second.atStake, unpriced: second.unpricedProblems },
  }
}
