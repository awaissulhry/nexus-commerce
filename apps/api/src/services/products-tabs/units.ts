/**
 * The products as a person sees them: a FAMILY is one thing with its colours and sizes; sizes without a family that carry the
 * same name in the same colour are one thing too. Every tab of Products and "Not listed yet" of Listings counts these, never
 * single sizes. One read for any number of products (five questions to the database, side by side).
 */
import prisma from '../../db.js'
import { presentCostCents, sharedSku } from '../numbers/products.js'
import { compareSizes, sizeKey } from '../reviews/review-fit.js'
import { colourKey, colourSizeOf, nameKey } from './colour-size.js'

export interface UnitListing { id: string; productId: string; channel: string; market: string; accountId: string | null; status: string; live: boolean; externalId: string | null; aliasKey: string; at: Date; /** Its own price, in the currency of the place. */ priceCents: number | null }
export interface UnitSize {
  id: string; sku: string; name: string; colour: string | null; size: string | null; /** Colour or size come from the name: nobody stored them. */ guessed: boolean
  status: string; priceCents: number | null; costCents: number | null; code: string | null; photo: string | null; photos: number; /** The longer side of its biggest photo; null = not known. */ photoSide: number | null; stockHere: number; stockAmazon: number; listings: UnitListing[]
}
export interface Unit {
  /** The parent of a family; else the first of the loose sizes. */
  id: string
  kind: 'family' | 'loose'
  sku: string; name: string; brand: string | null; type: string | null; status: string; photo: string | null; photos: number; photoSide: number | null
  description: string | null; axes: string[]; createdAt: Date; updatedAt: Date
  /** What can be sold: the sizes, or the product itself when it has none. */
  sizes: UnitSize[]
  /** The products that hold the shared words: the parent, or every loose size. */
  owners: string[]
  priceCents: number | null
  /** Listings of the family's own parent row. */
  listings: UnitListing[]
}

const LIVE = new Set(['ACTIVE', 'BUYABLE', 'DISCOVERABLE'])
const cents = (value: unknown) => { const n = value === null || value === undefined ? NaN : Math.round(Number(value) * 100); return n > 0 ? n : null }

const SELECT = {
  id: true, sku: true, name: true, parentId: true, isParent: true, status: true, brand: true, productType: true, description: true, basePrice: true, costPrice: true, weightedAvgCostCents: true,
  gtin: true, ean: true, upc: true, variationAxes: true, variantAttributes: true, categoryAttributes: true, createdAt: true, updatedAt: true,
} as const

export interface UnitFilter { /** Only the units of these products. */ ids?: readonly string[] }

/** The whole catalogue without the bin. The rows come from the database in one order, so two reads give the same list. */
export async function readUnits(filter: UnitFilter = {}): Promise<Unit[]> {
  let where: Record<string, unknown> = { deletedAt: null }
  if (filter.ids) {
    const named = await prisma.product.findMany({ where: { id: { in: [...filter.ids] }, deletedAt: null }, select: { id: true, parentId: true } })
    const roots = [...new Set(named.map((p) => p.parentId ?? p.id))]
    where = { deletedAt: null, OR: [{ id: { in: roots } }, { parentId: { in: roots } }] }
  }
  const scope = filter.ids ? { product: where } : { product: { deletedAt: null } }
  const [rows, listings, photos, stock] = await Promise.all([
    prisma.product.findMany({ where, select: SELECT, orderBy: [{ sku: 'asc' }] }),
    prisma.channelListing.findMany({ where: scope, select: { id: true, productId: true, channel: true, marketplace: true, channelConnectionId: true, listingStatus: true, externalListingId: true, isPublished: true, aliasKey: true, createdAt: true, price: true } }),
    prisma.productImage.findMany({ where: { ...scope, mediaType: 'IMAGE' }, select: { productId: true, url: true, width: true, height: true }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }] }),
    prisma.stockLevel.findMany({ where: scope, select: { productId: true, quantity: true, reserved: true, location: { select: { type: true } } } }),
  ])
  const list = <T extends { productId: string }>(all: readonly T[]) => { const m = new Map<string, T[]>(); for (const x of all) m.set(x.productId, [...(m.get(x.productId) ?? []), x]); return m }
  const [ofListings, ofPhotos, ofStock] = [list(listings), list(photos), list(stock)]
  const listingsOf = (id: string): UnitListing[] => (ofListings.get(id) ?? []).map((l) => ({
    id: l.id, productId: id, channel: l.channel, market: l.marketplace, accountId: l.channelConnectionId, status: l.listingStatus, live: LIVE.has(l.listingStatus) && (!!l.externalListingId || l.isPublished), externalId: l.externalListingId, aliasKey: l.aliasKey, at: l.createdAt, priceCents: cents(l.price),
  }))
  type Row = (typeof rows)[number]
  const side = (own: ReadonlyArray<{ width: number | null; height: number | null }>) => own.reduce<number | null>((max, p) => { const n = Math.max(p.width ?? 0, p.height ?? 0); return n ? Math.max(max ?? 0, n) : max }, null)
  const sizeOf = (r: Row): UnitSize & { root: string } => {
    const own = ofPhotos.get(r.id) ?? [], seen = colourSizeOf(r), levels = ofStock.get(r.id) ?? []
    const free = (type: string) => levels.filter((s) => s.location?.type === type).reduce((n, s) => n + s.quantity - s.reserved, 0)
    return { id: r.id, sku: r.sku, name: r.name, colour: seen.colour, size: seen.size, guessed: seen.guessed, root: seen.root, status: r.status, priceCents: cents(r.basePrice), costCents: presentCostCents(r), code: [r.gtin, r.ean, r.upc].find((c) => c?.trim())?.trim() ?? null, photo: own[0]?.url ?? null, photos: own.length, photoSide: side(own), stockHere: free('WAREHOUSE'), stockAmazon: free('AMAZON_FBA'), listings: listingsOf(r.id) }
  }
  const order = (a: UnitSize, b: UnitSize) => (a.colour ?? '').localeCompare(b.colour ?? '') || (a.size && b.size ? compareSizes(a.size, b.size) : 0) || a.sku.localeCompare(b.sku)
  const children = new Map<string, Row[]>()
  for (const r of rows) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r])
  const byId = new Map(rows.map((r) => [r.id, r]))
  const units: Unit[] = []
  const loose = new Map<string, Row[]>()
  for (const r of rows) {
    // A size whose parent is in the bin has no family a person can open: it stands on its own.
    if (r.parentId && byId.has(r.parentId)) continue
    const kids = children.get(r.id) ?? []
    if (!r.isParent && !kids.length) {
      const seen = colourSizeOf(r)
      const key = seen.size ? `${nameKey(seen.root)}|${colourKey(seen.colour)}|${(r.brand ?? '').toLowerCase()}` : `one|${r.id}`
      loose.set(key, [...(loose.get(key) ?? []), r])
      continue
    }
    const sizes = kids.map(sizeOf).map(({ root: _root, ...s }) => s).sort(order)
    const own = ofPhotos.get(r.id) ?? []
    units.push({
      id: r.id, kind: 'family', sku: r.sku, name: r.name, brand: r.brand ?? kids.find((k) => k.brand)?.brand ?? null, type: r.productType ?? kids.find((k) => k.productType)?.productType ?? null, status: r.status,
      photo: own[0]?.url ?? sizes.find((s) => s.photo)?.photo ?? null, photos: own.length || sizes.reduce((n, s) => Math.max(n, s.photos), 0), photoSide: [side(own), ...sizes.map((s) => s.photoSide)].filter((n): n is number => n !== null).sort((a, b) => b - a)[0] ?? null, description: r.description, axes: r.variationAxes, createdAt: r.createdAt, updatedAt: r.updatedAt,
      sizes, owners: [r.id], priceCents: cents(r.basePrice) ?? sizes.map((s) => s.priceCents).filter((p): p is number => p !== null).sort((a, b) => a - b)[0] ?? null, listings: listingsOf(r.id),
    })
  }
  for (const members of loose.values()) {
    const sizes = members.map(sizeOf), root = sizes[0].root, first = members[0]
    const single = sizes.length === 1
    units.push({
      id: first.id, kind: 'loose', sku: single ? first.sku : sharedSku(members.map((m) => m.sku)), name: single && !sizes[0].size ? first.name : root, brand: first.brand, type: members.find((m) => m.productType)?.productType ?? null,
      status: members.some((m) => m.status === 'DRAFT') ? 'DRAFT' : first.status, photo: sizes.find((s) => s.photo)?.photo ?? null, photos: Math.max(...sizes.map((s) => s.photos)), photoSide: sizes.map((s) => s.photoSide).filter((n): n is number => n !== null).sort((a, b) => b - a)[0] ?? null, description: members.find((m) => m.description?.trim())?.description ?? null,
      axes: [], createdAt: members.reduce((d, m) => (m.createdAt < d ? m.createdAt : d), first.createdAt), updatedAt: members.reduce((d, m) => (m.updatedAt > d ? m.updatedAt : d), first.updatedAt),
      sizes: sizes.map(({ root: _root, ...s }) => s).sort(order), owners: members.map((m) => m.id), priceCents: sizes.find((s) => s.priceCents !== null)?.priceCents ?? null, listings: [],
    })
  }
  return units
}

/** The colours of a unit with their sizes, in the order of the sizes. A colour with two names (Nero, Black) is one line. */
export function coloursOf(unit: Pick<Unit, 'sizes' | 'photo'>): Array<{ key: string; name: string | null; photo: string | null; sizes: UnitSize[] }> {
  const map = new Map<string, UnitSize[]>()
  for (const s of unit.sizes) map.set(colourKey(s.colour), [...(map.get(colourKey(s.colour)) ?? []), s])
  return [...map].map(([key, sizes]) => ({ key, name: sizes.find((s) => s.colour)?.colour ?? null, photo: sizes.find((s) => s.photo)?.photo ?? null, sizes }))
}
export const sizeWord = (size: string | null) => size ?? 'one size'
export const sameSize = (a: string | null, b: string | null) => sizeKey(a ?? '') === sizeKey(b ?? '')
