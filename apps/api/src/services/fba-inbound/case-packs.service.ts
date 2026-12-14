/**
 * FBA v3 FB-9 — case-pack templates (read) and the carton/pallet plan (`@nexus/shared/fba-cartons`). The writes live in
 * the case keeper (`stock/stock-cases.service.ts`: setCaseTemplate, verifyCaseWeight), the only writer of ProductCaseSize.
 *
 * A SKU's template: the case size marked `fbaTemplate`; else its biggest case size with size and weight all set
 * (`source: 'CASE_SIZE'`, so a case pack typed in the Matrix already builds whole cartons); else none (NO_TEMPLATE).
 * The plan never replaces the runner's live box planner (planBoxes): it only shows boxes, kg and pallets.
 */
import { MIXED_BOX_DEFAULT, lengthCm, unitWeightKg, type FbaMixedBox } from '@nexus/shared/fba-send'
import { buildCartons, usableTemplate, type CartonPlan, type CartonSkuInput, type CartonTemplate } from '@nexus/shared/fba-cartons'
import prisma from '../../db.js'

/** The most SKUs one read or plan takes (a send's SKU cap). */
export const CASE_PACK_MAX_PRODUCTS = 200

export interface CaseTemplateView {
  caseSizeId: string
  unitsPerCase: number
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  /** TEMPLATE = marked by a person; CASE_SIZE = the SKU's biggest complete case size, not marked yet. */
  source: 'TEMPLATE' | 'CASE_SIZE'
  savedAt: string | null
  copiedFrom: string | null
  weightVerifiedAt: string | null
  weightVerifiedBy: string | null
  /** All four values set: the builder can use it. */
  complete: boolean
}
export interface CasePackView {
  productId: string
  sku: string
  template: CaseTemplateView | null
  /** Every case size of the SKU, biggest first (units per case). */
  caseSizes: number[]
}

const num = (value: { toString(): string } | null | undefined): number | null => (value === null || value === undefined ? null : Number(value.toString()))

type SizeRow = {
  id: string; productId: string; unitsPerCase: number
  caseLengthCm: unknown; caseWidthCm: unknown; caseHeightCm: unknown; caseWeightKg: unknown
  fbaTemplate: boolean; templateSavedAt: Date | null; templateCopiedFrom: string | null; weightVerifiedAt: Date | null; weightVerifiedBy: string | null
}

function viewOf(row: SizeRow, source: CaseTemplateView['source']): CaseTemplateView {
  const v = {
    lengthCm: num(row.caseLengthCm as never), widthCm: num(row.caseWidthCm as never), heightCm: num(row.caseHeightCm as never), weightKg: num(row.caseWeightKg as never),
  }
  return {
    caseSizeId: row.id, unitsPerCase: row.unitsPerCase, ...v, source,
    savedAt: row.templateSavedAt?.toISOString() ?? null, copiedFrom: row.templateCopiedFrom,
    weightVerifiedAt: row.weightVerifiedAt?.toISOString() ?? null, weightVerifiedBy: row.weightVerifiedBy,
    complete: [v.lengthCm, v.widthCm, v.heightCm, v.weightKg].every((x) => x !== null && x > 0),
  }
}

/** The template a SKU's sizes give (see the header). */
export function templateOf(rows: readonly SizeRow[]): CaseTemplateView | null {
  const marked = rows.find((row) => row.fbaTemplate)
  if (marked) return viewOf(marked, 'TEMPLATE')
  const complete = [...rows].sort((a, b) => b.unitsPerCase - a.unitsPerCase).map((row) => viewOf(row, 'CASE_SIZE')).find((view) => view.complete)
  return complete ?? null
}

/** The builder's template, or null when it cannot use it. */
export function cartonTemplateOf(view: CaseTemplateView | null): CartonTemplate | null {
  if (!view || !view.complete) return null
  const t: CartonTemplate = {
    unitsPerCase: view.unitsPerCase, lengthCm: view.lengthCm!, widthCm: view.widthCm!, heightCm: view.heightCm!, weightKg: view.weightKg!,
    weightVerified: view.weightVerifiedAt !== null,
  }
  return usableTemplate(t) ? t : null
}

const SIZE_SELECT = {
  id: true, productId: true, unitsPerCase: true, caseLengthCm: true, caseWidthCm: true, caseHeightCm: true, caseWeightKg: true,
  fbaTemplate: true, templateSavedAt: true, templateCopiedFrom: true, weightVerifiedAt: true, weightVerifiedBy: true,
} as const

function idsOf(productIds: readonly string[], capped = true): string[] {
  const ids = [...new Set(productIds.filter((id) => typeof id === 'string' && id.trim() !== '').map((id) => id.trim()))]
  if (capped && ids.length > CASE_PACK_MAX_PRODUCTS) throw new CasePackError('TOO_MANY', `At most ${CASE_PACK_MAX_PRODUCTS} products at once`)
  return ids
}

export class CasePackError extends Error {
  constructor(readonly code: 'TOO_MANY' | 'MISSING_FIELDS' | 'INVALID_LINES', message: string) {
    super(message)
    this.name = 'CasePackError'
  }
}

/** GET: each SKU's template and case sizes. Products this business does not have are left out. */
export async function readCasePacks(productIds: readonly string[]): Promise<CasePackView[]> {
  const ids = idsOf(productIds)
  if (ids.length === 0) return []
  const [products, sizes] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true } }),
    prisma.productCaseSize.findMany({ where: { productId: { in: ids } }, select: SIZE_SELECT }),
  ])
  const skuOf = new Map(products.map((p) => [p.id, p.sku]))
  return ids.filter((id) => skuOf.has(id)).map((productId) => {
    const own = sizes.filter((row) => row.productId === productId) as unknown as SizeRow[]
    return { productId, sku: skuOf.get(productId)!, template: templateOf(own), caseSizes: own.map((row) => row.unitsPerCase).sort((a, b) => b - a) }
  })
}

export interface CartonLineInput { productId: string; units: number; packingGroupId?: string | null }

/** What the builder needs about these SKUs: template, one unit's size and weight. Unknown products are left out.
 *  No cap here (a proposal page reads every card's SKUs at once); the routes cap what a caller may ask. */
export async function cartonInputsFor(lines: readonly CartonLineInput[]): Promise<CartonSkuInput[]> {
  const ids = idsOf(lines.map((line) => line.productId), false)
  if (ids.length === 0) return []
  const [products, sizes] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, sku: true, weightValue: true, weightUnit: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true },
    }),
    prisma.productCaseSize.findMany({ where: { productId: { in: ids } }, select: SIZE_SELECT }),
  ])
  const productOf = new Map(products.map((p) => [p.id, p]))
  return lines.flatMap((line) => {
    const p = productOf.get(line.productId)
    if (!p) return []
    const own = sizes.filter((row) => row.productId === p.id) as unknown as SizeRow[]
    const sides = [p.dimLength, p.dimWidth, p.dimHeight].map((value) => lengthCm(value?.toString() ?? null, p.dimUnit))
    return [{
      productId: p.id, sku: p.sku, units: line.units, template: cartonTemplateOf(templateOf(own)),
      unit: sides.every((side): side is number => side !== null) ? { lengthCm: sides[0], widthCm: sides[1], heightCm: sides[2] } : null,
      unitWeightKg: unitWeightKg(p.weightValue?.toString() ?? null, p.weightUnit),
      packingGroupId: line.packingGroupId ?? null,
    }]
  })
}

/** The carton/pallet plan for these lines (F51 live totals; proposals). Writes nothing. */
export async function planCartons(lines: readonly CartonLineInput[], mixedBox?: FbaMixedBox | null): Promise<CartonPlan> {
  return buildCartons(await cartonInputsFor(lines), { mixedBox: mixedBox ?? MIXED_BOX_DEFAULT })
}

/** Parse a plan body's lines: 1..200 `{ productId, units }` with whole units ≥ 0. */
export function parseCartonLines(raw: unknown): CartonLineInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new CasePackError('MISSING_FIELDS', '`lines` must be a list of { productId, units }')
  if (raw.length > CASE_PACK_MAX_PRODUCTS) throw new CasePackError('TOO_MANY', `At most ${CASE_PACK_MAX_PRODUCTS} lines`)
  return raw.map((item) => {
    const r = (item ?? {}) as Record<string, unknown>
    if (typeof r.productId !== 'string' || r.productId.trim() === '' || !Number.isInteger(r.units) || (r.units as number) < 0) {
      throw new CasePackError('INVALID_LINES', 'Every line is { productId, units } with whole units, 0 or more')
    }
    return { productId: r.productId.trim(), units: r.units as number, packingGroupId: typeof r.packingGroupId === 'string' ? r.packingGroupId : null }
  })
}
