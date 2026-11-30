import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { standardFrom, type RoughType, type Standard } from '@nexus/factory-domain/costing/keep/standard'
import { cartonPiecesFor, componentsOf, type ComponentLine, type MissingComponent } from '@nexus/factory-domain/costing/sheet-components/components'
import { splitBySize } from '@nexus/factory-domain/costing/sheet-components/split'
import { TYPE_LIMITS } from '@nexus/factory-domain/product/types/rules'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'
import { rulesInForce, settingsRowsFor } from '../../sales/quotes/rules'
import { keptPiecesPerCarton, loadComponentFacts } from '../sheet-components/store'
import type { CostingStyleRow, RevisionRow } from '../store'

/**
 * owb-pd3 (S4) — the reads price against cost and Keep share, so both count with ONE number:
 *   costNowOf   the cost of one piece now, in the style's base size (else its first size), for one company: the revision's live
 *               components (B-W2b-418's computation, the same one Keep writes as a cost sheet version); a part missing → no total;
 *               owb-pd-f4: the carton's share with the garments per carton typed, else the style's newest kept number
 *   keptOf      the kept standard cost: the FROZEN StandardCost in force today of the style's finished items for the company, in
 *               EUR — of the base size (the size the cost now is counted in, so the two compare: owb-pd-f1a), else the dearest —
 *               with its number and the day it was kept
 *   targetOf    the margin target: SalesSettings.marginFloorPct of the company (its own row, else the tenant's), as data
 *   standardOf  owr-s4-5 step 2: the ONE standard a product counts with — KEPT (keptOf) → ROUGH (the rough standard of its kind:
 *               its product type's own roughStandardCost, else its parent's, and so on up) → null (costing/keep/standard
 *               standardFrom). Price against cost (`standard`), leather costs (each leather's standard) and the list margin read it.
 */

type Reader = FactoryClient | CommandTx
const text = (value: { toString(): string }): string => decimalText(value.toString())

export interface CostNow {
  readonly baseSize: string | null
  readonly colourwayId: string
  readonly colourwayCode: string
  readonly lines: readonly ComponentLine[]
  readonly missing: readonly MissingComponent[]
  /** The base size's cost of one piece (six decimals); null while a part is missing. */
  readonly total: string | null
  readonly computed: ReturnType<typeof componentsOf>
  readonly on: BusinessDate
  readonly pieceRateSiteId: string | null
  /** owb-pd-f4/f5: the garments per carton the base size's carton share was counted with (typed, else the packaging default, else the newest kept); null: none. */
  readonly piecesPerCarton: number | null
}

/**
 * owb-pd-f4: `piecesPerCarton` typed (Keep's body: what the person read under More) wins; else the style's newest kept one
 * (sheet-components/store keptPiecesPerCarton), so the Cost tab, Keep and price against cost count with the same number.
 */
export async function costNowOf(db: Reader, style: CostingStyleRow, revision: RevisionRow, company: { readonly id: string; readonly currency: string }, on: BusinessDate, typedPiecesPerCarton?: number): Promise<CostNow> {
  // owb-pd-f5: typed > the carton's packaging default (read with the live defaults) > the newest kept sheet's (the last fallback).
  const kept = typedPiecesPerCarton === undefined ? await keptPiecesPerCarton(db, style.id, company.id) : null
  const loaded = await loadComponentFacts(db, style, revision, company, on, { piecesPerCarton: typedPiecesPerCarton, keptPiecesPerCarton: kept })
  const computed = componentsOf(loaded.facts)
  const baseSize = style.baseSize ?? style.sizes[0] ?? null
  // The number the base size's carton share was counted with (Keep keeps it).
  const piecesPerCarton = cartonPiecesFor(loaded.facts, baseSize)
  const split = baseSize === null ? [] : splitBySize(computed.lines, style.sizes, computed.missing)
  const cell = split.find((entry) => entry.size === baseSize)
  return {
    baseSize,
    colourwayId: loaded.colourway.id,
    colourwayCode: loaded.colourway.code,
    lines: computed.lines,
    missing: computed.missing,
    total: cell && cell.complete && cell.total !== null ? cell.total : null,
    computed,
    on,
    pieceRateSiteId: loaded.pieceRate.siteId,
    piecesPerCarton,
  }
}

export interface KeptCost {
  readonly amount: string
  readonly version: number
  readonly keptAt: string
  readonly standardId: string
}

const dayValue = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

/** The finished items of a style (its SKUs' FINISHED items), with their SKU's size. */
export async function finishedItemsOf(db: Reader, styleId: string): Promise<{ id: string; variantId: string | null; size: string | null }[]> {
  const variants = await db.variant.findMany({ where: { styleId }, select: { id: true, size: true } })
  if (variants.length === 0) return []
  const sizeOf = new Map(variants.map((variant) => [variant.id, variant.size]))
  const items = await db.item.findMany({ where: { variantId: { in: variants.map((variant) => variant.id) }, kind: 'FINISHED' }, select: { id: true, variantId: true } })
  return items.map((item) => ({ ...item, size: item.variantId ? (sizeOf.get(item.variantId) ?? null) : null }))
}

/** The kept standard cost of a style for a company on a day, in `baseSize` when one is kept there (see the module comment); null: none kept. */
export async function keptOf(db: Reader, styleId: string, companyId: string, day: BusinessDate, baseSize: string | null = null): Promise<KeptCost | null> {
  const items = await finishedItemsOf(db, styleId)
  if (items.length === 0) return null
  const on = dayValue(day)
  const standards = await db.standardCost.findMany({
    where: { companyId, itemId: { in: items.map((item) => item.id) }, status: 'FROZEN', currency: 'EUR', validFrom: { lte: on }, OR: [{ validTo: null }, { validTo: { gte: on } }] },
    select: { id: true, itemId: true, unitCost: true, frozenAt: true, validFrom: true, breakdown: true },
  })
  if (standards.length === 0) return null
  const inBase = new Set(items.filter((item) => baseSize !== null && item.size === baseSize).map((item) => item.id))
  const base = standards.filter((row) => inBase.has(row.itemId))
  const dearest = (base.length > 0 ? base : standards).reduce((top, row) => (new Dec(row.unitCost.toString()).gt(new Dec(top.unitCost.toString())) ? row : top))
  return { amount: text(dearest.unitCost), version: await numberOf(db, dearest, companyId), keptAt: (dearest.frozenAt ?? dearest.validFrom).toISOString(), standardId: dearest.id }
}

/** A kept standard's number: the cost sheet version Keep wrote it from, else how many frozen standards of the item came before, plus one. */
async function numberOf(db: Reader, row: { readonly itemId: string; readonly validFrom: Date; readonly breakdown: Prisma.JsonValue | null }, companyId: string): Promise<number> {
  const breakdown = row.breakdown && typeof row.breakdown === 'object' && !Array.isArray(row.breakdown) ? (row.breakdown as Record<string, unknown>) : null
  if (breakdown && typeof breakdown.sheetVersion === 'number') return breakdown.sheetVersion
  return (await db.standardCost.count({ where: { companyId, itemId: row.itemId, status: 'FROZEN', validFrom: { lt: row.validFrom } } })) + 1
}

/** The margin target of a company, a share of the price (0 when nothing is set). */
export async function targetOf(db: Reader, companyId: string): Promise<string> {
  return rulesInForce(await settingsRowsFor(db, companyId), companyId).marginFloorPct
}

/** owr-s4-5 step 2: a product type and its parents for the rough standard (own first; at most TYPE_LIMITS.depth; a circle stops). */
export async function roughChainOf(db: Reader, profileId: string | null): Promise<RoughType[]> {
  const chain: (RoughType & { readonly parentId: string | null })[] = []
  let next = profileId
  while (next !== null && chain.length < TYPE_LIMITS.depth && !chain.some((row) => row.id === next)) {
    const row = await db.productTypeProfile.findUnique({ where: { id: next }, select: { id: true, name: true, parentId: true, roughStandardCost: true } })
    if (!row) break
    chain.push(row)
    next = row.parentId
  }
  return chain.map((row) => ({ id: row.id, name: row.name, roughStandardCost: row.roughStandardCost }))
}

export interface StandardNow extends Standard {
  /** The kept standard itself (its number and day), when the standard is KEPT. */
  readonly kept: KeptCost | null
}

/**
 * owr-s4-5 step 2: the standard of a style for a company on a day (see the module comment): the kept standard in `baseSize`, else
 * the rough standard of its kind in the company's currency (minor units → major), else none.
 */
export async function standardOf(db: Reader, styleId: string, company: { readonly id: string; readonly currency: string }, day: BusinessDate, baseSize: string | null = null): Promise<StandardNow> {
  const kept = await keptOf(db, styleId, company.id, day, baseSize)
  const style = await db.style.findUnique({ where: { id: styleId }, select: { productType: true, productTypeProfileId: true } })
  const chain = await roughChainOf(db, style?.productTypeProfileId ?? null)
  return { ...standardFrom({ kept: kept?.amount ?? null, chain, currency: company.currency, productType: style?.productType ?? '' }), kept }
}
