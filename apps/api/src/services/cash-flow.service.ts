/**
 * R.20 — 13-week cash flow projection.
 *
 * Pure functions:
 *   parsePaymentTermsDays — "Net 30" / "30gg DF" / "60 days" → days
 *   estimatePayableDate — PO + termsDays → ISO date
 *   weekStart — UTC Monday of the week containing the date
 *   projectWeeklyCashFlow — main reducer; takes committed POs +
 *                            speculative recs + trailing daily revenue
 *
 * Defaults (R.20 design questions):
 *   1. Inflow proxy = trailing-30d daily revenue × 7 per week
 *   2. Speculative recs included; bucket items tagged 'PO_DUE' vs 'REC_DUE'
 *   3. Manufactured = same-day outflow (no payment terms)
 *   4. FX path reuses R.15 fxRates map (caller passes EUR cents)
 *   5. Underwater: balance < 0 → red, balance < safety floor → amber
 *
 * Open purchase orders (Replenishment, 2026-12-10):
 *   - statuses DRAFT · REVIEW · APPROVED · SUBMITTED · ACKNOWLEDGED · CONFIRMED · PARTIAL,
 *     soft-deleted POs left out (CASH_FLOW_PO_STATUSES, loadOpenPosForCashFlow)
 *   - value still to pay = Σ max(0, ordered − received − cancelled) × unit cost, the ATP
 *     "open units" rule; received units count as paid (openPoValueCents)
 *   - due date = (open receipt ETA → supplier-confirmed → expected → created) + terms
 *     (payableAnchor)
 *   - a due date before this week lands in this week, marked overdue — never dropped
 */

import type { PrismaClient } from '@prisma/client'
import { convertCentsToEur } from './fx-rate.service.js'

export interface OpenPo {
  id: string
  poNumber: string
  supplierId: string | null
  supplierName: string | null
  /** What is still to pay on the PO, in EUR cents (open units only). */
  totalCentsEur: number
  expectedDeliveryDate: Date | null
  createdAt: Date
  paymentTerms: string | null
  /** Date the supplier confirmed; beats expectedDeliveryDate. */
  supplierConfirmedDeliveryDate?: Date | null
  /** Earliest ETA of an open receipt linked to this PO; beats every PO date. */
  openReceiptEta?: Date | null
  /** The SKUs of its lines (a what-if of some SKUs asks for them). */
  skus?: string[]
}

export interface SpeculativeRec {
  productId: string
  sku: string
  unitsRecommended: number
  landedCostPerUnitCentsEur: number
  preferredSupplierId: string | null
  supplierName: string | null
  paymentTerms: string | null
  isManufactured: boolean
  leadTimeDays: number
}

export interface CashFlowItem {
  kind: 'PO_DUE' | 'REC_DUE' | 'WO_DUE' | 'SALES_FORECAST'
  label: string
  cents: number // negative = outflow, positive = inflow
  refId?: string | null
  payableDate: string // ISO yyyy-mm-dd
  /** True when the due date is before this week; the item sits in week 0. */
  overdue?: boolean
}

export interface CashFlowBucket {
  weekStart: string // ISO yyyy-mm-dd (Monday)
  outflowCents: number // sum of negative items as positive value
  inflowCents: number // sum of positive items
  netCents: number // inflow - outflow
  /** Part of outflowCents that was already due before this week (week 0 only). */
  overdueCents: number
  startingBalanceCents: number
  endingBalanceCents: number
  /** 'OK' | 'AMBER' | 'RED' per safety-floor logic */
  health: 'OK' | 'AMBER' | 'RED'
  items: CashFlowItem[]
}

export interface ProjectionInput {
  today: Date
  horizonWeeks: number
  cashOnHandCents: number | null
  /** trailing 30-day average daily revenue in EUR cents */
  dailyRevenueCents: number
  openPos: OpenPo[]
  speculativeRecs: SpeculativeRec[]
  /** Money in of one week (0 = this week), when it is not every week the same: a what-if that changes the sales. */
  revenueOfWeek?: (week: number) => number
  /** safety floor: amber when ending balance below this; default = cashOnHandCents × 0.2 */
  safetyFloorCents?: number | null
}

// ─── Pure helpers ──────────────────────────────────────────────────

const TERMS_RX_LIST: Array<RegExp> = [
  /(\d{1,3})\s*g{1,2}\s*df/i, // "30gg DF" Italian
  /net\s*(\d{1,3})/i, // "Net 30"
  /(\d{1,3})\s*days?/i, // "60 days"
  /(\d{1,3})\s*gg/i, // "30gg"
  /^(\d{1,3})$/, // bare number
]

export function parsePaymentTermsDays(terms: string | null | undefined): number {
  if (!terms) return 30
  const s = terms.trim()
  for (const rx of TERMS_RX_LIST) {
    const m = s.match(rx)
    if (m) {
      const n = Number(m[1])
      if (Number.isFinite(n) && n >= 0 && n <= 365) return n
    }
  }
  return 30
}

export function weekStart(d: Date): Date {
  // UTC Monday of the week containing d. Sunday = 0, so map to 6 back.
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const dow = x.getUTCDay() // 0=Sun..6=Sat
  const offset = dow === 0 ? 6 : dow - 1
  x.setUTCDate(x.getUTCDate() - offset)
  return x
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function estimatePayableDate(args: {
  expectedShip: Date | null
  createdAt: Date
  termsDays: number
}): Date {
  const anchor = args.expectedShip ?? args.createdAt
  const d = new Date(anchor.getTime())
  d.setUTCDate(d.getUTCDate() + args.termsDays)
  return d
}

/**
 * When a planned order is paid: its supplier's terms from today. Goods made in house: at once. One rule for the planned orders of Cash
 * flow and for the orders of a what-if.
 */
export function plannedPayable(args: { today: Date; paymentTerms: string | null; isManufactured: boolean }): Date {
  if (args.isManufactured) return new Date(args.today.getTime())
  return estimatePayableDate({ expectedShip: null, createdAt: args.today, termsDays: parsePaymentTermsDays(args.paymentTerms) })
}

/** Best date we hold for when a PO's open units arrive: receipt ETA → supplier-confirmed → expected → created. */
export function payableAnchor(po: {
  openReceiptEta?: Date | null
  supplierConfirmedDeliveryDate?: Date | null
  expectedDeliveryDate: Date | null
  createdAt: Date
}): Date {
  return po.openReceiptEta ?? po.supplierConfirmedDeliveryDate ?? po.expectedDeliveryDate ?? po.createdAt
}

export interface CashFlowPoLine {
  quantityOrdered: number
  quantityReceived: number
  quantityCancelled: number | null
  unitCostCents: number
}

/** Units still open on a PO line: ordered − received − cancelled, never below 0 (same rule as ATP). */
export function openUnits(line: Omit<CashFlowPoLine, 'unitCostCents'>): number {
  return Math.max(0, line.quantityOrdered - line.quantityReceived - (line.quantityCancelled ?? 0))
}

/** Value still to pay on a PO, in the PO's currency: Σ open units × unit cost. Received units count as paid. */
export function openPoValueCents(lines: CashFlowPoLine[]): number {
  let cents = 0
  for (const line of lines) cents += openUnits(line) * (line.unitCostCents ?? 0)
  return cents
}

/** PO statuses whose open units are still to pay. RECEIVED and CANCELLED are done. */
export const CASH_FLOW_PO_STATUSES = [
  'DRAFT',
  'REVIEW',
  'APPROVED',
  'SUBMITTED',
  'ACKNOWLEDGED',
  'CONFIRMED',
  'PARTIAL',
] as const

/** Receipt statuses whose units are still to come (= atp.service OPEN_INBOUND_STATUSES). */
const OPEN_RECEIPT_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] as const
/** Receipt types that are not supplier deliveries (= atp.service NON_SUPPLY_INBOUND_TYPES). */
const NON_SUPPLY_RECEIPT_TYPES = ['TRANSFER', 'FBA'] as const

export interface CashFlowPoRow {
  id: string
  poNumber: string
  supplierId: string | null
  currencyCode: string
  expectedDeliveryDate: Date | null
  supplierConfirmedDeliveryDate: Date | null
  createdAt: Date
  supplier: { name: string | null; paymentTerms: string | null } | null
  items: Array<
    CashFlowPoLine & {
      sku?: string
      inboundShipmentItems: Array<{
        quantityExpected: number
        quantityReceived: number
        inboundShipment: { expectedAt: Date | null }
      }>
    }
  >
}

/** Earliest ETA among the PO's open receipt lines that still have units to come. */
export function earliestOpenReceiptEta(row: Pick<CashFlowPoRow, 'items'>): Date | null {
  let best: Date | null = null
  for (const item of row.items) {
    for (const r of item.inboundShipmentItems ?? []) {
      if (r.quantityExpected - r.quantityReceived <= 0) continue
      const eta = r.inboundShipment?.expectedAt
      if (eta && (best == null || eta.getTime() < best.getTime())) best = eta
    }
  }
  return best
}

/**
 * Turn PO rows into OpenPo values in EUR. A PO with nothing left to pay is left out.
 * `toEur(currency, cents)` converts with the latest FX (convertCentsToEur in production).
 */
export async function toOpenPos(
  rows: CashFlowPoRow[],
  toEur: (currencyCode: string, cents: number) => Promise<number>,
): Promise<OpenPo[]> {
  const out: OpenPo[] = []
  for (const row of rows) {
    const openCents = openPoValueCents(row.items)
    if (openCents <= 0) continue
    out.push({
      id: row.id,
      poNumber: row.poNumber,
      supplierId: row.supplierId,
      supplierName: row.supplier?.name ?? null,
      totalCentsEur: await toEur(row.currencyCode, openCents),
      expectedDeliveryDate: row.expectedDeliveryDate,
      supplierConfirmedDeliveryDate: row.supplierConfirmedDeliveryDate,
      openReceiptEta: earliestOpenReceiptEta(row),
      createdAt: row.createdAt,
      paymentTerms: row.supplier?.paymentTerms ?? null,
      skus: row.items.flatMap((i) => i.sku ?? []),
    })
  }
  return out
}

/** Read the open POs for the projection: open statuses, not deleted, lines + open receipt ETAs, in EUR. */
export async function loadOpenPosForCashFlow(db: PrismaClient): Promise<OpenPo[]> {
  const rows = await db.purchaseOrder.findMany({
    where: { status: { in: [...CASH_FLOW_PO_STATUSES] }, deletedAt: null },
    select: {
      id: true,
      poNumber: true,
      supplierId: true,
      currencyCode: true,
      expectedDeliveryDate: true,
      supplierConfirmedDeliveryDate: true,
      createdAt: true,
      supplier: { select: { name: true, paymentTerms: true } },
      items: {
        select: {
          sku: true,
          quantityOrdered: true,
          quantityReceived: true,
          quantityCancelled: true,
          unitCostCents: true,
          inboundShipmentItems: {
            where: {
              inboundShipment: {
                status: { in: [...OPEN_RECEIPT_STATUSES] },
                type: { notIn: [...NON_SUPPLY_RECEIPT_TYPES] },
                deletedAt: null,
              },
            },
            select: {
              quantityExpected: true,
              quantityReceived: true,
              inboundShipment: { select: { expectedAt: true } },
            },
          },
        },
      },
    },
  })
  return toOpenPos(rows as CashFlowPoRow[], (ccy, cents) => convertCentsToEur(db, ccy, cents))
}

// ─── Projection reducer ────────────────────────────────────────────

export function projectWeeklyCashFlow(input: ProjectionInput): CashFlowBucket[] {
  const buckets: CashFlowBucket[] = []
  const start = weekStart(input.today)
  for (let i = 0; i < input.horizonWeeks; i++) {
    const ws = new Date(start.getTime())
    ws.setUTCDate(ws.getUTCDate() + i * 7)
    buckets.push({
      weekStart: isoDate(ws),
      outflowCents: 0,
      inflowCents: 0,
      netCents: 0,
      overdueCents: 0,
      startingBalanceCents: 0,
      endingBalanceCents: 0,
      health: 'OK',
      items: [],
    })
  }
  const horizonEndMs = start.getTime() + input.horizonWeeks * 7 * 86400000

  function bucketIndexFor(date: Date): number {
    const ws = weekStart(date)
    const diffWeeks = Math.floor((ws.getTime() - start.getTime()) / (7 * 86400000))
    return diffWeeks
  }

  // ── Open POs ──
  for (const po of input.openPos) {
    const termsDays = parsePaymentTermsDays(po.paymentTerms)
    const payable = estimatePayableDate({
      expectedShip: payableAnchor(po),
      createdAt: po.createdAt,
      termsDays,
    })
    if (po.totalCentsEur <= 0) continue
    if (payable.getTime() >= horizonEndMs) continue
    // Already due before this week: it is still owed, so it sits in this week, marked overdue.
    const overdue = payable.getTime() < start.getTime()
    const idx = overdue ? 0 : bucketIndexFor(payable)
    if (idx < 0 || idx >= buckets.length) continue
    buckets[idx].items.push({
      kind: 'PO_DUE',
      label: `${overdue ? 'Overdue · ' : ''}${po.poNumber} · ${po.supplierName ?? 'unknown'} (${termsDays}d)`,
      cents: -po.totalCentsEur,
      refId: po.id,
      payableDate: isoDate(payable),
      ...(overdue ? { overdue: true } : {}),
    })
    if (overdue) buckets[idx].overdueCents += po.totalCentsEur
  }

  // ── Speculative recommendations ──
  for (const rec of input.speculativeRecs) {
    const payable = plannedPayable({ today: input.today, paymentTerms: rec.paymentTerms, isManufactured: rec.isManufactured })
    if (payable.getTime() < start.getTime() || payable.getTime() >= horizonEndMs) continue
    const idx = bucketIndexFor(payable)
    if (idx < 0 || idx >= buckets.length) continue
    const total = rec.unitsRecommended * rec.landedCostPerUnitCentsEur
    if (total <= 0) continue
    buckets[idx].items.push({
      kind: rec.isManufactured ? 'WO_DUE' : 'REC_DUE',
      label: `${rec.sku} · ${rec.unitsRecommended}u${rec.isManufactured ? ' (work order)' : ` · ${rec.supplierName ?? 'supplier'}`}`,
      cents: -total,
      refId: rec.productId,
      payableDate: isoDate(payable),
    })
  }

  // ── Sales inflow (one item per week) ──
  for (const [i, b] of buckets.entries()) {
    const weekly = Math.round(input.revenueOfWeek ? input.revenueOfWeek(i) : input.dailyRevenueCents * 7)
    if (weekly > 0) {
      b.items.push({
        kind: 'SALES_FORECAST',
        label: 'Sales forecast (trailing 30d × 7)',
        cents: weekly,
        payableDate: b.weekStart,
      })
    }
  }

  // ── Aggregate + running balance + health ──
  const safetyFloor =
    input.safetyFloorCents ??
    (input.cashOnHandCents != null ? Math.round(input.cashOnHandCents * 0.2) : 0)
  let running = input.cashOnHandCents ?? 0
  for (const b of buckets) {
    let outflow = 0
    let inflow = 0
    for (const it of b.items) {
      if (it.cents < 0) outflow += -it.cents
      else inflow += it.cents
    }
    b.outflowCents = outflow
    b.inflowCents = inflow
    b.netCents = inflow - outflow
    b.startingBalanceCents = running
    running += b.netCents
    b.endingBalanceCents = running
    if (running < 0) b.health = 'RED'
    else if (input.cashOnHandCents != null && running < safetyFloor) b.health = 'AMBER'
    else b.health = 'OK'
  }
  return buckets
}
