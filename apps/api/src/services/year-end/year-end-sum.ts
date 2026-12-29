/**
 * The value of the stock at cost ("rimanenze finali"): the open cost layers (unitsRemaining > 0) added up, by place, costing method,
 * currency and VAT. It only reads. Kept once a year by year-end-snapshot.service.ts; read live for the year that runs.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

export interface YearEndValuation {
  year: number
  asOf: string
  scope: { locationId: string } | { all: true }
  total: { units: number; valueEurCents: number }
  /** What came on top of the price of these pieces (transport, duty, insurance, broker). NOT in the sum: the accountant decides.
   *  null = a year saved before it was kept. */
  onTopEurCents: number | null
  byLocation: Array<{
    locationId: string | null
    locationCode: string
    locationName: string
    units: number
    valueEurCents: number
  }>
  byMethod: Record<'FIFO' | 'LIFO' | 'WAC', { units: number; valueEurCents: number }>
  byCurrency: Array<{
    currency: string
    units: number
    originalValueCents: number
    valueEurCents: number
  }>
  vatTreatment: {
    netCapitalised: { units: number; valueEurCents: number }
    grossCapitalised: { units: number; valueEurCents: number }
    unknownVat: { units: number; valueEurCents: number }
  }
  layerCount: number
  /** Pieces in the sum that count as 0, because nobody knows what they cost (a layer at 0); absent on a saved year (its files say it). */
  unitsWithoutCost?: number
  /** Provenance disclosure. Live = computed from current StockCostLayer
   *  state. Snapshot = read from YearEndSnapshot. */
  source: 'live' | 'snapshot'
  /** When source=snapshot, the operator who triggered the snapshot
   *  may have left a note (e.g. "manually replayed 2024 after late
   *  ECB rate update"). */
  notes?: string | null
  /** When this year was saved last, and the sum it kept; null = never. A sum saved in January holds the stock of January. */
  saved?: SavedYear | null
}
/** `by`: the person's name, or SAVED_BY_NEXUS for the last night of the year; null = nobody kept it (saved before 28 December 2026). */
export interface SavedYear { at: string; valueEurCents: number; by: string | null }

export interface ComputeOpts {
  /** Label only — informational. Calculation uses asOf. */
  year: number
  /** Cutoff timestamp the snapshot represents. Today, "live"
   *  computes use new Date() — historical asOf reconstruction is a
   *  follow-up (would need to replay StockMovement consumes back from
   *  now to asOf). */
  asOf: Date
  locationId?: string | null
}

/**
 * Pure aggregation — no DB writes. Caller decides whether to persist. `db`: a transaction, when it must be of one moment with other reads.
 */
export async function computeYearEndValuation(opts: ComputeOpts, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<YearEndValuation> {
  const { year, asOf, locationId } = opts

  const layers = await db.stockCostLayer.findMany({
    where: {
      unitsRemaining: { gt: 0 },
      ...(locationId ? { locationId } : {}),
    },
    select: {
      id: true, productId: true, locationId: true,
      unitsRemaining: true, unitCost: true, freightCents: true, dutyCents: true, insuranceCents: true, brokerCents: true,
      costCurrency: true, exchangeRateOnReceive: true,
      unitCostVatExcluded: true, vatRate: true,
      product: { select: { id: true, sku: true, name: true, costingMethod: true } },
      location: { select: { id: true, code: true, name: true, type: true } },
    },
  })

  let totalValueEurCents = 0
  let onTopEurCents = 0
  let totalUnits = 0
  let unitsWithoutCost = 0
  const byLocation = new Map<string, {
    locationId: string | null
    locationCode: string
    locationName: string
    units: number
    valueEurCents: number
  }>()
  const byMethod: YearEndValuation['byMethod'] = {
    FIFO: { units: 0, valueEurCents: 0 },
    LIFO: { units: 0, valueEurCents: 0 },
    WAC: { units: 0, valueEurCents: 0 },
  }
  const byCurrency = new Map<string, { units: number; originalValueCents: number; valueEurCents: number }>()
  const vatBuckets = {
    netCapitalised: { units: 0, valueEurCents: 0 },
    grossCapitalised: { units: 0, valueEurCents: 0 },
    unknownVat: { units: 0, valueEurCents: 0 },
  }

  for (const layer of layers) {
    // The price only, as every year saved so far. The cost of a product, the margins and the price floor count what came on top
    // as well (cost-layers.service.ts layerCents); whether the year-end does is for the accountant to say.
    const unitCostNum = Number(layer.unitCost)
    onTopEurCents += layer.unitsRemaining * ((layer.freightCents ?? 0) + (layer.dutyCents ?? 0) + (layer.insuranceCents ?? 0) + (layer.brokerCents ?? 0))
    const valueEurNum = unitCostNum * layer.unitsRemaining
    const valueEurCents = Math.round(valueEurNum * 100)
    totalUnits += layer.unitsRemaining
    if (unitCostNum === 0) unitsWithoutCost += layer.unitsRemaining
    totalValueEurCents += valueEurCents

    const locId = layer.locationId ?? '__unassigned__'
    const cur = byLocation.get(locId) ?? {
      locationId: layer.locationId,
      locationCode: layer.location?.code ?? '(unassigned)',
      locationName: layer.location?.name ?? 'Unassigned',
      units: 0,
      valueEurCents: 0,
    }
    cur.units += layer.unitsRemaining
    cur.valueEurCents += valueEurCents
    byLocation.set(locId, cur)

    const method = (layer.product?.costingMethod ?? 'WAC') as 'FIFO' | 'LIFO' | 'WAC'
    const m = byMethod[method] ?? byMethod.WAC
    m.units += layer.unitsRemaining
    m.valueEurCents += valueEurCents

    const ccy = layer.costCurrency ?? 'EUR'
    const c = byCurrency.get(ccy) ?? { units: 0, originalValueCents: 0, valueEurCents: 0 }
    c.units += layer.unitsRemaining
    const rate = layer.exchangeRateOnReceive ? Number(layer.exchangeRateOnReceive) : null
    const originalCents = rate && rate > 0
      ? Math.round((unitCostNum / rate) * layer.unitsRemaining * 100)
      : valueEurCents
    c.originalValueCents += originalCents
    c.valueEurCents += valueEurCents
    byCurrency.set(ccy, c)

    if (layer.vatRate == null) {
      vatBuckets.unknownVat.units += layer.unitsRemaining
      vatBuckets.unknownVat.valueEurCents += valueEurCents
    } else if (layer.unitCostVatExcluded) {
      vatBuckets.netCapitalised.units += layer.unitsRemaining
      vatBuckets.netCapitalised.valueEurCents += valueEurCents
    } else {
      vatBuckets.grossCapitalised.units += layer.unitsRemaining
      vatBuckets.grossCapitalised.valueEurCents += valueEurCents
    }
  }

  return {
    year,
    asOf: asOf.toISOString(),
    scope: locationId ? { locationId } : { all: true },
    total: { units: totalUnits, valueEurCents: totalValueEurCents },
    onTopEurCents,
    byLocation: Array.from(byLocation.values()).sort((a, b) => b.valueEurCents - a.valueEurCents),
    byMethod,
    byCurrency: Array.from(byCurrency.entries()).map(([currency, v]) => ({ currency, ...v })),
    vatTreatment: vatBuckets,
    layerCount: layers.length,
    unitsWithoutCost,
    source: 'live',
  }
}
