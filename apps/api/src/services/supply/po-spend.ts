/**
 * The money of the open purchase orders: open, on the way, new this month, late, and the biggest suppliers.
 *
 * One sum needs one currency: every order is turned into euro with the stored rate. An order in a currency without a
 * stored rate stays out of every sum and is named in `notConverted` — a missing rate is never treated as 1:1. (Until
 * 2026-12-24 dollars and euros were added as if they were the same, and the sum was labelled with the first order's currency.)
 */
import type { PrismaClient } from '@prisma/client'
import { storedFxRate } from '../fx-rate.service.js'
import { businessPlace, dayOf, startOf } from '../numbers/period.js'

/** Before the end: these count as open. */
const OPEN = ['DRAFT', 'REVIEW', 'APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'] as const
/** The supplier has the order and we have not received all of it. */
const ON_THE_WAY = new Set<string>(['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'])
const DAY = 86_400_000

export interface SpendOrder {
  status: string
  totalCents: number
  currencyCode: string | null
  createdAt: Date
  expectedDeliveryDate: Date | null
  supplier: { id: string; name: string } | null
}
interface Bucket { count: number; valueCents: number }

const currencyOf = (po: SpendOrder) => po.currencyCode || 'EUR'

/** Pure. `rates`: how many units of a currency one euro buys; null or absent = no rate is stored. The month is the one where the business is. */
export function poSpend(orders: readonly SpendOrder[], rates: ReadonlyMap<string, number | null>, now: Date, timeZone: string) {
  const monthStart = startOf(`${dayOf(now, timeZone).slice(0, 8)}01`, timeZone)
  const aging: Record<'upTo7' | 'upTo14' | 'upTo30' | 'over30', Bucket> = {
    upTo7: { count: 0, valueCents: 0 }, upTo14: { count: 0, valueCents: 0 }, upTo30: { count: 0, valueCents: 0 }, over30: { count: 0, valueCents: 0 },
  }
  const suppliers = new Map<string, { supplierId: string; name: string; poCount: number; openValueCents: number }>()
  const notConverted = new Map<string, { currencyCode: string } & Bucket>()
  let openValueCents = 0
  let inTransitValueCents = 0
  let thisMonthCommitCents = 0
  let converted = false

  for (const po of orders) {
    const code = currencyOf(po)
    const rate = code === 'EUR' ? 1 : rates.get(code)
    let value = 0
    if (rate && rate > 0) {
      value = Math.round(po.totalCents / rate)
      if (code !== 'EUR') converted = true
    } else {
      const left = notConverted.get(code) ?? { currencyCode: code, count: 0, valueCents: 0 }
      notConverted.set(code, { ...left, count: left.count + 1, valueCents: left.valueCents + po.totalCents })
    }
    openValueCents += value
    if (ON_THE_WAY.has(po.status)) inTransitValueCents += value
    if (po.createdAt >= monthStart) thisMonthCommitCents += value
    if (po.expectedDeliveryDate && po.expectedDeliveryDate < now) {
      const days = (now.getTime() - po.expectedDeliveryDate.getTime()) / DAY
      const bucket = days <= 7 ? aging.upTo7 : days <= 14 ? aging.upTo14 : days <= 30 ? aging.upTo30 : aging.over30
      bucket.count += 1
      bucket.valueCents += value
    }
    if (po.supplier) {
      const own = suppliers.get(po.supplier.id) ?? { supplierId: po.supplier.id, name: po.supplier.name, poCount: 0, openValueCents: 0 }
      suppliers.set(po.supplier.id, { ...own, poCount: own.poCount + 1, openValueCents: own.openValueCents + value })
    }
  }

  const late = Object.values(aging).reduce((sum, b) => ({ count: sum.count + b.count, valueCents: sum.valueCents + b.valueCents }), { count: 0, valueCents: 0 })
  return {
    openCount: orders.length, openValueCents, inTransitValueCents, thisMonthCommitCents, aging, late,
    topSuppliers: [...suppliers.values()].sort((a, b) => b.openValueCents - a.openValueCents).slice(0, 5),
    currencyCode: 'EUR',
    /** At least one order was turned into euro: the sums are about right, not exact. */
    converted,
    /** Orders in a currency without a stored rate: they are in no sum. */
    notConverted: [...notConverted.values()],
  }
}

export async function readPoSpend(prisma: PrismaClient, now: Date = new Date()) {
  const orders = await prisma.purchaseOrder.findMany({
    where: { deletedAt: null, status: { in: [...OPEN] } },
    select: { status: true, totalCents: true, currencyCode: true, createdAt: true, expectedDeliveryDate: true, supplier: { select: { id: true, name: true } } },
  })
  const rates = new Map<string, number | null>()
  for (const code of new Set(orders.map(currencyOf))) rates.set(code, await storedFxRate(prisma, 'EUR', code, now))
  return poSpend(orders, rates, now, (await businessPlace()).timeZone)
}
