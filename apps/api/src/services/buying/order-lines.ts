/**
 * Buying — the lines of an order as people read them: one row for each product and colour, its sizes side by side.
 *
 *   familyRows   the rows of some products; `whole` adds the sizes of the same colour that are not in the list yet
 *   groupLines   the lines of an order in those rows (the order window, the public page)
 *
 * A product without sizes is a row with one field. The order of the sizes is the one a person wears them in (XS, S, M …, then
 * numbers), the same as in the chats and the returns.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { colourOfVariant } from '../messages/size-stock.js'
import { priceMissing, shownPrice } from './line-price.js'
import { compareSizes, sizeKey, sizeOfVariant } from '../reviews/review-fit.js'

const SELECT = { id: true, sku: true, name: true, parentId: true, isParent: true, categoryAttributes: true, variantAttributes: true, deletedAt: true } satisfies Prisma.ProductSelect
type Row = Prisma.ProductGetPayload<{ select: typeof SELECT }>

export interface FamilySize { productId: string; sku: string; size: string | null; label: string }
export interface FamilyRow {
  /** Stable while the page is open: the family and its colour. */
  key: string
  familyId: string
  name: string
  colour: string | null
  /** What the SKUs of the sizes have in common ("AB-JACKET-BK"). */
  sku: string
  photoUrl: string | null
  sizes: FamilySize[]
}

const commonSku = (skus: readonly string[], fallback: string): string => {
  if (skus.length < 2) return skus[0] ?? fallback
  let end = 0
  while (end < skus[0].length && skus.every((s) => s[end] === skus[0][end])) end++
  const same = skus[0].slice(0, end).replace(/[-_ ./]+$/, '')
  return same.length >= 3 ? same : fallback
}

export async function familyRows(productIds: readonly string[], options: { whole?: boolean } = {}): Promise<FamilyRow[]> {
  const ids = [...new Set(productIds)]
  if (!ids.length) return []
  const own = await prisma.product.findMany({ where: { id: { in: ids } }, select: SELECT })
  const parentIds = [...new Set(own.flatMap((p) => (p.parentId ? [p.parentId] : [])))]
  const [parents, siblings]: [Row[], Row[]] = await Promise.all([
    parentIds.length ? prisma.product.findMany({ where: { id: { in: parentIds } }, select: SELECT }) : [],
    options.whole && parentIds.length ? prisma.product.findMany({ where: { parentId: { in: parentIds }, deletedAt: null, id: { notIn: ids } }, select: SELECT }) : [],
  ])
  const parentById = new Map(parents.map((p) => [p.id, p]))
  const keyOf = (p: Row) => `${p.parentId ?? p.id}|${(p.parentId ? colourOfVariant(p) : null)?.toLowerCase() ?? ''}`
  const groups = new Map<string, Row[]>()
  for (const id of ids) { const p = own.find((o) => o.id === id); if (p) groups.set(keyOf(p), [...(groups.get(keyOf(p)) ?? []), p]) }
  for (const p of siblings) {
    const group = groups.get(keyOf(p))
    if (!group) continue
    // A second product of a size that is there already (an old copy) adds no second field.
    const size = sizeOfVariant(p)
    if (size && !group.some((g) => { const s = sizeOfVariant(g); return s && sizeKey(s) === sizeKey(size) })) group.push(p)
  }
  const photos = await photosOf([...groups.values()].flat(), parentIds)
  return [...groups].map(([key, members]) => {
    const first = members[0]
    const parent = first.parentId ? parentById.get(first.parentId) : undefined
    const sizes = members.map((m) => { const size = sizeOfVariant(m); return { productId: m.id, sku: m.sku, size, label: size ?? (members.length > 1 ? m.sku : 'Pieces') } })
      .sort((a, b) => (a.size && b.size ? compareSizes(a.size, b.size) : a.size ? -1 : b.size ? 1 : a.sku.localeCompare(b.sku)))
    return {
      key, familyId: parent?.id ?? first.id, name: parent?.name ?? first.name, colour: colourOfVariant(first), sku: commonSku(sizes.map((s) => s.sku), parent?.sku ?? first.sku),
      photoUrl: members.map((m) => photos.get(m.id)).find(Boolean) ?? (parent ? photos.get(parent.id) : undefined) ?? null, sizes,
    }
  })
}

async function photosOf(rows: readonly Row[], parentIds: readonly string[]): Promise<Map<string, string>> {
  const images = await prisma.productImage.findMany({
    where: { productId: { in: [...new Set([...rows.map((r) => r.id), ...parentIds])] }, mediaType: 'IMAGE' },
    select: { productId: true, url: true }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
  })
  const first = new Map<string, string>()
  for (const image of images) if (!first.has(image.productId)) first.set(image.productId, image.url)
  return first
}

export interface OrderLineIn {
  id: string; productId: string | null; sku: string; supplierSku: string | null; quantityOrdered: number; quantityReceived?: number; quantityCancelled?: number; unitCostCents: number; freeOfCharge?: boolean
  note: string | null; factoryName: string | null; factorySize: string | null
}
export interface OrderLineCell { itemId: string; productId: string | null; sku: string; size: string | null; label: string; theirNumber: string | null; quantity: number; received: number; closedShort: number; /** null: not known. 0 only with `freeOfCharge`. */ unitCostCents: number | null; freeOfCharge: boolean; /** With pieces and without a price: the order cannot leave. Stays for people who may not see the price. */ noPrice: boolean; note: string | null }
export interface OrderLineGroup {
  key: string; name: string; colour: string | null; sku: string; photoUrl: string | null
  cells: OrderLineCell[]; pieces: number; received: number; /** null: a price is not known. */ cents: number | null
  /** One price for all sizes, else null: then each size has its own. */
  unitCostCents: number | null
}

/** `forSupplier`: the names and sizes the factory uses, where we know them. A line without a product stands alone under its SKU. */
export async function groupLines(items: readonly OrderLineIn[], options: { forSupplier?: boolean } = {}): Promise<OrderLineGroup[]> {
  const rows = await familyRows(items.flatMap((i) => (i.productId ? [i.productId] : [])))
  const place = new Map(rows.flatMap((row) => row.sizes.map((size, at) => [size.productId, { row, size, at }] as const)))
  const groups = new Map<string, OrderLineGroup & { at: Map<string, number> }>()
  for (const item of items) {
    const found = item.productId ? place.get(item.productId) : undefined
    const key = found?.row.key ?? `line:${item.sku}`
    const theirs = options.forSupplier ? item.factoryName?.trim() : null
    const group = groups.get(key) ?? { key, name: theirs || found?.row.name || item.factoryName?.trim() || item.sku, colour: found?.row.colour ?? null, sku: found?.row.sku ?? item.sku, photoUrl: found?.row.photoUrl ?? null, cells: [], pieces: 0, received: 0, cents: 0, unitCostCents: shownPrice(item), at: new Map() }
    const label = (options.forSupplier && item.factorySize?.trim()) || found?.size.label || 'Pieces'
    group.cells.push({
      itemId: item.id, productId: item.productId, sku: item.sku, size: found?.size.size ?? null, label, theirNumber: item.supplierSku, quantity: item.quantityOrdered,
      received: item.quantityReceived ?? 0, closedShort: item.quantityCancelled ?? 0, unitCostCents: shownPrice(item), freeOfCharge: item.freeOfCharge === true, noPrice: priceMissing(item), note: item.note,
    })
    group.at.set(item.id, found?.at ?? 0)
    group.pieces += item.quantityOrdered
    group.received += item.quantityReceived ?? 0
    group.cents = group.cents === null || priceMissing(item) ? null : group.cents + item.quantityOrdered * item.unitCostCents
    if (group.unitCostCents !== shownPrice(item)) group.unitCostCents = null
    groups.set(key, group)
  }
  return [...groups.values()].map(({ at, ...group }) => ({ ...group, cells: group.cells.sort((a, b) => at.get(a.itemId)! - at.get(b.itemId)!) }))
}
