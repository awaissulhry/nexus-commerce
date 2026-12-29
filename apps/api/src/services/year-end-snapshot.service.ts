import { workspaceContext, workspaceKey } from '@nexus/database/workspace-context'
/**
 * T.8 part 2 — Year-end inventory valuation snapshot service.
 *
 * Three exports:
 *   computeYearEndValuation(opts)
 *     Pure aggregation over open StockCostLayer rows (unitsRemaining > 0).
 *     Returns totals + breakdowns by location/method/currency/VAT.
 *     Used by the live GET endpoint AND the snapshot writer.
 *
 *   snapshotYearEndValuation(year, opts?)
 *     Computes + persists into YearEndSnapshot. Idempotent: re-running
 *     for the same year upserts the row.
 *
 *   readYearEndSnapshot(year)
 *     Returns the persisted snapshot if one exists, else null.
 *
 * Why the split: the GET endpoint needs to either read the snapshot
 * (when the operator queries a closed year) or compute live (when
 * the operator queries the current year and no snapshot yet exists).
 * Same shape either way so the UI doesn't branch.
 */

import prisma from '../db.js'
import { namesOf } from './channel-desk/people.js'
import { saveYearEndNotes, yearEndSummary, yearEndSummaryNow, type AmazonGoods, type LayerCheck, type YearEndSummary } from './year-end-check.js'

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
/** What stands in `savedBy` when no person pressed. */
export const SAVED_BY_NEXUS = 'system'
const savedByOf = async (by: string | null): Promise<string | null> => (!by || by === SAVED_BY_NEXUS ? by : (await namesOf([by])).get(by) ?? 'A team member')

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
 * Pure aggregation — no DB writes. Caller decides whether to persist.
 */
export async function computeYearEndValuation(opts: ComputeOpts): Promise<YearEndValuation> {
  const { year, asOf, locationId } = opts

  const layers = await prisma.stockCostLayer.findMany({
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
    source: 'live',
  }
}

/**
 * Compute + persist. asOf defaults to "Dec 31 23:59:59 UTC of `year`"
 * which is the canonical Italian fiscal year-end timestamp. Idempotent
 * upsert on (year).
 *
 * Today the underlying `computeYearEndValuation` reads CURRENT layer
 * state regardless of asOf — so calling this on Jan 1 2026 captures
 * Jan-1-state under the label "year=2025". A future enhancement
 * (replay-style reconstruction) would let the operator backfill a
 * truly point-in-time snapshot for past years.
 */
export async function snapshotYearEndValuation(
  year: number,
  /** `by`: the person who pressed; left out = Nexus by itself. */
  opts: { asOf?: Date; notes?: string | null; by?: string | null } = {},
): Promise<YearEndValuation> {
  const asOf = opts.asOf ?? new Date(Date.UTC(year, 11, 31, 23, 59, 59))
  const computed = await computeYearEndValuation({ year, asOf })

  const where = { workspace_year: workspaceKey({ year: year }) }
  const saved = {
    asOf,
    totalUnits: computed.total.units,
    totalValueEurCents: computed.total.valueEurCents,
    layerCount: computed.layerCount,
    byLocation: computed.byLocation as any,
    byMethod: computed.byMethod as any,
    byCurrency: computed.byCurrency as any,
    vatTreatment: computed.vatTreatment as any,
    notes: opts.notes ?? null,
    savedBy: opts.by === undefined ? SAVED_BY_NEXUS : opts.by,
  }
  await prisma.$transaction(async (tx) => {
    // The layers of a past moment cannot be read again: a second save, for example in January, would lose the right numbers for
    // good. So the row that is replaced goes into the audit log first, whole, and the two writes stand or fall together.
    const before = await tx.yearEndSnapshot.findUnique({ where })
    if (before) {
      await tx.auditLog.create({ data: {
        userId: workspaceContext()?.actorUserId ?? null, entityType: 'YearEndSnapshot', entityId: before.id, action: 'replaced',
        before: JSON.parse(JSON.stringify(before)), after: { year, totalUnits: saved.totalUnits, totalValueEurCents: saved.totalValueEurCents, notes: saved.notes },
      } })
    }
    await tx.yearEndSnapshot.upsert({ where, create: { year, ...saved }, update: { ...saved, snapshotAt: new Date() } })
  })
  // Beside the sum, never instead of it: whether the layers are what lies on the shelves, and the goods at Amazon.
  await saveYearEndNotes(year)

  return { ...computed, source: 'snapshot', notes: opts.notes ?? null }
}

/**
 * What stands beside the sum on the page: the layers against the shelves, and the goods at Amazon. Of a saved year what was kept
 * with it (null when nothing was); of the year that runs, this moment.
 */
export async function yearEndBeside(valuation: YearEndValuation): Promise<YearEndSummary> {
  if (valuation.source === 'live') return yearEndSummaryNow()
  const row = await prisma.yearEndSnapshot.findUnique({ where: { workspace_year: workspaceKey({ year: valuation.year }) }, select: { layerCheck: true, amazonFba: true } })
  return yearEndSummary({ layerCheck: (row?.layerCheck ?? null) as unknown as LayerCheck | null, amazonFba: (row?.amazonFba ?? null) as unknown as AmazonGoods | null })
}

/** When a year was saved last, and its sum: the page says it beside the numbers of now. */
export async function yearEndSaved(year: number): Promise<SavedYear | null> {
  const row = await prisma.yearEndSnapshot.findUnique({ where: { workspace_year: workspaceKey({ year }) }, select: { snapshotAt: true, totalValueEurCents: true, savedBy: true } })
  return row ? { at: row.snapshotAt.toISOString(), valueEurCents: row.totalValueEurCents, by: await savedByOf(row.savedBy) } : null
}

/**
 * Read a persisted snapshot. Returns null when no snapshot exists for
 * the requested year — the caller decides whether to fall back to a
 * live compute or surface the absence.
 */
export async function readYearEndSnapshot(year: number): Promise<YearEndValuation | null> {
  const row = await prisma.yearEndSnapshot.findUnique({ where: { workspace_year: workspaceKey({ year: year }) } })
  if (!row) return null
  return {
    year: row.year,
    asOf: row.asOf.toISOString(),
    scope: { all: true },
    total: { units: row.totalUnits, valueEurCents: row.totalValueEurCents },
    saved: { at: row.snapshotAt.toISOString(), valueEurCents: row.totalValueEurCents, by: await savedByOf(row.savedBy) },
    onTopEurCents: (row.layerCheck as unknown as LayerCheck | null)?.onTopEurCents ?? null,
    byLocation: row.byLocation as YearEndValuation['byLocation'],
    byMethod: row.byMethod as YearEndValuation['byMethod'],
    byCurrency: row.byCurrency as YearEndValuation['byCurrency'],
    vatTreatment: row.vatTreatment as YearEndValuation['vatTreatment'],
    layerCount: row.layerCount,
    source: 'snapshot',
    notes: row.notes,
  }
}
