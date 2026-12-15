/**
 * FBA v3 FB-13 — the card facts the exception engine (@nexus/shared/fba-exceptions) reads, from Nexus's own data. Kept
 * apart from exceptions.service.ts so the run (run.service.ts) reads them without the proposal doors.
 * Per SKU, read once before the run's transaction: the product's FNSKU and dangerous-goods fields, its prep owner
 * (ProductPackage), its case-pack template and whether a real case was weighed (ProductCaseSize, FB-9). Per card: the
 * boxes the carton builder counts. Per market: FB-10's readiness. A fact not read is unknown (NEEDS_PERSON), never a pass.
 * Read only; never Amazon.
 */
import { buildCartons, type CartonSkuInput } from '@nexus/shared/fba-cartons'
import type { FbaExceptionFacts } from '@nexus/shared/fba-exceptions'
import prisma from '../../db.js'
import { cartonInputsFor } from '../fba-inbound/case-packs.service.js'
import { fbaPalletQuotesEnabled } from '../fba-inbound/contract.js'
import { activeLines, type FbaProposalLine } from './common.js'
import type { FbaMarketReadiness } from './market-settings.service.js'

/** What Nexus knows of one SKU for the exceptions. */
export interface FbaSkuFacts {
  sku: string
  fnsku: string | null
  hazmat: boolean
  /** AMAZON | SELLER | null (not set). */
  prepOwner: string | null
  /** The carton builder's input (template, unit size and weight); units are set per card. */
  carton: Omit<CartonSkuInput, 'units'> | null
}

/** The card facts the engine reads (everything but the limit checks, the lines, the stuck SKUs and the time). */
export type FbaCardFacts = Pick<FbaExceptionFacts, 'noFnsku' | 'noCasePack' | 'weightUnverified' | 'hazmat' | 'prep' | 'market' | 'carrier' | 'placement' | 'workingDay'> & {
  /** FB-9: the boxes the carton builder counts for the card; null when a SKU cannot be boxed or its facts are missing. */
  boxes?: number | null
}

/** The product carries dangerous goods: a UN number or a hazmat class (the one rule; FB-17c's plan read uses it too). */
export const isHazmatProduct = (p: { hazmatUnNumber: string | null; hazmatClass: string | null }): boolean =>
  !!(p.hazmatUnNumber?.trim() || p.hazmatClass?.trim())

/** Read the SKU facts of these products (four reads, none per row). Unknown products are left out. */
export async function readSkuFacts(productIds: readonly string[]): Promise<Map<string, FbaSkuFacts>> {
  const ids = [...new Set(productIds)]
  const out = new Map<string, FbaSkuFacts>()
  if (ids.length === 0) return out
  const [products, packages, cartons] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, fnsku: true, hazmatUnNumber: true, hazmatClass: true } }),
    prisma.productPackage.findMany({ where: { productId: { in: ids } }, select: { productId: true, fbaPrepOwner: true } }),
    cartonInputsFor(ids.map((productId) => ({ productId, units: 0 }))),
  ])
  const prepOf = new Map(packages.map((p) => [p.productId, p.fbaPrepOwner]))
  const cartonOf = new Map(cartons.map(({ units: _units, ...input }) => [input.productId, input]))
  for (const p of products) {
    out.set(p.id, {
      sku: p.sku, fnsku: p.fnsku?.trim() ? p.fnsku : null, hazmat: isHazmatProduct(p),
      prepOwner: prepOf.get(p.id) ?? null, carton: cartonOf.get(p.id) ?? null,
    })
  }
  return out
}

/** The market facts of FB-10's readiness. */
export function marketFactsOf(r: FbaMarketReadiness): NonNullable<FbaExceptionFacts['market']> {
  return {
    termsAccepted: r.termsAccepted, palletConfirmed: r.palletConfirmed, palletQuotes: fbaPalletQuotesEnabled(), boxContentMode: r.boxContentMode,
    capacity: r.capacity ? { month: r.capacity.month, stale: r.capacity.stale, staleDays: r.capacity.staleDays } : null,
  }
}

/**
 * The card facts of these lines from the SKU facts read before. A line whose SKU facts are missing makes every SKU fact
 * of the card unknown (NEEDS_PERSON). Carrier, placement and working day are FB-17's: absent.
 */
export function cardFactsOf(lines: readonly FbaProposalLine[], skus: ReadonlyMap<string, FbaSkuFacts>, market: FbaExceptionFacts['market']): FbaCardFacts {
  const active = activeLines(lines)
  const facts = active.map((line) => ({ line, f: skus.get(line.productId) }))
  const market0 = market ?? null
  if (facts.some((x) => !x.f)) return { market: market0, boxes: null }
  const all = facts as Array<{ line: FbaProposalLine; f: FbaSkuFacts }>
  const plan = all.every((x) => x.f.carton) ? buildCartons(all.map((x) => ({ ...x.f.carton!, units: x.line.units }))) : null
  return {
    noFnsku: all.filter((x) => !x.f.fnsku).map((x) => x.line.sku),
    hazmat: all.filter((x) => x.f.hazmat).map((x) => x.line.sku),
    noCasePack: all.filter((x) => !x.f.carton?.template).map((x) => x.line.sku),
    weightUnverified: all.filter((x) => x.f.carton?.template && !x.f.carton.template.weightVerified).map((x) => x.line.sku),
    prep: { amazon: all.filter((x) => x.f.prepOwner === 'AMAZON').map((x) => x.line.sku), unset: all.filter((x) => !x.f.prepOwner).map((x) => x.line.sku) },
    market: market0,
    boxes: plan && !plan.problems.some((p) => p.blocking) ? plan.totals.boxes : null,
  }
}

