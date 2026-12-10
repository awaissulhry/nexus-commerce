/**
 * R.4 — Replenishment math service. Pure functions only.
 *
 * Five primitives + one composer:
 *   zForServiceLevel()    — service-level → z-score (95% → 1.645)
 *   safetyStock()         — z × σ × √leadTime (Greene's classical formula)
 *   eoq()                 — Wilson Economic Order Quantity
 *   applyMoqAndCasePack() — MOQ + case-pack constraint enforcement
 *   reorderPoint()        — velocity × leadTime + safety stock
 *   dailyDemandStdDev()   — sample standard deviation of a series
 *   computeRecommendation() — orchestrates all of the above
 *
 * Lead-time variance: shipped in R.11 — Supplier.leadTimeStdDevDays is
 * computed nightly by lead-time-stats.cron from PO history (PO.createdAt
 * → InboundShipment.arrivedAt). The full Greene formula is implemented
 * in safetyStock() below:
 *   SS = z × √( σ_d² × LT + d² × σ_LT² )
 * Suppliers without enough PO history have leadTimeStdDevDays = null/0,
 * which collapses the formula back to the d-only behavior — graceful
 * degradation, not breakage.
 *
 * No DB. No imports beyond standard math. Tested deterministically.
 */

export const DEFAULT_SERVICE_LEVEL_PERCENT = 95
export const DEFAULT_ORDERING_COST_CENTS = 1500       // €15
export const DEFAULT_CARRYING_COST_PCT_YEAR = 25       // 25%/year
export const DEFAULT_DEMAND_STD_DEV_FALLBACK = 0       // no buffer when unknown

// ─── Z-score lookup table ──────────────────────────────────────────
// Sparse table; we interpolate linearly between adjacent rows for
// off-table service levels. Beyond the bounds [50, 99.99], we clamp.
const Z_TABLE: Array<[number, number]> = [
  [50.00, 0.000],
  [75.00, 0.674],
  [80.00, 0.842],
  [85.00, 1.036],
  [90.00, 1.282],
  [92.50, 1.440],
  [95.00, 1.645],
  [97.50, 1.960],
  [98.00, 2.054],
  [99.00, 2.326],
  [99.50, 2.576],
  [99.90, 3.090],
  [99.99, 3.719],
]

export function zForServiceLevel(servicePercent: number): number {
  if (!Number.isFinite(servicePercent)) return Z_TABLE.find(([p]) => p === DEFAULT_SERVICE_LEVEL_PERCENT)![1]
  if (servicePercent <= Z_TABLE[0][0]) return Z_TABLE[0][1]
  if (servicePercent >= Z_TABLE[Z_TABLE.length - 1][0]) return Z_TABLE[Z_TABLE.length - 1][1]
  for (let i = 0; i < Z_TABLE.length - 1; i++) {
    const [p1, z1] = Z_TABLE[i]
    const [p2, z2] = Z_TABLE[i + 1]
    if (servicePercent >= p1 && servicePercent <= p2) {
      const t = (servicePercent - p1) / (p2 - p1)
      return Number((z1 + t * (z2 - z1)).toFixed(3))
    }
  }
  return Z_TABLE.find(([p]) => p === DEFAULT_SERVICE_LEVEL_PERCENT)![1]
}

// ─── Safety stock ──────────────────────────────────────────────────
// Textbook (Greene / Silver-Pyke-Peterson) formula:
//   SS = z × √( σ_d² × LT_avg  +  d_avg² × σ_LT² )
// Pre-R.11 we ignored the σ_LT² term (assumed deterministic LT). When
// leadTimeStdDevDays is null/0/undefined the formula collapses to the
// old expression, so suppliers without enough PO history degrade
// gracefully to R.4 behavior.
export function safetyStock(args: {
  velocity: number
  demandStdDev: number
  leadTimeDays: number
  servicePercent: number
  leadTimeStdDevDays?: number | null  // R.11
}): number {
  if (!Number.isFinite(args.leadTimeDays) || args.leadTimeDays <= 0) return 0
  const sigD = Math.max(0, args.demandStdDev)
  const sigLT = Math.max(0, args.leadTimeStdDevDays ?? 0)
  // No demand variance AND no LT variance → no buffer (deterministic).
  if (sigD === 0 && sigLT === 0) return 0
  const z = zForServiceLevel(args.servicePercent)
  const dVarTerm = sigD * sigD * args.leadTimeDays
  const ltVarTerm = sigLT > 0 ? args.velocity * args.velocity * sigLT * sigLT : 0
  const ss = z * Math.sqrt(dVarTerm + ltVarTerm)
  return Math.ceil(ss)
}

// ─── Lead-time stats ──────────────────────────────────────────────
// Pure function: given an array of observed lead-time days from PO
// receives, return the sample mean + sample std dev. Returns
// stdDev=0 for n<2 (statistically meaningless variance) so the
// safety-stock formula naturally degrades when history is thin.
export function computeLeadTimeStats(observedDays: number[]): {
  mean: number
  stdDev: number
  count: number
} {
  if (!Array.isArray(observedDays) || observedDays.length === 0) {
    return { mean: 0, stdDev: 0, count: 0 }
  }
  const n = observedDays.length
  const mean = observedDays.reduce((s, x) => s + x, 0) / n
  if (n < 2) return { mean, stdDev: 0, count: n }
  const sumSq = observedDays.reduce((s, x) => s + (x - mean) * (x - mean), 0)
  const variance = sumSq / (n - 1)
  return { mean, stdDev: Math.sqrt(variance), count: n }
}

// ─── Economic Order Quantity (Wilson) ─────────────────────────────
export function eoq(args: {
  annualDemand: number      // D
  orderingCostCents: number // K
  unitCostCents: number     // C
  carryingCostPctYear: number // h (percent — 25 means 25%, not 0.25)
}): number {
  if (!Number.isFinite(args.annualDemand) || args.annualDemand <= 0) return 0
  if (!Number.isFinite(args.unitCostCents) || args.unitCostCents <= 0) return 0
  if (!Number.isFinite(args.carryingCostPctYear) || args.carryingCostPctYear <= 0) return 0
  if (!Number.isFinite(args.orderingCostCents) || args.orderingCostCents <= 0) return 0
  const h = args.carryingCostPctYear / 100
  const annualHoldingCostPerUnit = h * args.unitCostCents
  const eoqValue = Math.sqrt((2 * args.annualDemand * args.orderingCostCents) / annualHoldingCostPerUnit)
  return Math.ceil(eoqValue)
}

// ─── MOQ + case-pack constraints ──────────────────────────────────
export type ConstraintCode =
  | 'MOQ_APPLIED'
  | 'CASE_PACK_ROUNDED_UP'
  | 'EOQ_BELOW_MOQ'
  // B2: the order was raised to reach the reorder point again.
  | 'TOPPED_UP_TO_REORDER_POINT'

export function applyMoqAndCasePack(args: {
  recommendedQty: number
  moq: number
  casePack: number | null
}): { qty: number; constraintsApplied: ConstraintCode[] } {
  const constraints: ConstraintCode[] = []
  let qty = Math.max(0, Math.ceil(args.recommendedQty))
  if (qty === 0) return { qty: 0, constraintsApplied: [] }

  const moq = Math.max(1, Math.ceil(args.moq))
  if (qty < moq) {
    constraints.push('MOQ_APPLIED')
    qty = moq
  }

  if (args.casePack && args.casePack > 1) {
    const cases = Math.ceil(qty / args.casePack)
    const aligned = cases * args.casePack
    if (aligned !== qty) {
      constraints.push('CASE_PACK_ROUNDED_UP')
      qty = aligned
    }
  }

  return { qty, constraintsApplied: constraints }
}

// ─── Reorder point ────────────────────────────────────────────────
export function reorderPoint(args: {
  velocity: number
  leadTimeDays: number
  safetyStock: number
}): number {
  const v = Math.max(0, args.velocity)
  const lt = Math.max(0, args.leadTimeDays)
  return Math.ceil(v * lt + Math.max(0, args.safetyStock))
}

// ─── S2 — effective lead time = production + shipping ──────────────
/**
 * Resolve the lead time from the split production + shipping inputs the
 * operator enters per supplier (or per product). Production can be a FLAT
 * number of days OR a units/day RATE (production days = ceil(qty / rate));
 * the rate wins when both are set, since it scales with the order size. When
 * neither production nor shipping is configured we fall back to the legacy
 * combined `leadTimeDays` so existing data behaves exactly as before.
 */
export function effectiveLeadTimeDays(args: {
  productionTimeDays?: number | null
  productionUnitsPerDay?: number | null
  shippingTimeDays?: number | null
  /** Order quantity used for rate-based production timing. */
  expectedQty?: number | null
  legacyLeadTimeDays: number
}): {
  productionDays: number
  shippingDays: number
  leadTimeDays: number
  source: 'PRODUCTION_SHIPPING' | 'LEGACY'
} {
  const hasProd =
    (args.productionTimeDays != null && args.productionTimeDays >= 0) ||
    (args.productionUnitsPerDay != null && args.productionUnitsPerDay > 0)
  const hasShip = args.shippingTimeDays != null && args.shippingTimeDays >= 0
  if (!hasProd && !hasShip) {
    return {
      productionDays: 0,
      shippingDays: 0,
      leadTimeDays: Math.max(0, args.legacyLeadTimeDays),
      source: 'LEGACY',
    }
  }
  let productionDays = 0
  if (args.productionUnitsPerDay != null && args.productionUnitsPerDay > 0) {
    const qty = Math.max(1, Math.round(args.expectedQty ?? 1))
    productionDays = Math.ceil(qty / args.productionUnitsPerDay)
  } else if (args.productionTimeDays != null && args.productionTimeDays >= 0) {
    productionDays = Math.round(args.productionTimeDays)
  }
  const shippingDays = args.shippingTimeDays != null ? Math.max(0, Math.round(args.shippingTimeDays)) : 0
  return {
    productionDays,
    shippingDays,
    leadTimeDays: productionDays + shippingDays,
    source: 'PRODUCTION_SHIPPING',
  }
}

// ─── Zero-filled daily series ─────────────────────────────────────
/**
 * Replenishment plan R4 (PR A4). DailySalesAggregate has rows only for days
 * with sales, so a σ over those rows alone ignores every quiet day and is far
 * too small for lumpy sellers (5 units on 3 of 30 days gave σ = 0, safety
 * stock 0). This returns one value per full UTC day of [since, since + days):
 * the units of that day, or 0. Rows of the same day are summed; days outside
 * the window (today's partial day included) are left out.
 */
export function zeroFillDailySeries(
  series: ReadonlyArray<{ day: string; units: number }>,
  since: Date,
  days: number,
): number[] {
  const start = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate())
  const index = new Map<string, number>()
  const out: number[] = []
  for (let i = 0; i < Math.max(0, Math.floor(days)); i++) {
    index.set(new Date(start + i * 86_400_000).toISOString().slice(0, 10), i)
    out.push(0)
  }
  for (const p of series) {
    const i = index.get(p.day.slice(0, 10))
    if (i != null && Number.isFinite(p.units)) out[i] += p.units
  }
  return out
}

// ─── Daily demand standard deviation ──────────────────────────────
export function dailyDemandStdDev(dailyUnits: number[]): number {
  if (!Array.isArray(dailyUnits) || dailyUnits.length < 2) return 0
  const n = dailyUnits.length
  const mean = dailyUnits.reduce((s, x) => s + x, 0) / n
  const sumSq = dailyUnits.reduce((s, x) => s + (x - mean) * (x - mean), 0)
  // Sample standard deviation (n-1 denominator, Bessel's correction).
  const variance = sumSq / (n - 1)
  return Math.sqrt(variance)
}

// ─── Composed recommendation ──────────────────────────────────────
export interface ComputeRecommendationInput {
  velocity: number
  demandStdDev: number
  leadTimeDays: number
  unitCostCents: number | null
  /** R.15 — supplier's quoted currency (null/'EUR' = no conversion) */
  unitCostCurrency?: string | null
  /** R.15 — EUR→quote rate snapshot. 1 EUR = N currency. null = degrade
   *  gracefully (treat unitCost as unknown when currency != EUR). */
  fxRate?: number | null
  servicePercent: number | null
  orderingCostCents: number | null
  carryingCostPctYear: number | null
  moq: number
  casePack: number | null
  /** R.11 — supplier-level σ_LT in days; null = use deterministic LT */
  leadTimeStdDevDays?: number | null
  /** Operator overrides from ReplenishmentRule */
  ruleReorderPoint?: number | null
  ruleReorderQuantity?: number | null
  /**
   * Replenishment plan B2: demand expected over the lead time (the forecast
   * summed over the next leadTimeDays). When given, the reorder point is
   * this + safety stock instead of velocity × lead time + safety stock, so a
   * season that starts inside the lead time raises the reorder point.
   */
  leadTimeDemand?: number | null
  /**
   * Replenishment plan B2: on hand + incoming. When given, the order is at
   * least what brings stock back up to the reorder point (before MOQ and
   * case pack), so a product far below its reorder point is not under-ordered.
   */
  effectiveStock?: number | null
}

/**
 * R.15 — convert any supplier-currency cost to EUR-cents using a
 * cached rate. EUR/null currency returns the input unchanged.
 * Returns null when conversion isn't possible (rate missing or zero)
 * so the EOQ pipeline can degrade gracefully.
 */
export function convertCostToEur(args: {
  amountCents: number | null
  currency: string | null | undefined
  fxRate: number | null | undefined
}): number | null {
  if (args.amountCents == null) return null
  const ccy = (args.currency ?? 'EUR').toUpperCase()
  if (ccy === 'EUR') return Math.round(args.amountCents)
  if (args.fxRate == null || !Number.isFinite(args.fxRate) || args.fxRate <= 0) {
    return null
  }
  return Math.round(args.amountCents / args.fxRate)
}

export interface ComputeRecommendationResult {
  reorderPoint: number
  reorderQuantity: number
  safetyStockUnits: number
  eoqUnits: number
  constraintsApplied: ConstraintCode[]
  /** Effective config used (defaults applied) — for audit trail */
  servicePercent: number
  orderingCostCents: number
  carryingCostPctYear: number
}

export function computeRecommendation(input: ComputeRecommendationInput): ComputeRecommendationResult {
  const servicePercent = input.servicePercent ?? DEFAULT_SERVICE_LEVEL_PERCENT
  const orderingCostCents = input.orderingCostCents ?? DEFAULT_ORDERING_COST_CENTS
  const carryingCostPctYear = input.carryingCostPctYear ?? DEFAULT_CARRYING_COST_PCT_YEAR

  const safety = safetyStock({
    velocity: input.velocity,
    demandStdDev: input.demandStdDev,
    leadTimeDays: input.leadTimeDays,
    leadTimeStdDevDays: input.leadTimeStdDevDays,
    servicePercent,
  })

  const computedRop = input.leadTimeDemand != null && Number.isFinite(input.leadTimeDemand)
    ? Math.ceil(Math.max(0, input.leadTimeDemand) + Math.max(0, safety))
    : reorderPoint({
        velocity: input.velocity,
        leadTimeDays: input.leadTimeDays,
        safetyStock: safety,
      })
  const finalRop = input.ruleReorderPoint ?? computedRop

  // EOQ — only meaningful with cost basis; otherwise fall back to
  // 30 days of velocity (the legacy behavior) so we never recommend
  // 0 when there's real demand. R.15: convert supplier-currency
  // cost to EUR before applying the formula so non-EUR suppliers
  // are handled correctly (CNY supplier cost × FX → EUR-equivalent).
  const eurCostCents = convertCostToEur({
    amountCents: input.unitCostCents,
    currency: input.unitCostCurrency,
    fxRate: input.fxRate,
  }) ?? 0
  const annualDemand = Math.max(0, input.velocity * 365)
  const eoqValue = eoq({
    annualDemand,
    orderingCostCents,
    unitCostCents: eurCostCents,
    carryingCostPctYear,
  })
  const fallbackQty = Math.max(1, Math.ceil(input.velocity * 30))
  const baseQty = input.ruleReorderQuantity ?? (eoqValue > 0 ? eoqValue : fallbackQty)
  // B2 — top up the shortfall: never order less than what brings stock back
  // to the reorder point.
  const shortfall = input.effectiveStock != null && Number.isFinite(input.effectiveStock)
    ? Math.ceil(finalRop - input.effectiveStock)
    : 0
  const toppedUp = shortfall > baseQty
  const orderQty = toppedUp ? shortfall : baseQty

  const moqResult = applyMoqAndCasePack({
    recommendedQty: orderQty,
    moq: input.moq,
    casePack: input.casePack,
  })

  // Annotate when EOQ alone was below MOQ — useful for the UI to
  // explain why we're ordering "more than the optimum" (because the
  // supplier won't accept less).
  const constraints = [...moqResult.constraintsApplied]
  if (toppedUp) constraints.push('TOPPED_UP_TO_REORDER_POINT')
  if (eoqValue > 0 && eoqValue < input.moq && !constraints.includes('EOQ_BELOW_MOQ')) {
    constraints.push('EOQ_BELOW_MOQ')
  }

  return {
    reorderPoint: finalRop,
    reorderQuantity: moqResult.qty,
    safetyStockUnits: safety,
    eoqUnits: eoqValue,
    constraintsApplied: constraints,
    servicePercent,
    orderingCostCents,
    carryingCostPctYear,
  }
}
