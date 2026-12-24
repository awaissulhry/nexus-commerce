/**
 * H.13 supplier scorecard — GET /api/fulfillment/suppliers/:id/scorecard, moved out of routes/fulfillment.routes.ts
 * (IB-7) with the same answer, plus two additive parts:
 *
 *   fillRate   (BE-in-6) units received ÷ units expected, over the received, reconciled and closed inbound shipments of
 *              the window's POs. Expected is the shipment line's quantityExpected (the units ordered on that shipment).
 *              percent null when no such shipment has an expected unit.
 *   spend.eurCents / spend.unconverted   the POs' totals in euro: EUR as is; another currency × the exchange rate a
 *              shipment of that PO carries in the same currency. A PO with no such rate is never converted with a made-up
 *              rate: its total stays in its own currency under `unconverted` (per currency, with the PO count).
 *
 * Which orders count: those the supplier got (2026-12-24). A draft, a cancelled order and an order in the bin were in the
 * spend before. spend.totalCents holds the orders in the supplier's own currency; `byCurrency` holds each currency apart
 * (they were added together, dollars to euro).
 *
 * The rest (leadTime, onTime, defectRate, openPOs) is as before.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { isOnTimeArrival } from './supplier-on-time.js'

/** The orders a supplier got: money we spend there, and work we can judge. */
export const ORDERED_POS = { deletedAt: null, status: { in: ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL', 'RECEIVED'] } } satisfies Prisma.PurchaseOrderWhereInput

/** Shipments whose receiving is over: what came is what came. */
export const FILL_RATE_STATUSES = ['RECEIVED', 'RECONCILED', 'CLOSED'] as const

export interface ScorecardShipment {
  status: string
  arrivedAt: Date | null
  expectedAt: Date | null
  currencyCode: string | null
  exchangeRate: { toString(): string } | number | string | null
  items: Array<{ qcStatus: string | null; quantityReceived: number; quantityExpected: number }>
}

export interface ScorecardPo {
  createdAt: Date
  totalCents: number | null
  currencyCode: string | null
  inboundShipments: ScorecardShipment[]
}

const rateOf = (v: ScorecardShipment['exchangeRate']): number | null => {
  if (v == null) return null
  const n = Number(String(v))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Each currency apart, the biggest first. */
function spendByCurrency(pos: readonly ScorecardPo[]) {
  const by = new Map<string, { currencyCode: string; totalCents: number; poCount: number }>()
  for (const po of pos) {
    const currencyCode = (po.currencyCode ?? 'EUR').toUpperCase()
    const own = by.get(currencyCode) ?? { currencyCode, totalCents: 0, poCount: 0 }
    by.set(currencyCode, { currencyCode, totalCents: own.totalCents + (po.totalCents ?? 0), poCount: own.poCount + 1 })
  }
  return [...by.values()].sort((a, b) => b.totalCents - a.totalCents)
}
/** What they got from us in their own currency. */
export const ownSpendCents = (by: ReturnType<typeof spendByCurrency>, currencyCode: string) => by.find((c) => c.currencyCode === currencyCode.toUpperCase())?.totalCents ?? 0

/** Pure: the scorecard numbers over a supplier's POs (and their inbound shipments) in the window. */
export function scoreSupplierPos(pos: readonly ScorecardPo[]) {
  const leadDaysList: number[] = []
  let onTimeArrived = 0
  let totalArrived = 0
  let failHoldUnits = 0
  let receivedUnits = 0
  let fillExpected = 0
  let fillReceived = 0
  let fillShipments = 0
  let eurCents = 0
  const unconverted = new Map<string, { cents: number; poCount: number }>()

  for (const po of pos) {
    const arrived = po.inboundShipments.filter((s) => s.arrivedAt != null)
    if (arrived.length > 0) {
      const earliest = arrived.reduce((acc, s) => (acc.arrivedAt! < s.arrivedAt! ? acc : s))
      const leadMs = earliest.arrivedAt!.getTime() - po.createdAt.getTime()
      if (leadMs > 0) leadDaysList.push(leadMs / 86400_000)
    }
    for (const ship of arrived) {
      totalArrived++
      if (isOnTimeArrival(ship)) onTimeArrived++
      for (const it of ship.items) {
        receivedUnits += it.quantityReceived
        if (it.qcStatus === 'FAIL' || it.qcStatus === 'HOLD') failHoldUnits += it.quantityReceived
      }
    }
    for (const ship of po.inboundShipments) {
      if (!(FILL_RATE_STATUSES as readonly string[]).includes(ship.status)) continue
      const expected = ship.items.reduce((n, it) => n + Math.max(0, it.quantityExpected), 0)
      if (expected === 0) continue
      fillShipments++
      fillExpected += expected
      fillReceived += ship.items.reduce((n, it) => n + Math.max(0, it.quantityReceived), 0)
    }
    // Spend in euro: × the rate a shipment of this PO carries in the PO's currency; none → kept in its own currency.
    const total = po.totalCents ?? 0
    if (total !== 0) {
      const cur = (po.currencyCode || 'EUR').toUpperCase()
      if (cur === 'EUR') eurCents += total
      else {
        const rate = po.inboundShipments
          .filter((s) => (s.currencyCode || 'EUR').toUpperCase() === cur)
          .map((s) => rateOf(s.exchangeRate))
          .find((r): r is number => r != null)
        if (rate != null) eurCents += Math.round(total * rate)
        else {
          const u = unconverted.get(cur) ?? { cents: 0, poCount: 0 }
          unconverted.set(cur, { cents: u.cents + total, poCount: u.poCount + 1 })
        }
      }
    }
  }

  const sortedLead = [...leadDaysList].sort((a, b) => a - b)
  const median = sortedLead.length === 0 ? null
    : sortedLead.length % 2 === 0
      ? (sortedLead[sortedLead.length / 2 - 1] + sortedLead[sortedLead.length / 2]) / 2
      : sortedLead[(sortedLead.length - 1) / 2]
  const avg = sortedLead.length === 0 ? null : sortedLead.reduce((s, x) => s + x, 0) / sortedLead.length
  const max = sortedLead.length === 0 ? null : sortedLead[sortedLead.length - 1]

  return {
    leadTime: { observedAvgDays: avg, observedMedianDays: median, observedMaxDays: max, sampleCount: leadDaysList.length },
    onTime: { arrivedCount: totalArrived, onTimeCount: onTimeArrived, percent: totalArrived === 0 ? null : (onTimeArrived / totalArrived) * 100 },
    defectRate: { totalUnitsReceived: receivedUnits, failHoldUnits, percent: receivedUnits === 0 ? null : (failHoldUnits / receivedUnits) * 100 },
    fillRate: {
      shipmentCount: fillShipments,
      unitsExpected: fillExpected,
      unitsReceived: fillReceived,
      percent: fillExpected === 0 ? null : (fillReceived / fillExpected) * 100,
    },
    spendEur: {
      eurCents,
      unconverted: [...unconverted.entries()].map(([currencyCode, u]) => ({ currencyCode, cents: u.cents, poCount: u.poCount })),
    },
    spendByCurrency: spendByCurrency(pos),
  }
}

/** The whole answer of GET /fulfillment/suppliers/:id/scorecard; null when the supplier does not exist. */
export async function readSupplierScorecard(id: string, windowDaysIn: unknown, now: number = Date.now()) {
  const windowDays = Math.max(1, Math.min(3650, Number(windowDaysIn) || 365))
  const since = new Date(now - windowDays * 86400_000)
  const supplier = await prisma.supplier.findUnique({ where: { id }, select: { id: true, name: true, leadTimeDays: true, defaultCurrency: true } })
  if (!supplier) return null

  const pos = await prisma.purchaseOrder.findMany({
    where: { supplierId: id, createdAt: { gte: since }, ...ORDERED_POS },
    select: {
      createdAt: true, totalCents: true, currencyCode: true,
      inboundShipments: {
        select: {
          status: true, arrivedAt: true, expectedAt: true, currencyCode: true, exchangeRate: true,
          items: { select: { qcStatus: true, quantityReceived: true, quantityExpected: true } },
        },
      },
    },
  })
  const score = scoreSupplierPos(pos)

  const openPOs = await prisma.purchaseOrder.count({
    // ISR v2 RE-4: 'CLOSED' is no PO status (PurchaseOrderStatus ends RECEIVED / CANCELLED). Open = not received, not
    // cancelled, not deleted.
    where: { supplierId: id, deletedAt: null, status: { notIn: ['RECEIVED', 'CANCELLED'] } },
  })

  return {
    supplierId: id,
    supplierName: supplier.name,
    windowDays,
    since: since.toISOString(),
    leadTime: { stated: supplier.leadTimeDays, ...score.leadTime },
    onTime: score.onTime,
    defectRate: score.defectRate,
    fillRate: score.fillRate,
    openPOs,
    spend: {
      totalCents: ownSpendCents(score.spendByCurrency, supplier.defaultCurrency ?? 'EUR'),
      byCurrency: score.spendByCurrency,
      currencyCode: supplier.defaultCurrency ?? 'EUR',
      poCount: pos.length,
      eurCents: score.spendEur.eurCents,
      unconverted: score.spendEur.unconverted,
    },
  }
}
