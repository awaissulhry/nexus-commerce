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
import { PRIMARY_CONTENT_LOCALE } from '../pim/content-locale.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import type { Actor } from '../pim/family-moves.service.js'
import { channelCategoryField } from '../pim/mapping/category-mapping.service.js'
import { productCategoryContext } from '../pim/product-category-context.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { priceBook } from '../pricing/prices/price-book.js'
import { saveEdits } from './save-edits.js'
import { searchTaxonomy, taxonomyNames } from '../taxonomy/repository.js'
import { allowedWord, NAME, ofThisPlace, ownValue, pinOf, shown, wordless } from './copy-markets.js'
import { deleteTouchedDrafts } from './draft-rows.js'
import { keepAt, missingAt, priceThere } from './missing.js'
import { placesOf, readSpots, type Spot } from './places.js'
import { readBlocks, readPhotoBlocks } from './publish-takes.js'
import { catalogue, contentRows, factsOf, forgetTexts, listingAt, speakersAt, unitStanding } from './texts-read.js'
import { reconcileFamilyReadiness } from '../pim/readiness-index.service.js'
import { rebuildOnce } from './readiness-once.js'
import { coloursOf, readUnits, sizeWord, type Unit } from './units.js'

export class ReadyError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }

export interface ReadyCheck { id: 'category' | 'text' | 'photo' | 'price' | 'stock' | 'code' | 'shipping' | 'returns' | 'ship' | 'rules' | 'asked' | 'check'; label: string; ok: boolean; words: string; /** What lies at Amazon stays there. */ locked?: string; act?: { label: string; to: 'texts' | 'images' | 'pricing' | 'sheet' | 'codes' | 'mapping' } }
export interface CategoryOption { id: string; name: string; path: string; like: number; of: number }
export interface AskedFact {
  /** The column of the sheet. */
  field: string; label: string; options: Array<{ value: string; label: string }> | null
  /** What Nexus would take: only a word of this market. */
  value: string; from: string | null
  /** The product says it in another language: it is never put in here, a person translates it. */
  other?: { words: string; language: string }
  max?: number
}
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
export async function categoriesLike(unit: Unit, spot: Spot): Promise<CategoryOption[]> {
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
  let stops = (await readBlocks([unit], [spot]))(unit, spot)
  // Nobody has looked at this family since it changed: look now, so that the window says what Publish would say.
  if (stops.some((b) => b.id === 'check')) { await reconcileFamilyReadiness(root).catch((error) => logger.warn('make-ready: the readiness could not be written', { error: error instanceof Error ? error.message : String(error) })); stops = (await readBlocks([unit], [spot]))(unit, spot) }
  stops = [...stops, ...((await readPhotoBlocks([unit], spot)).get(unit.id) ?? [])]
  const miss = missingAt(unit, spot, rows, spot.channel === 'SHOPIFY' ? 'store' : categoryId, stops), lacks = (what: string) => miss.find((m) => m.id === what)
  const standing = unitStanding(unit, place, rows, spot.languages), limit = { AMAZON: 200, EBAY: 80, ETSY: 140, SHOPIFY: 255 }[spot.channel] ?? 0
  const row = sheet?.rows.find((r) => r.id === root) ?? null, columns = new Map((sheet?.columns ?? []).map((c) => [c.key, c]))
  // Shopify asks for no category here, so its facts have no box in this window: they are named, with the way to the studio.
  const required = spot.channel === 'SHOPIFY' ? [] : ((row as unknown as { completeness?: { required?: { missing?: Array<{ key: string; label: string }> } } } | null)?.completeness?.required?.missing ?? []).filter((m) => !handled.has(m.key.replace(/_\d+$/, '')))
  const facts = required.map((m): AskedFact => {
    const column = columns.get(m.key) as unknown as { label?: string; options?: string[]; optionLabels?: Record<string, string>; maxLength?: number } | undefined, label = column?.label ?? m.label
    const options = column?.options?.length ? column.options.map((value) => ({ value, label: column.optionLabels?.[value] ?? value })) : null
    const own = known.facts.find((f) => f.key === m.key || f.label.toLowerCase() === label.toLowerCase())
    return { field: m.key, label, options, ...factValue({ key: m.key, options, labels: column?.optionLabels, said: own?.value ?? '', language: spot.languages[0] }), ...(column?.maxLength ? { max: column.maxLength } : {}) }
  })
  // What else stops a publish and has no box here: a text nobody read, a size without its value, the theme of the sizes.
  const asked = new Set([...facts.map((f) => f.field), ...facts.map((f) => f.label.toLowerCase())]), rest = stops.filter((b) => b.id === 'asked' && !asked.has(b.field) && !asked.has(b.label.toLowerCase())), stop = (what: string) => stops.find((b) => b.id === what)
  const here = unit.sizes.reduce((n, s) => n + Math.max(0, s.stockHere), 0), amazon = unit.sizes.reduce((n, s) => n + Math.max(0, s.stockAmazon), 0), withCode = unit.sizes.filter((s) => s.code).length
  const keep = keepAt(unit, spot, book), there = priceThere(unit, spot), money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: spot.currency }).format(cents / 100)
  const names = categoryId ? await taxonomyNames(spot.channel, spot.market, [categoryId]).catch(() => ({} as Record<string, string>)) : {}
  const policies = spot.channel === 'EBAY' ? ebayPolicyKnownMissing(account?.connectionMetadata, spot.market) : null
  const policy = (kind: 'shipping' | 'return', what: string): { ok: boolean; words: string } => (policies![kind] === true ? { ok: false, words: `Your eBay account has no ${what} policy for ${spot.market}. Make one at eBay first.` } : { ok: true, words: policies![kind] === false ? `The ${what} policy of your eBay account` : `eBay takes the ${what} policy of your account` })
  const photosEach = unit.kind === 'family' ? coloursOf(unit).length : 1
  const checks: ReadyCheck[] = [
    ...(spot.channel === 'SHOPIFY' ? [] : [{ id: 'category' as const, label: spot.channel === 'AMAZON' ? 'Kind' : 'Category', ok: !!categoryId && !facts.length, words: categoryId ? (names[categoryId] ? leaf(names[categoryId]) : spot.channel === 'AMAZON' ? categoryId : `Category ${categoryId}`) : 'No category yet' }]),
    { id: 'text', label: 'Text', ok: !lacks('text') && !lacks('review'), words: lacks('text') ? (standing.title.missing || !stop('text') ? `The ${lacks('text')!.label} is missing` : stop('text')!.words) : lacks('review') ? `Nobody has read the ${languageName(place.language)} text yet. Read it before buyers do` : `${languageName(place.language)}. Title: ${standing.title.text.length} of ${limit} letters`, act: { label: lacks('text') ? 'Write it' : 'Read it', to: 'texts' } },
    ...(lacks('rules') ? [{ id: 'rules' as const, label: 'Rules', ok: false, words: stop('rules')!.words, act: { label: 'Get them', to: 'mapping' as const } }] : []),
    ...(lacks('category') ? [] : rest.map((b) => ({ id: 'asked' as const, label: b.label, ok: false, words: b.words, act: { label: 'Open', to: 'sheet' as const } }))),
    ...(lacks('ship') ? [{ id: 'ship' as const, label: 'Who sends it', ok: false, words: stop('ship')!.words, act: { label: 'Choose', to: 'sheet' as const } }] : []),
    ...(lacks('check') ? [{ id: 'check' as const, label: 'Look', ok: false, words: stop('check')!.words }] : []),
    { id: 'photo', label: 'Photos', ok: !lacks('photo'), words: lacks('photo') && (stop('photo') || lacks('photo')!.label === 'Photo') ? stop('photo')?.words ?? 'There is no photo' : lacks('photo') ? `The biggest photo has ${unit.photoSide} pixels. That is too small` : `${unit.photos}${photosEach > 1 ? ` for ${photosEach} colours` : ''}${unit.photoSide ? ', big enough' : ''}`, act: { label: lacks('photo') ? 'Add' : 'Look', to: 'images' } },
    { id: 'price', label: 'Price', ok: !lacks('price'), words: lacks('price') ? (spot.currency === masterCurrency() ? 'A size has no price' : `There is no price in ${spot.currency} yet`) : `${money(there!)}${spot.currency === masterCurrency() ? ', the shared price' : ''}.${keep === null ? '' : ` You keep ${money(keep)}`}`, act: { label: 'Change', to: 'sheet' } },
    { id: 'stock', label: 'Stock', ok: !lacks('stock'), words: spot.channel === 'AMAZON' ? `${here} pieces here` : here ? `${here} ${here === 1 ? 'piece' : 'pieces'} here.` : 'Nothing is in your own house. Buy it first.', ...(amazon ? { locked: `${amazon} at Amazon stay at Amazon` } : {}) },
    { id: 'code', label: 'Bar codes', ok: !lacks('code'), words: `${withCode} of ${unit.sizes.length}`, ...(lacks('code') ? { act: { label: 'Type them', to: 'codes' as const } } : {}) },
    ...(policies ? [{ id: 'shipping' as const, label: 'Shipping', ...policy('shipping', 'shipping'), act: { label: 'Change', to: 'sheet' as const } }, { id: 'returns' as const, label: 'Returns', ...policy('return', 'return'), act: { label: 'Change', to: 'sheet' as const } }] : []),
  ]
  const listed = new Set([...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.status !== 'DRAFT').map((l) => `${l.channel}:${l.market}`))
  const never = new Set((await prisma.productPlaceNo.findMany({ where: { productId: unit.id } })).map((n) => `${n.channel}:${n.marketplace}`))
  const others = spots.filter((s) => s.channel === spot.channel && s.key !== spot.key && !listed.has(s.key) && !never.has(s.key)), stopsAt = await readBlocks([unit], others), contexts = await Promise.all(others.map((s) => productCategoryContext([root], s.channel, s.market, s.accountId).catch(() => null)))
  const colours = coloursOf(unit), show = colours[0]?.sizes ?? unit.sizes, out = show.filter((s) => s.stockHere <= 0 && spot.channel !== 'AMAZON')
  return {
    id: unit.id, name: unit.name.trim(), sku: unit.sku, colours: colours.filter((c) => c.name).length, sizes: unit.sizes.length, spot: spot.key, channel: spot.channel, market: spot.market, accountId: spot.accountId, place: spot.name, language: place.language, checks, missing: checks.filter((c) => !c.ok).length,
    category: spot.channel === 'SHOPIFY' ? null : { current: categoryId ? { id: categoryId, name: names[categoryId] ?? categoryId } : null, own: !!listingAt(rows, root, place) && !!categoryId, options: await categoriesLike(unit, spot).catch(() => []) },
    facts, preview: {
      photo: unit.photo, title: standing.title.text || unit.name, translated: !standing.title.missing, priceCents: lacks('price') ? null : there, currency: spot.currency, sizes: show.map((s) => ({ label: sizeWord(s.size), out: s.stockHere <= 0 && spot.channel !== 'AMAZON' })),
      out: out.length ? `${[colours[0]?.name, out.map((s) => sizeWord(s.size)).join(', ')].filter(Boolean).join(' ')} ${out.length === 1 ? 'is' : 'are'} out of stock.` : null,
    },
    also: others.flatMap((s, i) => { const m = missingAt(unit, s, rows, s.channel === 'SHOPIFY' ? 'store' : contexts[i]?.byRow.get(`${root}:`)?.channelCategoryId ?? null, stopsAt(unit, s)); return m.some((x) => x.id === 'text') ? [] : [{ spot: s.key, place: s.name, language: languageName(s.languages[0]), accountId: s.accountId, ready: !m.length }] }),
    productIds: unit.kind === 'family' ? [unit.id] : unit.sizes.map((s) => s.id),
  }
}

/**
 * What goes into a box before a person looks: "New" for a thing that nobody wore; a word of the market's own list that is the same;
 * a name or a number. A word of another language never: it stands beside the empty box, with "Translate".
 */
export function factValue(ask: { key: string; options: AskedFact['options']; labels?: Record<string, string>; said: string; language: string }): Pick<AskedFact, 'value' | 'from' | 'other'> {
  if (ask.key === 'conditionId') return { value: ask.options?.[0]?.value ?? '', from: null }
  if (!ask.said) return { value: '', from: null }
  const word = ask.options ? allowedWord(ask.said, ask.options.map((o) => o.value), ask.labels) : ask.language === PRIMARY_CONTENT_LOCALE || wordless(ask.said) || NAME.test(ask.key) ? ask.said : null
  if (word) return { value: word, from: 'the product' }
  return ask.language === PRIMARY_CONTENT_LOCALE ? { value: '', from: null } : { value: '', from: null, other: { words: ask.said, language: languageName(PRIMARY_CONTENT_LOCALE) } }
}

/** One value that was changed. `wrote`: what this saving put there — Undo touches it only while it still stands. `fact`: the column of the sheet. */
interface Was { id: string; field: string; value: unknown; address?: unknown; fact?: string; wrote?: string }
export interface ReadyUndo { drafts: string[]; before: Was[]; channel: string; market: string; accountId: string; language?: string }
type Who = Actor & { ip?: string | null; can?: (right: string) => boolean }
interface Change { id: string; field: string; value: unknown; address?: unknown }
type At = Pick<ReadyUndo, 'channel' | 'market' | 'accountId'>
/** `language`: the words are saved in the language of the place, not in the one of the product. */
async function write(changes: readonly Change[], at: At & { language?: string }, actor: Who) {
  const shared = changes.filter((c) => c.field === 'productType'), own = changes.filter((c) => c.field !== 'productType')
  for (const part of [shared, own]) {
    if (!part.length) continue
    const answer = await saveEdits({
      changes: part.map(({ address, ...c }) => ({ ...c, ...(part === own ? { target: 'channel' as const, intent: c.value === null ? 'reset' as const : 'set' as const, ...(address ? ofThisPlace(address) : {}) } : {}) })) as never,
      ...(part === own ? { marketplaceContexts: [{ channel: at.channel, marketplace: at.market, accountId: at.accountId, ...(at.language ? { locale: at.language } : {}) } as never] } : {}),
    }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, logger })
    if (answer.errors?.length) throw new ReadyError(answer.errors[0].error)
  }
}
/** The facts of these products as the sheet of this place holds them: the field and the language they are saved in are the sheet's own. */
async function factsAt(roots: readonly string[], spot: Pick<Spot, 'channel' | 'market' | 'accountId' | 'languages'>) {
  const out = new Map<string, { columns: Map<string, { key: string; label: string; options?: string[]; mode?: string; shape?: string }>; values: Record<string, { value?: unknown; writeField: string; editable?: boolean; pinned?: boolean; mapped?: unknown; contentAddress?: unknown; contentAcknowledgement?: unknown } | undefined> }>()
  for (const root of roots) {
    const sheet = await getStudioSheet({ productId: root, scope: 'channel' as never, market: spot.market, channel: spot.channel, accountId: spot.accountId, locale: spot.languages[0] })
    const row = sheet.rows.find((r) => r.id === root && !(r as { aliasId?: string | null }).aliasId)
    if (row) out.set(root, { columns: new Map(sheet.columns.map((c) => [c.key, c as never])), values: row.values as never })
  }
  return out
}
/** Saves the category and the facts into the draft of this place. Nothing is sent; Undo takes a draft away that was made for it. */
export async function saveReady(id: string, spotKey: string, ask: { categoryId?: string; facts?: Record<string, string> }, actor: Who): Promise<{ undo: ReadyUndo }> {
  const { unit, spot } = await subject(id, spotKey), roots = unit.kind === 'family' ? [unit.id] : unit.sizes.map((s) => s.id), at = { channel: spot.channel, market: spot.market, accountId: spot.accountId, language: spot.languages[0] }
  const [place] = placesOf([spot]), rows = await contentRows([unit.id, ...unit.sizes.map((s) => s.id)])
  if (speakersAt(unit, place, rows).some((p) => { const l = listingAt(rows, p, place); return l && l.listingStatus !== 'DRAFT' })) throw new ReadyError('It is listed there already. Change it in the studio.')
  const field = channelCategoryField(spot.channel), facts = Object.entries(ask.facts ?? {}).flatMap(([key, v]) => (v.trim() ? [[key, v.trim()] as const] : [])), before: Was[] = []
  const drafts = (await ensureDraftListingsInTransaction({ ...at, productIds: roots, family: true })).filter((m) => m.created).map((m) => m.id)
  /** The category first: with it the place asks other facts. */
  const category = async () => {
    if (!ask.categoryId || !field) return
    const was = spot.channel === 'AMAZON' ? (await prisma.product.findMany({ where: { id: { in: [...new Set([...roots, ...unit.sizes.map((s) => s.id)])] } }, select: { id: true, productType: true } })).map((p): Was => ({ id: p.id, field: 'productType', value: p.productType }))
      : await categoryAt(roots, at, field)
    const now = was.filter((w) => w.value !== ask.categoryId)
    await write(now.map((w) => ({ id: w.id, field: w.field, value: ask.categoryId })), at, actor)
    before.push(...now.map((w) => ({ ...w, wrote: ask.categoryId })))
  }
  const words = async () => {
    if (!facts.length) return
    const changes: Change[] = [], was: Was[] = []
    for (const [root, { columns, values }] of await factsAt(roots, spot)) for (const [key, value] of facts) {
      const column = columns.get(key), cell = values[key]
      // The new category does not ask it any more.
      if (!column && ask.categoryId) continue
      if (!column || !cell || cell.editable === false) throw new ReadyError(`${column?.label ?? 'One of these facts'} cannot be saved in this window. Open the product in the studio.`)
      if (column.options?.length && column.mode !== 'open' && !column.options.includes(value)) throw new ReadyError(`“${value}” is no word of ${spot.name} for ${column.label}. Choose one of the list.`)
      const address = pinOf(cell), list = column.shape === 'list' || Array.isArray(cell.value), next = !list ? value : column.options?.includes(value) ? [value] : value.split(/\s*,\s*/).filter(Boolean)
      const own = ownValue(cell)
      if (own !== null && shown(own) === shown(next)) continue
      changes.push({ id: root, field: cell.writeField, value: next, address }); was.push({ id: root, field: cell.writeField, value: own, address, fact: key, wrote: shown(next) })
    }
    if (changes.length) await write(changes, at, actor)
    before.push(...was)
  }
  try { await rebuildOnce(roots[0], at, async () => { await category(); await words() }) } catch (error) {
    // Nothing half: the category that went in before a fact was refused goes back too.
    const gone = await deleteTouchedDrafts(drafts), rest = before.filter((w) => w.field === 'productType' || !gone)
    if (rest.length) await rebuildOnce(roots[0], at, () => write(rest, at, actor)).catch((e) => logger.error('make-ready: a category could not be put back', { error: e instanceof Error ? e.message : String(e) }))
    forgetTexts(); throw error
  }
  forgetTexts()
  return { undo: { drafts, before, ...at } }
}
const categoryAt = async (roots: readonly string[], at: At, field: string): Promise<Was[]> => {
  const listings = new Map((await prisma.channelListing.findMany({ where: { productId: { in: [...roots] }, channel: at.channel, marketplace: at.market, aliasKey: '' }, select: { productId: true, platformAttributes: true } })).map((l) => [l.productId, (l.platformAttributes ?? {}) as Record<string, unknown>]))
  return roots.map((id) => ({ id, field: `attr_${field}`, value: listings.get(id)?.[field] ?? null }))
}
/** What of a saving still stands: a value that somebody wrote after it is theirs, and a draft that is gone holds nothing. */
async function stillThere(undo: ReadyUndo): Promise<Was[]> {
  const ids = [...new Set(undo.before.map((b) => b.id))], spot = (await readSpots()).find((s) => s.channel === undo.channel && s.market === undo.market), field = channelCategoryField(undo.channel)
  const [types, listed] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, productType: true } }),
    prisma.channelListing.findMany({ where: { productId: { in: ids }, channel: undo.channel, marketplace: undo.market, aliasKey: '' }, select: { productId: true } }),
  ])
  const here = new Set(listed.map((l) => l.productId)), categories = field ? await categoryAt([...here], undo, field) : []
  const sheets = spot && undo.before.some((b) => b.fact && here.has(b.id)) ? await factsAt([...new Set(undo.before.flatMap((b) => (b.fact && here.has(b.id) ? [b.id] : [])))], spot) : new Map()
  return undo.before.filter((b) => {
    if (b.field === 'productType') { const p = types.find((t) => t.id === b.id); return !!p && (b.wrote === undefined || p.productType === b.wrote) }
    if (!here.has(b.id)) return false
    if (b.wrote === undefined) return true
    return b.fact ? shown(sheets.get(b.id)?.values[b.fact]?.value) === b.wrote : shown(categories.find((c) => c.id === b.id)?.value) === b.wrote
  })
}
export async function undoReady(undo: ReadyUndo, actor: Who): Promise<void> {
  if (!undo?.channel || !undo.market || !Array.isArray(undo.before) || undo.before.length > 500) throw new ReadyError('This cannot be taken back.', 400)
  // Drafts that were made for it go away whole; a draft that stood there before gets its old values.
  const work = async () => {
    const own = await stillThere(undo), whole = own.length === undo.before.length
    if (whole && undo.drafts?.length) await deleteTouchedDrafts(undo.drafts)
    const rest = whole && undo.drafts?.length ? await stillThere(undo) : own
    if (rest.length) await write(rest, undo, actor)
  }
  if (undo.before[0]) await rebuildOnce(undo.before[0].id, undo, work); else if (undo.drafts?.length) await deleteTouchedDrafts(undo.drafts)
  forgetTexts()
}
/** "Look for another category": in the downloaded tree of this channel, no call to it. */
export async function findCategories(spotKey: string, query: string): Promise<{ items: Array<{ id: string; name: string; path: string }>; known: boolean }> {
  const [channel, market] = spotKey.split(':')
  const found = await searchTaxonomy(channel, market, { query, assignableOnly: true, page: 1 }), items = (found.items as Array<{ externalId: string; name: string; path: string }>).slice(0, 12)
  return { items: items.map((i) => ({ id: i.externalId, name: i.name, path: i.path })), known: found.state !== 'missing' }
}
