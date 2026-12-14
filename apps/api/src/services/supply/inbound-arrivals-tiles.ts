/**
 * Arrivals (N12): the second line under each tile, and the flags on each row.
 *
 * Second lines: arrivals due today, the oldest late delivery in days, money at stake on open problems (per currency, plus
 * how many open problems have no amount), held units and how many of them wait longer than 7 days.
 * Row flags: open problems (not the resolved ones) and held + failed units per shipment, two grouped queries per page.
 *
 * "Today" is the Europe/Rome day: a business has no time-zone setting and the businesses are in Italy.
 * Held age: there is no heldAt column; a line's age is its oldest HOLD / FAIL receipt.
 */
import prisma from '../../db.js'

export const BUSINESS_TIME_ZONE = 'Europe/Rome'
const DAY_MS = 86_400_000
const OPEN_PROBLEM = ['REPORTED', 'ACKNOWLEDGED']
const LATE_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED']

function offsetMs(at: Date, timeZone: string): number {
  const wall = (tz: string) => Date.parse(at.toLocaleString('en-US', { timeZone: tz, hour12: false }))
  return wall(timeZone) - wall('UTC')
}

/** The instant the day that holds `at` begins in `timeZone`. */
export function dayStart(at: Date, timeZone = BUSINESS_TIME_ZONE): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
  const utcMidnight = new Date(`${ymd}T00:00:00Z`)
  return new Date(utcMidnight.getTime() - offsetMs(utcMidnight, timeZone))
}

export interface ArrivalsSecondLines {
  dueToday: number
  oldestLateDays: number | null
  openProblems: number
  atStake: Array<{ currencyCode: string; cents: number }>
  unpricedProblems: number
  heldUnits: number
  heldOver7d: number
}

export async function arrivalsSecondLines(now = new Date()): Promise<ArrivalsSecondLines> {
  const todayStart = dayStart(now)
  const tomorrowStart = dayStart(new Date(todayStart.getTime() + 36 * 3_600_000))
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS)

  const [dueToday, oldestLate, stake, heldLines] = await Promise.all([
    prisma.inboundShipment.count({
      where: { deletedAt: null, status: { in: ['SUBMITTED', 'IN_TRANSIT'] }, expectedAt: { gte: todayStart, lt: tomorrowStart } },
    }),
    prisma.inboundShipment.findFirst({
      where: { deletedAt: null, status: { in: LATE_STATUSES as never }, expectedAt: { lt: now } },
      orderBy: { expectedAt: 'asc' },
      select: { expectedAt: true },
    }),
    openProblemStake(),
    prisma.inboundShipmentItem.findMany({
      where: {
        OR: [{ quantityHeld: { gt: 0 } }, { quantityFailed: { gt: 0 } }],
        inboundShipment: { status: { not: 'CLOSED' }, deletedAt: null },
      },
      select: {
        quantityHeld: true,
        quantityFailed: true,
        receipts: { where: { qcStatus: { in: ['HOLD', 'FAIL'] } }, orderBy: { receivedAt: 'asc' }, take: 1, select: { receivedAt: true } },
      },
    }),
  ])

  let heldUnits = 0
  let heldOver7d = 0
  for (const line of heldLines) {
    const units = line.quantityHeld + line.quantityFailed
    heldUnits += units
    const since = line.receipts[0]?.receivedAt
    if (since && since < weekAgo) heldOver7d += units
  }

  return {
    dueToday,
    oldestLateDays: oldestLate?.expectedAt ? Math.floor((now.getTime() - oldestLate.expectedAt.getTime()) / DAY_MS) : null,
    openProblems: stake.openProblems,
    atStake: stake.atStake,
    unpricedProblems: stake.unpricedProblems,
    heldUnits,
    heldOver7d,
  }
}

/**
 * Open problems (not on binned shipments): how many, Σ |costImpactCents| per currency, and how many have no amount.
 * A foreign amount is turned into € with its shipment's exchangeRate ("rate to EUR", × rate) when one is set (LEAD
 * ANSWER 396); without a rate it stays in its own currency (never a made-up rate).
 */
export async function openProblemStake(): Promise<{ openProblems: number; atStake: Array<{ currencyCode: string; cents: number }>; unpricedProblems: number }> {
  const problems = await prisma.inboundDiscrepancy.findMany({
    where: { status: { in: OPEN_PROBLEM }, inboundShipment: { deletedAt: null } },
    select: { costImpactCents: true, inboundShipment: { select: { currencyCode: true, exchangeRate: true } } },
  })
  const stake = new Map<string, number>()
  let unpricedProblems = 0
  for (const p of problems) {
    if (p.costImpactCents === null || p.costImpactCents === undefined) { unpricedProblems += 1; continue }
    const own = (p.inboundShipment?.currencyCode ?? 'EUR').toUpperCase()
    const rate = p.inboundShipment?.exchangeRate == null ? null : Number(p.inboundShipment.exchangeRate)
    const toEur = own !== 'EUR' && rate !== null && Number.isFinite(rate) && rate > 0
    const currency = toEur ? 'EUR' : own
    const cents = toEur ? Math.round(Math.abs(p.costImpactCents) * rate!) : Math.abs(p.costImpactCents)
    stake.set(currency, (stake.get(currency) ?? 0) + cents)
  }
  return {
    openProblems: problems.length,
    atStake: [...stake].map(([currencyCode, cents]) => ({ currencyCode, cents })).sort((a, b) => b.cents - a.cents),
    unpricedProblems,
  }
}

/** Per shipment: open problems and held + failed units. Shipments with neither get zeros. */
export async function arrivalsRowFlags(shipmentIds: string[]): Promise<Map<string, { openProblems: number; qcUnits: number }>> {
  const out = new Map(shipmentIds.map((id) => [id, { openProblems: 0, qcUnits: 0 }]))
  if (shipmentIds.length === 0) return out
  const [problems, held] = await Promise.all([
    prisma.inboundDiscrepancy.groupBy({
      by: ['inboundShipmentId'],
      where: { inboundShipmentId: { in: shipmentIds }, status: { in: OPEN_PROBLEM } },
      _count: { _all: true },
    }),
    prisma.inboundShipmentItem.groupBy({
      by: ['inboundShipmentId'],
      where: { inboundShipmentId: { in: shipmentIds } },
      _sum: { quantityHeld: true, quantityFailed: true },
    }),
  ])
  for (const p of problems) out.get(p.inboundShipmentId)!.openProblems = p._count._all
  for (const h of held) out.get(h.inboundShipmentId)!.qcUnits = (h._sum.quantityHeld ?? 0) + (h._sum.quantityFailed ?? 0)
  return out
}
