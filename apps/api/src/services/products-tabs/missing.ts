/**
 * Listings › Not listed yet: which whole products are not on a place, what each one sells elsewhere, what it would leave there,
 * and what is missing. A family counts once. It took the place of eBay's "Gap analysis", which counted every size and planned
 * drafts that could not be sent.
 *
 * "Not listed" = no size of it was ever sent there: a draft does not count as listed, an ended listing does (a person ended it,
 * and Listings can start it again). "Never on this place" takes a product off the list until somebody brings it back.
 */
import { keepOf } from '@nexus/shared/price-keep'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { masterCurrency } from '../fx-rate.service.js'
import { addDays, dayOf, rangeOfDays } from '../numbers/period.js'
import { readSales, readingContext } from '../numbers/sales.js'
import type { Actor } from '../pim/family-moves.service.js'
import { productCategoryContext } from '../pim/product-category-context.js'
import { partsOf, priceBook, type PriceBook } from '../pricing/prices/price-book.js'
import { placeName } from './families-read.js'
import { isDraft } from './facts-read.js'
import { placesOf, readSpots, type Spot, type TextKind } from './places.js'
import { catalogue, unitStanding, type ContentRows } from './texts-read.js'
import { coloursOf, type Unit } from './units.js'
import { languageName } from '../content/content-ai.js'
import { readBlocks, readPhotoBlocks, type Block, type BlockId } from './publish-takes.js'

export type MissId = BlockId | 'stock' | 'name'
export interface Miss { id: MissId; label: string }
export interface GapRow {
  id: string; name: string; sku: string; colours: string; photo: string | null; sizes: number; productIds: string[]
  sold: number; soldAt: string | null; note: string | null
  priceCents: number | null; keepCents: number | null; here: number; amazon: number
  miss: Miss[]; also: string[]
}
export interface MissingPage {
  spots: Array<{ key: string; channel: string; market: string; name: string; currency: string; accountId: string; n: number }>
  spot: string | null
  rows: GapRow[]
  /** "Never on this place". */
  never: Array<{ id: string; name: string; sku: string; photo: string | null; by: string | null; at: string }>
  at: string
}

/** A channel knows this listing: it was sent once. */
const sent = (l: { status: string; externalId: string | null }) => l.status !== 'DRAFT' && (!!l.externalId || l.status !== 'ERROR')
const listedAt = (u: Unit) => new Set([...u.listings, ...u.sizes.flatMap((s) => s.listings)].filter(sent).map((l) => `${l.channel}:${l.market}`))
/** What a place needs before a listing can go there. eBay takes a title and a description, Amazon bullets too. */
const NEEDED: Record<string, readonly TextKind[]> = { AMAZON: ['title', 'bullets', 'text'], EBAY: ['title', 'text'], SHOPIFY: ['title', 'text'], ETSY: ['title', 'text'] }
const CODES = new Set(['AMAZON', 'EBAY'])
const SMALLEST_PHOTO: Record<string, number> = { AMAZON: 1000, EBAY: 500 }
const FEW = 30

/** The lowest price of this place. In another currency only a price a person gave there counts, and every size needs one. */
export function priceThere(u: Unit, spot: Spot): number | null {
  const own = (l: Unit['listings'][number]) => l.channel === spot.channel && l.market === spot.market && l.priceCents !== null, whole = u.listings.find(own)?.priceCents ?? null
  if (spot.currency === masterCurrency()) return u.priceCents
  const each = u.sizes.map((s) => s.listings.find(own)?.priceCents ?? whole)
  return each.length && each.every((c) => c !== null) ? Math.min(...(each as number[])) : null
}

/**
 * What is missing, in the order a person does it. Two answers in one: what the product itself lacks (a photo, a price, a code, a
 * piece in the house), and what Publish would refuse (`blocks`, publish-takes.ts). Nothing missing = Publish takes it.
 */
export function missingAt(u: Unit, spot: Spot, rows: ContentRows, category: string | null | undefined, blocks: readonly Block[]): Miss[] {
  const miss: Miss[] = [], of = (id: BlockId) => blocks.filter((b) => b.id === id)
  const add = (id: MissId, label: string | undefined) => { if (label && !miss.some((m) => m.id === id)) miss.push({ id, label }) }
  if (!u.name.trim()) add('name', 'Name')
  add('category', category === null ? 'Category' : of('category')[0]?.label)
  if (u.name.trim()) for (const place of placesOf([spot]).slice(0, 1)) {
    const now = unitStanding(u, place, rows, spot.languages)
    if ((NEEDED[spot.channel] ?? []).some((k) => now[k].missing)) add('text', `${languageName(place.language)} text`)
  }
  add('text', of('text')[0]?.label); add('review', of('review')[0]?.label)
  const side = SMALLEST_PHOTO[spot.channel]
  if (!u.photos && !u.sizes.some((s) => s.photos)) add('photo', 'Photo')
  else if (side && u.photoSide !== null && u.photoSide < side) add('photo', 'Photo is too small')
  add('photo', of('photo')[0]?.label)
  const codes = CODES.has(spot.channel) ? u.sizes.filter((s) => !s.code).length : 0
  if (codes) add('code', codes === 1 ? '1 bar code' : `${codes} bar codes`)
  add('code', of('code')[0]?.label)
  if (spot.currency !== masterCurrency() ? priceThere(u, spot) === null : u.sizes.some((s) => s.priceCents === null)) add('price', spot.currency !== masterCurrency() ? `Price in ${spot.currency}` : 'Price')
  add('price', of('price')[0]?.label); add('ship', of('ship')[0]?.label)
  // What else is asked is known when the category is, and its rules.
  if (!miss.some((m) => m.id === 'category')) { add('rules', of('rules')[0]?.label); const asked = of('asked'); add('asked', asked.length > 1 ? `${asked.length} facts` : asked[0]?.label) }
  // A product that lacks something is not ready anyway: only an else finished one waits for the look.
  if (!miss.length) add('check', of('check')[0]?.label)
  const here = u.sizes.reduce((n, s) => n + Math.max(0, s.stockHere), 0), there = u.sizes.reduce((n, s) => n + Math.max(0, s.stockAmazon), 0)
  // What lies at Amazon is Amazon's to send: another channel sells only what stands in our own house.
  if (spot.channel === 'AMAZON' ? here + there === 0 : here === 0) add('stock', 'No stock here')
  return miss
}

const salesKept = new WorkspaceCache<string, { until: number; sold: Promise<Map<string, Map<string, number>>> }>(2)
/** Pieces of the last 30 days for each product and place, by the one rule of sales. */
async function soldBy(): Promise<Map<string, Map<string, number>>> {
  const now = Date.now(), there = salesKept.get('sold')
  if (there && there.until > now) return there.sold
  const sold = (async () => {
    const ctx = await readingContext(), today = dayOf(new Date(), ctx.place.timeZone), out = new Map<string, Map<string, number>>()
    for (const l of await readSales(rangeOfDays(addDays(today, 1 - FEW), today, ctx.place.timeZone), ctx)) {
      if (!l.productId || l.pieces <= 0) continue
      const by = out.get(l.productId) ?? new Map<string, number>()
      const key = `${l.channel}:${l.market}`
      by.set(key, (by.get(key) ?? 0) + l.pieces); out.set(l.productId, by)
    }
    return out
  })()
  salesKept.set('sold', { until: now + 120_000, sold })
  sold.catch(() => salesKept.delete('sold'))
  return sold
}
/** "Amazon IT, DE · eBay IT": the places it sells at, the strongest first. */
export function placesWords(keys: readonly string[]): string {
  const by = new Map<string, string[]>()
  for (const key of keys) { const [channel, market] = key.split(':'); by.set(channel, [...(by.get(channel) ?? []), market]) }
  // A shop sells everywhere from one place: the country is the buyer's, not a place of ours.
  for (const shop of ['SHOPIFY', 'ETSY']) if (by.has(shop)) by.set(shop, ['GLOBAL'])
  return [...by].map(([channel, markets]) => { const names = markets.map((m) => placeName(channel, m)); return [names[0], ...names.slice(1).map((n) => n.split(' ').pop()!)].join(', ') }).join(' · ')
}
export function keepAt(u: Unit, spot: Spot, book: PriceBook | null): number | null {
  const cost = u.sizes.find((s) => s.costCents !== null)?.costCents ?? null
  if (!book || u.priceCents === null || cost === null || spot.currency !== masterCurrency()) return null
  const parts = partsOf(book, { channel: spot.channel, marketplace: spot.market, currency: spot.currency, fba: false, costCents: cost, referralPercent: null, fbaFeeCents: null })
  return parts ? keepOf(u.priceCents, parts.parts)?.keepCents ?? null : null
}

/** Every product that can be listed and the places it is not on, without the ones a person said "never" to. */
async function gaps() {
  const [spots, { units, rows }, no] = await Promise.all([readSpots(), catalogue(), prisma.productPlaceNo.findMany()])
  const never = new Map(no.map((n) => [`${n.productId}|${n.channel}:${n.marketplace}`, n]))
  const listed = new Map(units.map((u) => [u.id, listedAt(u)])), can = units.filter((u) => u.status !== 'INACTIVE')
  const missing = (spot: Spot) => can.filter((u) => !listed.get(u.id)!.has(spot.key) && !never.has(`${u.id}|${spot.key}`))
  return { spots, units, rows, never, listed, missing }
}
const ORDER = ['EBAY', 'AMAZON', 'ETSY', 'SHOPIFY']
/** eBay first (one listing for a family), and there the place where most is missing. */
const sorted = <T extends { channel: string; n: number }>(spots: T[]) => [...spots].sort((a, b) => ORDER.indexOf(a.channel) - ORDER.indexOf(b.channel) || b.n - a.n)

/** The number on the tab: the place that opens first. On a store page only the places of that store count. */
export async function countMissing(scope: { channel: string | null; market: string | null } = { channel: null, market: null }): Promise<number> {
  const g = await gaps(), spots = g.spots.filter((s) => (!scope.channel || s.channel === scope.channel) && (!scope.market || s.market === scope.market))
  return sorted(spots.map((s) => ({ ...s, n: g.missing(s).length }))).find((s) => s.n)?.n ?? 0
}
export async function missingPage(wanted: string | null, channel: string | null = null): Promise<MissingPage> {
  const g = await gaps(), spots = sorted(g.spots.filter((s) => !channel || s.channel === channel).map((s) => ({ ...s, n: g.missing(s).length })))
  const spot = spots.find((s) => s.key === wanted) ?? spots.find((s) => s.n) ?? spots[0] ?? null
  if (!spot) return { spots: [], spot: null, rows: [], never: [], at: new Date().toISOString() }
  const list = g.missing(spot), [blocks, sold, book, context] = await Promise.all([readBlocks(list, [spot]), soldBy(), priceBook().catch(() => null), productCategoryContext(list.map((u) => u.id), spot.channel, spot.market, spot.accountId).catch(() => null)])
  const others = g.spots.filter((s) => s.channel === spot.channel && s.key !== spot.key), today = dayOf(new Date(), 'Europe/Rome')
  const rows = list.map((u): GapRow => {
    const by = new Map<string, number>()
    for (const id of [u.id, ...u.sizes.map((s) => s.id)]) for (const [key, n] of sold.get(id) ?? []) by.set(key, (by.get(key) ?? 0) + n)
    const where = [...by].sort((a, b) => b[1] - a[1]), pieces = where.reduce((n, [, k]) => n + k, 0)
    const category = !context ? undefined : spot.channel === 'SHOPIFY' ? 'store' : context.byRow.get(`${u.id}:`)?.channelCategoryId ?? null
    return {
      id: u.id, name: u.name.trim(), sku: u.sku, colours: coloursOf(u).map((c) => c.name).filter(Boolean).join(', '), photo: u.photo, sizes: u.sizes.length, productIds: u.kind === 'family' ? [u.id] : u.sizes.map((s) => s.id),
      sold: pieces, soldAt: pieces ? placesWords(where.map(([key]) => key)) : null, note: pieces ? null : isDraft(u) ? 'not finished' : dayOf(u.createdAt, 'Europe/Rome') === today ? 'new today' : g.listed.get(u.id)!.size ? 'nothing in 30 days' : 'listed nowhere',
      priceCents: priceThere(u, spot), keepCents: keepAt(u, spot, book), here: u.sizes.reduce((n, s) => n + Math.max(0, s.stockHere), 0), amazon: u.sizes.reduce((n, s) => n + Math.max(0, s.stockAmazon), 0),
      miss: missingAt(u, spot, g.rows, category, blocks(u, spot)), also: others.filter((s) => !g.listed.get(u.id)!.has(s.key) && !g.never.has(`${u.id}|${s.key}`)).map((s) => s.market),
    }
  }).sort((a, b) => b.sold - a.sold || Number(a.note === 'not finished') - Number(b.note === 'not finished') || a.miss.length - b.miss.length || a.name.localeCompare(b.name))
  // The photos are asked last, and only for the ones that lack nothing else: that look costs more.
  const done = new Set(rows.filter((r) => !r.miss.length).map((r) => r.id)), photos = await readPhotoBlocks(list.filter((u) => done.has(u.id)), spot)
  for (const r of rows) { const p = photos.get(r.id); if (p) r.miss.push({ id: 'photo', label: p[0].label }) }
  const names = new Map(g.units.map((u) => [u.id, u]))
  return {
    spots: spots.map(({ key, channel, market, name, currency, accountId, n }) => ({ key, channel, market, name, currency, accountId, n })), spot: spot.key, rows,
    never: [...g.never.values()].filter((n) => `${n.channel}:${n.marketplace}` === spot.key && names.has(n.productId)).map((n) => ({ id: n.productId, name: names.get(n.productId)!.name, sku: names.get(n.productId)!.sku, photo: names.get(n.productId)!.photo, by: n.createdByName, at: n.createdAt.toISOString() })),
    at: new Date().toISOString(),
  }
}

export async function sayNeverHere(input: { productIds: readonly string[]; spot: string; undo: boolean; actor: Actor }): Promise<void> {
  const [channel, marketplace] = input.spot.split(':')
  if (!channel || !marketplace || !input.productIds.length) return
  if (input.undo) await prisma.productPlaceNo.deleteMany({ where: { productId: { in: [...input.productIds] }, channel, marketplace } })
  else await prisma.productPlaceNo.createMany({ data: input.productIds.map((productId) => ({ productId, channel, marketplace, createdById: input.actor.id, createdByName: input.actor.name })), skipDuplicates: true })
}
