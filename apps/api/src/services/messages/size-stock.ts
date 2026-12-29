/**
 * Messages — all sizes of one product in its colour, beside the chat: free pieces here, at Amazon (never editable) and on
 * the way, and the body size each size is made for.
 *
 *   Here     `available` in our own warehouses (StockLevel at WAREHOUSE locations, as the Ship queue counts it)
 *   Amazon   `available` at AMAZON_FBA; null when the family has no Amazon stock at all: the page shows no row then
 *   Coming   open deliveries to us (services/atp.service.ts, totalOpenInbound)
 *   cm       BodySizeTable: the product's own, else its line's, family's or type's. None → from Product.fitGarment, only where
 *            the room of a measure is known: garment − room = body. Never the garment's own numbers.
 *
 * READ ONLY, four queries for any number of sizes.
 */
import type { SizeCell, SizeStockView, SizeTableLevel, SizeTableView, BodySizeMeasures } from '@nexus/shared/messages'
import { FIT_MEASURE_LABELS, normalizeFitGarment, type FitGarment, type FitMeasure } from '@nexus/shared/fit-garment'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { resolveAtp } from '../atp.service.js'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'
import { variationBag } from '../pim/shared-variation-values.js'
import { compareSizes, sizeKey, sizeOfVariant } from '../reviews/review-fit.js'
import { refuse } from './refusal.js'

const FAMILY_SELECT = { id: true, sku: true, name: true, parentId: true, familyId: true, productType: true, categoryAttributes: true, variantAttributes: true, fitGarment: true } as const
type FamilyRow = Prisma.ProductGetPayload<{ select: typeof FAMILY_SELECT }>

/** The colour of a variant ("Nero"), or null. */
export function colourOfVariant(product: { variantAttributes?: unknown; categoryAttributes?: unknown }): string | null {
  const bag = variationBag(product as never) as Record<string, unknown> | null
  const key = Object.keys(bag ?? {}).find((k) => canonicalVariantAxis(k) === 'color')
  const value = key ? bag![key] : null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
const COLOURLESS = '\u0000'

const MEASURE_LABELS: Record<string, string> = { ...FIT_MEASURE_LABELS, height: 'Height', foot: 'Foot', hand: 'Hand', head: 'Head', back: 'Back', weight: 'Weight' }
export const measureLabel = (key: string) => `${MEASURE_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1)} ${key === 'weight' ? 'kg' : 'cm'}`

const isSpan = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n)) && value[0] <= value[1]

/** A size table as a person typed it, checked; the problem in words when it is not one. */
export function readBodySizes(input: unknown): BodySizeMeasures {
  const raw = (input && typeof input === 'object' ? input : {}) as { measures?: unknown; sizes?: unknown }
  const measures = Array.isArray(raw.measures) ? raw.measures.filter((m): m is string => typeof m === 'string' && /^[a-z]{2,20}$/.test(m)) : []
  if (!measures.length || measures.length > 6 || new Set(measures).size !== measures.length) refuse('CHECK', 'A size table needs 1 to 6 measures, for example chest and height.')
  const sizes = (Array.isArray(raw.sizes) ? raw.sizes : []).map((row) => {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>
    const name = typeof r.name === 'string' ? r.name.trim() : ''
    if (!name || name.length > 12) refuse('CHECK', 'Each size needs a name of at most 12 signs.')
    const out: BodySizeMeasures['sizes'][number] = { name }
    for (const measure of measures) {
      if (r[measure] === undefined || r[measure] === null) continue
      const value = r[measure]
      if (!isSpan(value) || value[0] <= 0 || value[1] > 250) refuse('CHECK', `${name}: ${measureLabel(measure)} needs two numbers, from the small one to the big one.`)
      out[measure] = value as [number, number]
    }
    return out
  })
  if (!sizes.length || sizes.length > 40) refuse('CHECK', 'A size table needs 1 to 40 sizes.')
  if (new Set(sizes.map((size) => sizeKey(size.name))).size !== sizes.length) refuse('CHECK', 'One size stands in the table twice.')
  return { measures, sizes }
}

/** The body sizes a garment table gives: a circumference minus its room. Only measures with a known room. */
export function bodyFromGarment(fit: FitGarment | null): BodySizeMeasures | null {
  if (!fit?.room) return null
  const measures = (['chest', 'waist', 'hips'] as FitMeasure[]).filter((m) => fit.measures.includes(m) && fit.room?.[m])
  if (!measures.length) return null
  const round = (n: number) => Math.round(n)
  return {
    measures,
    sizes: fit.sizes.map((size) => ({
      name: size.name,
      ...Object.fromEntries(measures.flatMap((m) => {
        const garment = size[m]; const [least, most] = fit.room![m]!
        return typeof garment === 'number' ? [[m, [round(garment - most), round(garment - least)] as [number, number]]] : []
      })),
    })) as BodySizeMeasures['sizes'],
  }
}

const LEVELS: SizeTableLevel[] = ['PRODUCT', 'LINE', 'FAMILY', 'TYPE']
async function bodyTableFor(product: FamilyRow, parent: FamilyRow | null): Promise<{ table: BodySizeMeasures; from: 'OWN' | 'GARMENT' } | null> {
  const targets: { level: SizeTableLevel; targetId: string | null }[] = [
    { level: 'PRODUCT', targetId: product.id }, { level: 'LINE', targetId: product.parentId }, { level: 'FAMILY', targetId: product.familyId ?? parent?.familyId ?? null }, { level: 'TYPE', targetId: product.productType ?? parent?.productType ?? null },
  ]
  const wanted = targets.filter((t): t is { level: SizeTableLevel; targetId: string } => !!t.targetId)
  const rows = await prisma.bodySizeTable.findMany({ where: { OR: wanted } })
  const own = rows.sort((a, b) => LEVELS.indexOf(a.level as SizeTableLevel) - LEVELS.indexOf(b.level as SizeTableLevel))[0]
  if (own) return { table: own.measures as unknown as BodySizeMeasures, from: 'OWN' }
  const garment = bodyFromGarment(normalizeSafe(product.fitGarment) ?? normalizeSafe(parent?.fitGarment))
  return garment && { table: garment, from: 'GARMENT' }
}
function normalizeSafe(value: unknown): FitGarment | null {
  try { return value ? normalizeFitGarment(value) : null } catch { return null }
}

export interface SizeStockInput {
  productId: string
  /** Product ids on the order: their sizes are marked as ordered. */
  orderedProductIds?: readonly string[]
  /** The size the buyer wants, when a person or the reader said it. */
  wanted?: string | null
  orderId?: string | null
}

/** The names of all sizes of the product's colour, without their stock. */
export async function sizeNames(productId: string): Promise<string[]> {
  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: FAMILY_SELECT })
  if (!product || !sizeOfVariant(product)) return []
  const colour = colourOfVariant(product) ?? COLOURLESS
  const family = product.parentId ? await prisma.product.findMany({ where: { parentId: product.parentId, deletedAt: null }, select: FAMILY_SELECT }) : [product]
  const names = new Map(family.flatMap((row) => { const size = sizeOfVariant(row); return size && (colourOfVariant(row) ?? COLOURLESS) === colour ? [[sizeKey(size), size] as const] : [] }))
  return [...names.values()].sort(compareSizes)
}

/** "1 × 52 is kept for this order." With the ×: a size can be a number, and "1 52" reads as one number. */
export const keptWords = (kept: ReadonlyArray<{ size: string; units: number }>): string | null =>
  (kept.length ? `${kept.map((k) => `${k.units} × ${k.size}`).join(' and ')} ${kept.length === 1 && kept[0].units === 1 ? 'is' : 'are'} kept for this order.` : null)

/** All sizes of the product's colour; null when the product has no size. */
export async function sizeStock(input: SizeStockInput): Promise<SizeStockView | null> {
  const product = await prisma.product.findFirst({ where: { id: input.productId, deletedAt: null }, select: FAMILY_SELECT })
  if (!product || !sizeOfVariant(product)) return null
  const colour = colourOfVariant(product)
  const [family, parent] = await Promise.all([
    product.parentId ? prisma.product.findMany({ where: { parentId: product.parentId, deletedAt: null }, select: FAMILY_SELECT }) : Promise.resolve([product]),
    product.parentId ? prisma.product.findUnique({ where: { id: product.parentId }, select: FAMILY_SELECT }) : Promise.resolve(null),
  ])
  const bySize = new Map<string, FamilyRow>()
  for (const row of [product, ...family]) {
    const size = sizeOfVariant(row)
    if (size && (colourOfVariant(row) ?? COLOURLESS) === (colour ?? COLOURLESS) && !bySize.has(sizeKey(size))) bySize.set(sizeKey(size), row)
  }
  const rows = [...bySize.values()].sort((a, b) => compareSizes(sizeOfVariant(a)!, sizeOfVariant(b)!))
  const [atp, body, holds] = await Promise.all([
    resolveAtp({ products: rows.map((row) => ({ id: row.id, sku: row.sku })) }),
    bodyTableFor(product, parent),
    input.orderId ? prisma.stockReservation.findMany({ where: { orderId: input.orderId, releasedAt: null, consumedAt: null, kind: 'HARD' }, select: { quantity: true, stockLevel: { select: { productId: true } } } }) : Promise.resolve([]),
  ])
  const at = (productId: string, type: string) => (atp.get(productId)?.byLocation ?? []).filter((l) => l.locationType === type)
  const anyAmazon = rows.some((row) => at(row.id, 'AMAZON_FBA').length > 0)
  const ordered = new Set(input.orderedProductIds ?? [])
  const wantedKey = input.wanted ? sizeKey(input.wanted) : null
  const cells: SizeCell[] = rows.map((row) => {
    const size = sizeOfVariant(row)!
    const sum = (type: string) => at(row.id, type).reduce((n, l) => n + l.available, 0)
    return { size, productId: row.id, sku: row.sku, here: sum('WAREHOUSE'), amazon: anyAmazon ? sum('AMAZON_FBA') : null, coming: atp.get(row.id)?.totalOpenInbound ?? 0, ordered: ordered.has(row.id), wanted: wantedKey === sizeKey(size) }
  })
  const kept = holds.flatMap((hold) => { const cell = cells.find((c) => c.productId === hold.stockLevel.productId); return cell ? [{ size: cell.size, units: hold.quantity }] : [] })
  const table = new Map((body?.table.sizes ?? []).map((size) => [sizeKey(size.name), size]))
  const measures = (body?.table.measures ?? []).map((key) => ({ key, label: measureLabel(key), values: cells.map((cell) => { const value = table.get(sizeKey(cell.size))?.[key]; return isSpan(value) ? value : null }) })).filter((m) => m.values.some(Boolean))
  return {
    productId: product.id, name: parent?.name ?? product.name, colour, cells,
    kept: keptWords(kept),
    measures, measuresFrom: measures.length ? body!.from : null,
  }
}

// ── The tables themselves (PUT /api/messages/size-tables) ───────────

export async function listSizeTables(): Promise<SizeTableView[]> {
  const rows = await prisma.bodySizeTable.findMany({ orderBy: [{ level: 'asc' }, { targetId: 'asc' }] })
  const ids = (levels: string[]) => rows.filter((row) => levels.includes(row.level)).map((row) => row.targetId)
  const [products, families] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids(['PRODUCT', 'LINE']) } }, select: { id: true, name: true } }),
    prisma.productFamily.findMany({ where: { id: { in: ids(['FAMILY']) } }, select: { id: true, label: true } }),
  ])
  const names = new Map([...products.map((p) => [p.id, p.name] as const), ...families.map((f) => [f.id, f.label] as const)])
  return rows.map((row) => ({ id: row.id, level: row.level as SizeTableLevel, targetId: row.targetId, name: names.get(row.targetId) ?? row.targetId, measures: row.measures as unknown as BodySizeMeasures, version: row.version }))
}

/** Saves one table; `measures: null` takes it away. `version` = the one the page read (0 = new). */
export async function saveSizeTable(input: Record<string, unknown>, actor: string): Promise<SizeTableView | null> {
  const level = LEVELS.find((l) => l === input.level) ?? refuse('BAD_INPUT', 'Choose a product, a line, a family or a type.')
  const targetId = typeof input.targetId === 'string' && input.targetId.trim() ? input.targetId.trim() : refuse('BAD_INPUT')
  const measures = input.measures === null ? null : readBodySizes(input.measures)
  await prisma.$transaction(async (tx) => {
    const before = await tx.bodySizeTable.findUnique({ where: { workspace_target: { level, targetId } } as never })
    if ((before?.version ?? 0) !== (Number(input.version) || 0)) refuse('VERSION')
    if (!measures) { if (before) await tx.bodySizeTable.delete({ where: { id: before.id } }) }
    else if (before) await tx.bodySizeTable.update({ where: { id: before.id }, data: { measures: measures as unknown as Prisma.InputJsonValue, version: { increment: 1 }, updatedBy: actor } })
    else await tx.bodySizeTable.create({ data: { level, targetId, measures: measures as unknown as Prisma.InputJsonValue, updatedBy: actor } })
    await tx.auditLog.create({ data: { userId: actor, entityType: 'BodySizeTable', entityId: `${level}:${targetId}`, action: 'body-size-table.save', before: (before?.measures ?? null) as never, after: measures as never } })
  })
  return measures ? (await listSizeTables()).find((t) => t.level === level && t.targetId === targetId) ?? null : null
}
