/**
 * "Make ready": everything one place asks for one product, in one window. What is there has a tick; what is missing is open, with
 * what Nexus would take. The category and the facts are saved into a DRAFT of the listing: nothing is sent. "Publish…" opens the
 * publish window that exists, and that one asks one last time.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { languageName } from '../content/content-ai.js'
import { ebayPolicyKnownMissing } from '../ebay-account-defaults.js'
import { masterCurrency } from '../fx-rate.service.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import type { Actor } from '../pim/family-moves.service.js'
import { channelCategoryField } from '../pim/mapping/category-mapping.service.js'
import { productCategoryContext } from '../pim/product-category-context.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { priceBook } from '../pricing/prices/price-book.js'
import { applyProductBulkEdits } from '../products/bulk-edit.service.js'
import { searchTaxonomy, taxonomyNames } from '../taxonomy/repository.js'
import { deleteTouchedDrafts } from './draft-rows.js'
import { keepAt, missingAt, priceThere } from './missing.js'
import { placesOf, readSpots, type Spot } from './places.js'
import { catalogue, contentRows, factsOf, forgetTexts, listingAt, speakersAt, unitStanding } from './texts-read.js'
import { rebuildOnce } from './readiness-once.js'
import { coloursOf, readUnits, sizeWord, type Unit } from './units.js'

export class ReadyError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }

export interface ReadyCheck { id: 'category' | 'text' | 'photo' | 'price' | 'stock' | 'code' | 'shipping' | 'returns'; label: string; ok: boolean; words: string; /** What lies at Amazon stays there. */ locked?: string; act?: { label: string; to: 'texts' | 'images' | 'pricing' | 'sheet' | 'codes' } }
export interface CategoryOption { id: string; name: string; path: string; like: number; of: number }
export interface AskedFact { field: string; label: string; options: Array<{ value: string; label: string }> | null; value: string; from: string | null }
export interface ReadyView {
  id: string; name: string; sku: string; colours: number; sizes: number; spot: string; channel: string; market: string; accountId: string; place: string; language: string
  checks: ReadyCheck[]; missing: number
  category: { current: { id: string; name: string } | null; own: boolean; options: CategoryOption[] } | null
  facts: AskedFact[]
  preview: { photo: string | null; title: string; translated: boolean; priceCents: number | null; currency: string; sizes: Array<{ label: string; out: boolean }>; out: string | null }
  /** Other places of this channel where it is not listed and its text is there. */
  also: Array<{ spot: string; place: string; language: string; accountId: string; ready: boolean }>
  productIds: string[]
  costHidden?: boolean
}

const leaf = (path: string) => path.split(/\s*[›>]\s*/).pop() ?? path
const handled = new Set(['title', 'name', 'description', 'bulletPoints', 'keywords', 'price', 'basePrice', 'gtin', 'ean', 'upc', 'categoryId', 'productType', 'quantity', 'images'])

async function subject(id: string, spotKey: string): Promise<{ unit: Unit; spot: Spot; spots: Spot[] }> {
  const [spots, direct] = await Promise.all([readSpots(), readUnits({ ids: [id] })]), spot = spots.find((s) => s.key === spotKey)
  if (!spot) throw new ReadyError('This place is not connected any more.', 404)
  const first = direct.find((u) => u.id === id || u.sizes.some((s) => s.id === id))
  const unit = first?.kind === 'loose' ? (await readUnits()).find((u) => u.sizes.some((s) => s.id === id)) : first
  if (!unit) throw new ReadyError('This product is not here any more.', 404)
  return { unit, spot, spots }
}

/** The categories that products like this one have on this place, the most used first. */
async function categoriesLike(unit: Unit, spot: Spot): Promise<CategoryOption[]> {
  const { units } = await catalogue(), like = units.filter((u) => u.id !== unit.id && u.type && u.type === unit.type)
  if (!like.length) return []
  const context = await productCategoryContext(like.map((u) => u.id), spot.channel, spot.market, spot.accountId), uses = new Map<string, number>()
  for (const u of like) { const c = context.byRow.get(`${u.id}:`)?.channelCategoryId; if (c) uses.set(c, (uses.get(c) ?? 0) + 1) }
  const all = [...uses.values()].reduce((a, b) => a + b, 0), names = await taxonomyNames(spot.channel, spot.market, [...uses.keys()]).catch(() => ({} as Record<string, string>))
  return [...uses].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => ({ id, name: names[id] ? leaf(names[id]) : `Category ${id}`, path: names[id] ?? '', like: n, of: all }))
}

export async function readReady(id: string, spotKey: string): Promise<ReadyView> {
  const { unit, spot, spots } = await subject(id, spotKey), root = unit.kind === 'family' ? unit.id : unit.sizes[0].id, [place] = placesOf([spot])
  const [context, rows, book, sheet, account, known] = await Promise.all([
    productCategoryContext([root], spot.channel, spot.market, spot.accountId).catch(() => null), contentRows([unit.id, ...unit.sizes.map((s) => s.id)]), priceBook().catch(() => null),
    getStudioSheet({ productId: root, scope: 'channel' as never, market: spot.market, channel: spot.channel, accountId: spot.accountId, locale: spot.languages[0] }).catch((error) => { logger.warn('make-ready: the sheet could not be read', { error: error instanceof Error ? error.message : String(error) }); return null }),
    prisma.channelConnection.findUnique({ where: { id: spot.accountId }, select: { connectionMetadata: true } }), factsOf(unit),
  ])
  const found = context?.byRow.get(`${root}:`) ?? null, categoryId = found?.channelCategoryId ?? null
  const miss = missingAt(unit, spot, rows, spot.channel === 'SHOPIFY' ? 'store' : categoryId), lacks = (what: string) => miss.find((m) => m.id === what)
  const standing = unitStanding(unit, place, rows, spot.languages), limit = { AMAZON: 200, EBAY: 80, ETSY: 140, SHOPIFY: 255 }[spot.channel] ?? 0
  const row = sheet?.rows.find((r) => r.id === root) ?? null, columns = new Map((sheet?.columns ?? []).map((c) => [c.key, c]))
  const required = ((row as unknown as { completeness?: { required?: { missing?: Array<{ key: string; label: string }> } } } | null)?.completeness?.required?.missing ?? []).filter((m) => !handled.has(m.key))
  const facts = required.map((m): AskedFact => {
    const column = columns.get(m.key) as unknown as { writeField?: string; label?: string; options?: string[]; optionLabels?: Record<string, string> } | undefined
    const options = column?.options?.length ? column.options.map((value) => ({ value, label: column.optionLabels?.[value] ?? value })) : null
    // What the product says about itself, when the channel's list has the same word; "New" for a thing that nobody wore.
    const own = known.facts.find((f) => f.key === m.key || f.label.toLowerCase() === (column?.label ?? m.label).toLowerCase())
    const value = m.key === 'conditionId' ? options?.[0]?.value ?? '' : own && (!options || options.some((o) => o.value.toLowerCase() === own.value.toLowerCase())) ? own.value : ''
    return { field: column?.writeField ?? `attr_${m.key}`, label: column?.label ?? m.label, options, value, from: value && own ? 'the product' : null }
  })
  const here = unit.sizes.reduce((n, s) => n + Math.max(0, s.stockHere), 0), amazon = unit.sizes.reduce((n, s) => n + Math.max(0, s.stockAmazon), 0), withCode = unit.sizes.filter((s) => s.code).length
  const keep = keepAt(unit, spot, book), there = priceThere(unit, spot), money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: spot.currency }).format(cents / 100)
  const names = categoryId ? await taxonomyNames(spot.channel, spot.market, [categoryId]).catch(() => ({} as Record<string, string>)) : {}
  const policies = spot.channel === 'EBAY' ? ebayPolicyKnownMissing(account?.connectionMetadata, spot.market) : null
  const policy = (kind: 'shipping' | 'return', what: string): { ok: boolean; words: string } => (policies![kind] === true ? { ok: false, words: `Your eBay account has no ${what} policy for ${spot.market}. Make one at eBay first.` } : { ok: true, words: policies![kind] === false ? `The ${what} policy of your eBay account` : `eBay takes the ${what} policy of your account` })
  const photosEach = unit.kind === 'family' ? coloursOf(unit).length : 1
  const checks: ReadyCheck[] = [
    ...(spot.channel === 'SHOPIFY' ? [] : [{ id: 'category' as const, label: spot.channel === 'AMAZON' ? 'Kind' : 'Category', ok: !!categoryId && !facts.length, words: categoryId ? (names[categoryId] ? leaf(names[categoryId]) : spot.channel === 'AMAZON' ? categoryId : `Category ${categoryId}`) : 'No category yet' }]),
    { id: 'text', label: 'Text', ok: !lacks('text'), words: lacks('text') ? `The ${lacks('text')!.label} is missing` : `${languageName(place.language)}. Title: ${standing.title.text.length} of ${limit} letters`, act: { label: lacks('text') ? 'Write it' : 'Read it', to: 'texts' } },
    { id: 'photo', label: 'Photos', ok: !lacks('photo'), words: lacks('photo')?.label === 'Photo' ? 'There is no photo' : lacks('photo') ? `The biggest photo has ${unit.photoSide} pixels. That is too small` : `${unit.photos}${photosEach > 1 ? ` for ${photosEach} colours` : ''}${unit.photoSide ? ', big enough' : ''}`, act: { label: lacks('photo') ? 'Add' : 'Look', to: 'images' } },
    { id: 'price', label: 'Price', ok: !lacks('price'), words: lacks('price') ? (spot.currency === masterCurrency() ? 'A size has no price' : `There is no price in ${spot.currency} yet`) : `${money(there!)}${spot.currency === masterCurrency() ? ', the shared price' : ''}.${keep === null ? '' : ` You keep ${money(keep)}`}`, act: { label: 'Change', to: 'sheet' } },
    { id: 'stock', label: 'Stock', ok: !lacks('stock'), words: spot.channel === 'AMAZON' ? `${here} pieces here` : here ? `${here} ${here === 1 ? 'piece' : 'pieces'} here.` : 'Nothing is in your own house. Buy it first.', ...(amazon ? { locked: `${amazon} at Amazon stay at Amazon` } : {}) },
    { id: 'code', label: 'Bar codes', ok: !lacks('code'), words: `${withCode} of ${unit.sizes.length}`, ...(lacks('code') ? { act: { label: 'Type them', to: 'codes' as const } } : {}) },
    ...(policies ? [{ id: 'shipping' as const, label: 'Shipping', ...policy('shipping', 'shipping'), act: { label: 'Change', to: 'sheet' as const } }, { id: 'returns' as const, label: 'Returns', ...policy('return', 'return'), act: { label: 'Change', to: 'sheet' as const } }] : []),
  ]
  const listed = new Set([...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.status !== 'DRAFT').map((l) => `${l.channel}:${l.market}`))
  const never = new Set((await prisma.productPlaceNo.findMany({ where: { productId: unit.id } })).map((n) => `${n.channel}:${n.marketplace}`))
  const others = spots.filter((s) => s.channel === spot.channel && s.key !== spot.key && !listed.has(s.key) && !never.has(s.key)), contexts = await Promise.all(others.map((s) => productCategoryContext([root], s.channel, s.market, s.accountId).catch(() => null)))
  const colours = coloursOf(unit), show = colours[0]?.sizes ?? unit.sizes, out = show.filter((s) => s.stockHere <= 0 && spot.channel !== 'AMAZON')
  return {
    id: unit.id, name: unit.name.trim(), sku: unit.sku, colours: colours.filter((c) => c.name).length, sizes: unit.sizes.length, spot: spot.key, channel: spot.channel, market: spot.market, accountId: spot.accountId, place: spot.name, language: place.language, checks, missing: checks.filter((c) => !c.ok).length,
    category: spot.channel === 'SHOPIFY' ? null : { current: categoryId ? { id: categoryId, name: names[categoryId] ?? categoryId } : null, own: !!listingAt(rows, root, place) && !!categoryId, options: await categoriesLike(unit, spot).catch(() => []) },
    facts, preview: {
      photo: unit.photo, title: standing.title.text || unit.name, translated: !standing.title.missing, priceCents: lacks('price') ? null : there, currency: spot.currency, sizes: show.map((s) => ({ label: sizeWord(s.size), out: s.stockHere <= 0 && spot.channel !== 'AMAZON' })),
      out: out.length ? `${[colours[0]?.name, out.map((s) => sizeWord(s.size)).join(', ')].filter(Boolean).join(' ')} ${out.length === 1 ? 'is' : 'are'} out of stock.` : null,
    },
    also: others.flatMap((s, i) => { const m = missingAt(unit, s, rows, s.channel === 'SHOPIFY' ? 'store' : contexts[i]?.byRow.get(`${root}:`)?.channelCategoryId ?? null); return m.some((x) => x.id === 'text') ? [] : [{ spot: s.key, place: s.name, language: languageName(s.languages[0]), accountId: s.accountId, ready: !m.length }] }),
    productIds: unit.kind === 'family' ? [unit.id] : unit.sizes.map((s) => s.id),
  }
}

export interface ReadyUndo { drafts: string[]; before: Array<{ id: string; field: string; value: unknown }>; channel: string; market: string; accountId: string }
type Who = Actor & { ip?: string | null }
async function write(changes: ReadonlyArray<{ id: string; field: string; value: unknown }>, at: { channel: string; market: string; accountId: string }, actor: Who) {
  const shared = changes.filter((c) => c.field === 'productType'), own = changes.filter((c) => c.field !== 'productType')
  for (const part of [shared, own]) {
    if (!part.length) continue
    const answer = await applyProductBulkEdits({
      changes: part.map((c) => ({ ...c, ...(part === own ? { target: 'channel' as const, intent: c.value === null ? 'reset' as const : 'set' as const } : {}) })),
      ...(part === own ? { marketplaceContexts: [{ channel: at.channel, marketplace: at.market, accountId: at.accountId } as never] } : {}),
    }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, logger })
    if (answer.errors?.length) throw new ReadyError(answer.errors[0].error)
  }
}
/** Saves the category and the facts into the draft of this place. Nothing is sent; Undo takes a draft away that was made for it. */
export async function saveReady(id: string, spotKey: string, ask: { categoryId?: string; facts?: Record<string, string> }, actor: Who): Promise<{ undo: ReadyUndo }> {
  const { unit, spot } = await subject(id, spotKey), roots = unit.kind === 'family' ? [unit.id] : unit.sizes.map((s) => s.id), at = { channel: spot.channel, market: spot.market, accountId: spot.accountId }
  const [place] = placesOf([spot]), rows = await contentRows([unit.id, ...unit.sizes.map((s) => s.id)])
  if (speakersAt(unit, place, rows).some((p) => { const l = listingAt(rows, p, place); return l && l.listingStatus !== 'DRAFT' })) throw new ReadyError('It is listed there already. Change it in the studio.')
  const field = channelCategoryField(spot.channel), changes: Array<{ id: string; field: string; value: unknown }> = [], before: ReadyUndo['before'] = []
  const made = await ensureDraftListingsInTransaction({ ...at, productIds: roots, family: true }), drafts = made.filter((m) => m.created).map((m) => m.id)
  const listings = new Map((await prisma.channelListing.findMany({ where: { productId: { in: roots }, channel: spot.channel, marketplace: spot.market, aliasKey: '' }, select: { productId: true, platformAttributes: true } })).map((l) => [l.productId, (l.platformAttributes ?? {}) as Record<string, unknown>]))
  const set = (productId: string, name: string, value: string, key: string) => { changes.push({ id: productId, field: name, value }); before.push({ id: productId, field: name, value: listings.get(productId)?.[key] ?? null }) }
  if (ask.categoryId && field) {
    if (spot.channel === 'AMAZON') { const was = await prisma.product.findMany({ where: { id: { in: [...new Set([...roots, ...unit.sizes.map((s) => s.id)])] } }, select: { id: true, productType: true } }); for (const p of was) { changes.push({ id: p.id, field: 'productType', value: ask.categoryId }); before.push({ id: p.id, field: 'productType', value: p.productType }) } } else for (const r of roots) set(r, `attr_${field}`, ask.categoryId, field)
  }
  for (const [name, value] of Object.entries(ask.facts ?? {})) if (/^attr_[A-Za-z0-9_.]+$/.test(name) && value.trim()) for (const r of roots) set(r, name, value.trim(), name.slice(5))
  try { if (changes.length) await rebuildOnce(roots[0], at, () => write(changes, at, actor)) } catch (error) { await deleteTouchedDrafts(drafts); throw error }
  forgetTexts()
  return { undo: { drafts, before, ...at } }
}
export async function undoReady(undo: ReadyUndo, actor: Who): Promise<void> {
  if (!undo?.channel || !undo.market || !Array.isArray(undo.before) || undo.before.length > 500) throw new ReadyError('This cannot be taken back.', 400)
  // Drafts that were made for it go away whole; a draft that stood there before gets its old values.
  const work = async () => {
    const gone = undo.drafts?.length ? await deleteTouchedDrafts(undo.drafts) : 0, rest = undo.before.filter((b) => b.field === 'productType' || !gone)
    if (rest.length) await write(rest, undo, actor)
  }
  if (undo.before[0]) await rebuildOnce(undo.before[0].id, undo, work); else await work()
  forgetTexts()
}
/** "Look for another category": in the downloaded tree of this channel, no call to it. */
export async function findCategories(spotKey: string, query: string): Promise<{ items: Array<{ id: string; name: string; path: string }>; known: boolean }> {
  const [channel, market] = spotKey.split(':')
  const found = await searchTaxonomy(channel, market, { query, assignableOnly: true, page: 1 }), items = (found.items as Array<{ externalId: string; name: string; path: string }>).slice(0, 12)
  return { items: items.map((i) => ({ id: i.externalId, name: i.name, path: i.path })), known: found.state !== 'missing' }
}
