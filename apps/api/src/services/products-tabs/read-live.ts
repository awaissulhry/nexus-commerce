/**
 * "Read from the shop", for many: ticked products, one listing after the other. Nexus reads what stands at Amazon or eBay now, a
 * person sees each difference (Nexus → there) and ticks the good ones; they come into Nexus, for that listing only, with an Undo.
 *
 * NOTHING GOES TO A CHANNEL: texts and facts are saved with `queueOutbound: false`, a price is only written down
 * (`read-live-price.ts`). Stock is never read in, and an empty field there never empties one here (`read-live-compare.ts`).
 *
 * The read is the one of the product sheet and of Publish (`services/live-read`): it signs in with the account of the listing and
 * says when a read failed. The older `pull-preview` jobs of the file pages do neither: they take every failure for "not listed".
 *
 * What was typed since the look stays. The check and the save are ONE serializable transaction: of two people who press at once,
 * or of one who types in the sheet at that moment, one is saved and the other reads why not.
 */
import prisma from '../../db.js'
import { inDatabaseTransaction, transactionMustRestart } from '../../lib/database-context.js'
import { logger } from '../../utils/logger.js'
import { configuredAmazonMarketplaceId } from '../categories/marketplace-ids.js'
import { languageName } from '../content/content-ai.js'
import { reportedSkuOf } from '../listings/reported-sku.js'
import type { AmazonRaw } from '../live-read/amazon.js'
import { readLiveListing } from '../live-read/index.js'
import type { Actor } from '../pim/family-moves.service.js'
import { languageTag } from '../pim/market-languages.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { readSpots, type Spot } from './places.js'
import { rebuildOnce } from './readiness-once.js'
import { amazonDoc, ebayDoc, fieldsOf, groupLines, heldCell, nexusLines, strangeWord, verdictOf, wordsOf, type LiveCell, type LiveColumn, type LiveField, type LiveLine, type LiveValue } from './read-live-compare.js'
import { amazonPrice, ebayItemOf, ebayPrices, priceLine, pricesHere, PRICE, putPricesBack, takePrices, type PriceAt, type PriceBefore, type PriceThere } from './read-live-price.js'
import { saveEdits } from './save-edits.js'
import { forgetTexts } from './texts-read.js'

export class ReadLiveError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
/** Products in one look. Each is one to thirty questions to the channel. */
export const MAX_PRODUCTS = 100
/** What was read is good for this long; then the channel is asked again. */
const GOOD_MS = 60 * 60_000
const CHANNELS = ['AMAZON', 'EBAY']
type Who = Actor & { ip?: string | null; can?: (right: string) => boolean }
const mayPrice = (who: Pick<Who, 'can'>) => !who.can || who.can('products.price.edit')

// ── Where ────────────────────────────────────────────────────────────────────────────────────────
export interface LiveProduct { id: string; sku: string; name: string; sizes: number }
export interface LivePlace { spot: string; channel: string; name: string; account: string; /** The products that are listed there. */ ids: string[] }
export interface LivePlaces { products: LiveProduct[]; places: LivePlace[]; /** Ticked, but not here any more. */ gone: number; max: number }

/** The ticked products as families, and the places where they are listed. Asks no channel. */
export async function livePlaces(ids: readonly string[]): Promise<LivePlaces> {
  const named = await prisma.product.findMany({ where: { id: { in: [...new Set(ids)] }, deletedAt: null }, select: { id: true, parentId: true } }), roots = [...new Set(named.map((p) => p.parentId ?? p.id))]
  if (roots.length > MAX_PRODUCTS) throw new ReadLiveError(`Tick at most ${MAX_PRODUCTS} products at once. You ticked ${roots.length}.`, 400)
  const [family, spots] = await Promise.all([
    prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: { in: roots } }, { parentId: { in: roots } }] }, select: { id: true, parentId: true, sku: true, name: true }, orderBy: { sku: 'asc' } }), readSpots(true)])
  const rootOf = new Map(family.map((p) => [p.id, p.parentId ?? p.id])), listings = await prisma.channelListing.findMany({ where: { productId: { in: family.map((p) => p.id) }, channel: { in: CHANNELS }, aliasKey: '', listingStatus: { notIn: ['DRAFT', 'ENDED', 'DELETED', 'REMOVED'] } }, select: { productId: true, channel: true, marketplace: true, channelConnectionId: true, externalListingId: true } })
  const products = family.filter((p) => roots.includes(p.id)).map((p) => ({ id: p.id, sku: p.sku, name: p.name.trim() || p.sku, sizes: family.filter((c) => c.parentId === p.id).length }))
  const places = spots.filter((s) => CHANNELS.includes(s.channel)).flatMap((s): LivePlace[] => {
    // An eBay item is read by its number: without one there is nothing to read.
    const there = new Set(listings.filter((l) => l.channel === s.channel && l.marketplace === s.market && l.channelConnectionId === s.accountId && (s.channel !== 'EBAY' || !!l.externalListingId?.trim())).map((l) => rootOf.get(l.productId))), mine = products.filter((p) => there.has(p.id)).map((p) => p.id)
    return mine.length ? [{ spot: s.key, channel: s.channel, name: s.name, account: s.account, ids: mine }] : []
  })
  // Ticked, but in the bin meanwhile; also a size whose family is in the bin.
  const here = new Set(products.map((p) => p.id)), found = named.filter((p) => here.has(p.parentId ?? p.id)).length
  return { products, places, gone: new Set(ids).size - found, max: MAX_PRODUCTS }
}

// ── One listing ──────────────────────────────────────────────────────────────────────────────────
type Sheet = Awaited<ReturnType<typeof getStudioSheet>>
type Row = { id: string; sku: string; parentId: string | null; aliasId?: string | null; listing?: unknown; values: Record<string, LiveCell | undefined> }
const sheetAt = (root: string, spot: Spot) => getStudioSheet({ productId: root, scope: 'channel' as never, market: spot.market, channel: spot.channel, accountId: spot.accountId, locale: spot.languages[0] })
/** The main listing, and only sizes that have a listing there: nothing here starts a new one. */
const rowsOf = (sheet: Sheet) => (sheet.rows as unknown as Row[]).filter((r) => !r.aliasId && !!r.listing)
const at = (spot: Spot): PriceAt => ({ channel: spot.channel, market: spot.market, accountId: spot.accountId, currency: spot.currency })

async function spotOf(key: string): Promise<Spot> {
  const spot = (await readSpots(true)).find((s) => s.key === key && CHANNELS.includes(s.channel))
  if (!spot) throw new ReadLiveError('This place is not connected any more.')
  return spot
}
async function rootOf(id: string): Promise<{ id: string; sku: string; name: string }> {
  const product = await prisma.product.findFirst({ where: { id, deletedAt: null }, select: { id: true, parentId: true } })
  const root = product && await prisma.product.findFirst({ where: { id: product.parentId ?? product.id, deletedAt: null }, select: { id: true, sku: true, name: true } })
  if (!root) throw new ReadLiveError('This product is not here any more.', 404)
  return root
}
/** The SKU the channel knows each product by: the same answer the read itself used. */
async function skusThere(productIds: readonly string[], spot: Spot): Promise<Map<string, string>> {
  const rows = await prisma.channelListing.findMany({ where: { productId: { in: [...productIds] }, channel: spot.channel, marketplace: spot.market, channelConnectionId: spot.accountId, aliasKey: '' }, include: { offers: true, alias: { select: { sku: true, productId: true } }, product: { select: { sku: true } } } })
  return new Map(rows.map((l) => [l.productId, reportedSkuOf(l as never, l.product?.sku).sku ?? l.product?.sku ?? '']))
}

export interface LiveLook {
  id: string; spot: string; readAt: string; currency: string
  lines: LiveLine[]; /** Fields that say the same on both sides. */ same: number; /** Fields that are empty there and stay here. */ empty: string[]
  /** Sizes that could not be read or are not there. */ notes: string[]
  /** Nothing of this listing could be read, and why. */ stop: string | null
  /** The channel or the account did not answer: the next listing there will most likely say the same. */ down: boolean
}
/** Asks the channel for one listing and compares it. Saves nothing. */
export async function readLive(id: string, key: string, who: Pick<Who, 'can'> = {}): Promise<LiveLook> {
  const [root, spot] = await Promise.all([rootOf(id), spotOf(key)]), look: LiveLook = { id: root.id, spot: key, readAt: new Date().toISOString(), currency: spot.currency, lines: [], same: 0, empty: [], notes: [], stop: null, down: false }
  let read: Awaited<ReturnType<typeof readLiveListing>>
  try { read = await readLiveListing(root.id, { channel: spot.channel, marketplace: spot.market, accountId: spot.accountId }) } catch (error) {
    if (error instanceof WorkspaceScopeError) return { ...look, stop: error.message }
    logger.warn('products-tabs: a live read failed', { product: root.id, spot: key, error: error instanceof Error ? error.message : String(error) })
    return { ...look, down: true, stop: `${spot.name} did not answer. Nothing was changed.` }
  }
  look.readAt = read.readAt
  const whole = read.errors.find((e) => e.scope === 'item')?.reason ?? null
  // The sheet is read after the channel: "Nexus now" is what stands here at the moment a person sees it.
  const sheet = await sheetAt(root.id, spot), rows = rowsOf(sheet), fields = fieldsOf(sheet.columns as unknown as LiveColumn[]), skus = await skusThere(rows.map((r) => r.id), spot), here = await pricesHere(rows.map((r) => r.id), at(spot))
  const raw: Array<Parameters<typeof groupLines>[0][number]> = [], empty = new Set<string>()
  const compare = (r: Row, doc: ReturnType<typeof ebayDoc> | null, there: PriceThere | null | undefined) => {
    const whom = { productId: r.id, sku: r.sku, whole: !r.parentId }
    if (doc) for (const f of fields) {
      const v = verdictOf(f, r.values, doc(f))
      if (v.state === 'same') look.same++
      else if (v.state === 'empty') empty.add(f.label)
      else if (v.state === 'differs') { const { state: _state, ...line } = v; raw.push({ ...line, ...whom, fact: f.fact, kind: f.kind, label: f.label }) }
    }
    // The row of a family with sizes sells nothing itself: it has no price.
    const price = r.parentId || rows.length === 1 ? priceLine(here.get(r.id), there, at(spot), mayPrice(who)) : null
    if (price === 'same') look.same++
    else if (price) raw.push({ ...price, ...whom })
  }
  if (!rows.length) return { ...look, stop: `Nexus has no listing of this product on ${spot.name}.` }
  if (spot.channel === 'AMAZON') {
    // One answer for each SKU: a family without a listing of its own is read by its sizes.
    const answers = (read.raw as AmazonRaw | null)?.listings ?? {}, marketplaceId = await configuredAmazonMarketplaceId(spot.market) ?? '', tag = languageTag(spot.languages[0], spot.market), missing: string[] = [], failed = new Map<string, string[]>()
    let n = 0
    for (const r of rows) {
      const a = answers[skus.get(r.id) ?? r.sku]
      if (a?.status === 'found') { n++; const attributes = (a.raw.attributes ?? {}) as Record<string, unknown>; compare(r, amazonDoc(attributes, { marketplaceId, tag }), amazonPrice(attributes, marketplaceId)) }
      else if (a?.status === 'error') failed.set(a.reason, [...(failed.get(a.reason) ?? []), r.sku])
      else if (a) missing.push(r.sku)
    }
    if (!n) return { ...look, down: failed.size > 0, stop: failed.size ? [...failed.keys()][0] : whole ?? `${spot.name} does not know these SKUs.` }
    for (const [reason, list] of failed) look.notes.push(`Could not read ${some(list)}: ${reason}`)
    if (missing.length) look.notes.push(`Not on ${spot.name}: ${some(missing)}`)
  } else {
    // Without an answer the raw item is empty; a listing that is not there yet has no raw answer at all.
    if (whole) return { ...look, stop: whole, down: !!read.raw && !ebayItemOf(read.raw) }
    // An item has one text and one set of facts: they belong to the family. Each size has its price.
    const family = rows.find((r) => r.id === root.id), prices = ebayPrices(ebayItemOf(read.raw)), doc = ebayDoc(read.content)
    for (const r of rows) compare(r, r === family ? doc : null, r === family && rows.length === 1 ? prices.get('') : prices.get(skus.get(r.id) ?? r.sku))
    if (!family) look.notes.push('The family itself has no listing in Nexus there: only its prices were compared')
  }
  if (spot.languages.length > 1) look.notes.push(`Only the texts in ${languageName(spot.languages[0])} were compared`)
  return { ...look, lines: groupLines(raw), empty: [...empty] }
}
const some = (list: readonly string[]) => (list.length > 4 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', '))

// ── Taking over ──────────────────────────────────────────────────────────────────────────────────
export interface LiveTake { fact: string; productIds: string[]; was: string; value: LiveValue }
export interface LiveProblem { label: string; words: string }
type Change = { id: string; field: string; value: unknown; address: unknown; reset?: true }
/** The one door of product facts refused these: nothing of this try is saved, and the rest is tried without them. */
class Refused extends Error { constructor(readonly list: Array<{ key: string; label: string; words: string }>) { super(list[0]?.words ?? '') } }
/** What Undo needs of one field of one row: its own value before (null = it showed the shared one), and the words written. */
interface Before { id: string; fact: string; own: string[] | null; wrote: string; address: unknown }
interface Kept { root: string; spot: string; fields: Before[]; prices: PriceBefore[] }

/** Where the words of ONE listing are saved, in the language of the place; null = the field has no language. Never the shared text. */
const pinOf = (cell: LiveCell): unknown => { const now = cell.contentAddress as { tier?: string } | null | undefined; return (cell.contentAcknowledgement as { pin?: { address?: unknown } } | null | undefined)?.pin?.address ?? (now?.tier === 'pin' ? now : null) }
const said = (cell: LiveCell | undefined) => String(cell?.value ?? '').trim()
/** The words this listing holds itself (a numbered list with its empty places); null = it shows the shared ones, or what a rule gives. */
const ownLines = (field: LiveField, cells: Row['values']): string[] | null => (!field.columns.some((c) => { const cell = cells[c.key]; return cell?.pinned || (cell?.mapped as { provenance?: string } | null | undefined)?.provenance === 'override' }) ? null
  : field.columns[0].slot ? field.columns.map((c) => said(cells[c.key])) : nexusLines(field, cells))
const typedAs = (c: LiveColumn, v: string) => (c.shape === 'measure' ? { value: Number(v.split(' ')[0]), unit: v.slice(v.indexOf(' ') + 1) } : c.kind === 'number' ? Number(v) : c.kind === 'boolean' ? v.toLowerCase() === 'true' : v)
/** The changes that put these words into one row; null gives the field back to the shared value. */
function changesOf(field: LiveField, row: Row, lines: readonly string[] | null, address: unknown): Change[] {
  const cell = (c: LiveColumn) => row.values[c.key]!, first = field.columns[0]
  if (lines === null) return [{ id: row.id, field: String(cell(first).writeField).replace(/\[\d+\]$/, ''), value: null, address, reset: true }]
  if (!first.slot) return [{ id: row.id, field: String(cell(first).writeField), value: field.list ? [...lines] : lines.length ? typedAs(first, lines[0]) : null, address }]
  // A list in numbered fields: only the ones that change, and what is left over at the end becomes empty.
  return field.columns.flatMap((c, i) => { const next = lines[i] ?? ''; return said(cell(c)) === next ? [] : [{ id: row.id, field: String(cell(c).writeField), value: next || null, address }] })
}
async function save(changes: readonly Change[], spot: Spot, actor: Who): Promise<Array<{ id?: string; field?: string; error: string }>> {
  if (!changes.length) return []
  const answer = await saveEdits({
    changes: changes.map((c) => ({ id: c.id, field: c.field, value: c.value as never, target: 'channel' as const, intent: c.reset ? 'reset' as const : 'set' as const, ...(c.address ? { contentAddress: c.address, contentState: 'reviewed', contentAcknowledged: true } : {}) })) as never,
    marketplaceContexts: [{ channel: spot.channel, marketplace: spot.market, accountId: spot.accountId } as never],
  }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, queueOutbound: false, startDrafts: false, logger })
  return answer.errors
}
/**
 * One listing, one look, one save: the sheet is read again inside the transaction that writes. Who loses a race runs again by itself.
 * What fails AFTER the save (the readiness of the family, which its job finishes) never makes a saved press look like a failed one.
 */
async function together<T>(root: string, spot: Spot, work: () => Promise<T>): Promise<T> {
  const done: T[] = []
  for (let attempt = 0; !done.length; attempt++) try {
    await rebuildOnce(root, { channel: spot.channel, market: spot.market, accountId: spot.accountId }, async () => { done.push(await inDatabaseTransaction(prisma, work, { timeoutMs: 60_000, restarts: 4 })) })
  } catch (error) {
    if (done.length) { logger.warn('products-tabs: saved from the shop, the readiness follows later', { root, error: error instanceof Error ? error.message : String(error) }); break }
    if (!transactionMustRestart(error)) throw error
    if (attempt === 4) throw new ReadLiveError('Somebody else saves this product at the moment. Nothing was changed. Press again.')
    // The mark of the readiness lost a race before anything was saved: wait a moment, with jitter, and begin again.
    await new Promise((resolve) => setTimeout(resolve, (30 + Math.random() * 90) * (attempt + 1)))
  }
  return done[0]
}
const REASON = 'read-live'

/** Saves what a person ticked of one listing. A field somebody changed since the look stays as it is, and it is said; the others are saved. */
export async function takeLive(id: string, key: string, take: readonly LiveTake[], readAt: string, actor: Who): Promise<{ saved: number; already: number; undo: string | null; problems: LiveProblem[] }> {
  if (!take.length || take.length > 1_000 || take.some((t) => !t.fact || !t.productIds.length)) throw new ReadLiveError('Tick at least one value.', 400)
  const age = Date.now() - Date.parse(readAt)
  if (!(age < GOOD_MS && age > -GOOD_MS)) throw new ReadLiveError('You looked at this more than an hour ago. Read it again, then take it over.')
  const prices = take.filter((t) => t.fact === PRICE)
  if (prices.length && !mayPrice(actor)) throw new ReadLiveError('You may not change prices.', 403)
  const [root, spot] = await Promise.all([rootOf(id), spotOf(key)]), refused = new Map<string, LiveProblem>()
  const attempt = () => together(root.id, spot, async () => {
    const sheet = await sheetAt(root.id, spot), rows = new Map(rowsOf(sheet).map((r) => [r.id, r])), fields = new Map(fieldsOf(sheet.columns as unknown as LiveColumn[]).map((f) => [f.fact, f]))
    const problems: LiveProblem[] = [...refused.values()], kept: Kept = { root: root.id, spot: key, fields: [], prices: [] }, saved = new Set<LiveTake>(), there = new Set<LiveTake>(), changes: Change[] = [], source = new Map<string, { key: string; label: string }>()
    for (const t of take.filter((x) => x.fact !== PRICE)) {
      const field = fields.get(t.fact), lines = (Array.isArray(t.value) ? t.value : [t.value]).map((v) => String(v).trim()).filter(Boolean)
      if (!field || !lines.length || lines.some((l) => l.length > 20_000) || (!field.list && lines.length > 1) || (field.columns[0].slot && lines.length > field.columns.length)) throw new ReadLiveError('This cannot be taken over.', 400)
      const strange = strangeWord(field, lines)
      if (strange) { problems.push({ label: field.label, words: `${strange}.` }); continue }
      for (const p of new Set(t.productIds)) {
        if (refused.has(`${t.fact}|${p}`)) continue
        const row = rows.get(p), cells = row ? field.columns.map((c) => row.values[c.key]) : []
        if (!row) { problems.push({ label: field.label, words: 'This size has no listing there any more.' }); continue }
        const held = heldCell(cells), now = wordsOf(nexusLines(field, row.values), field), next = wordsOf(lines, field)
        if (held) { problems.push({ label: `${field.label}, ${row.sku}`, words: `${held}.` }); continue }
        // Pressed twice, or by two people: it stands here already.
        if (now === next) { there.add(t); continue }
        if (now !== t.was) { problems.push({ label: `${field.label}, ${row.sku}`, words: 'It changed in Nexus while you looked. It stays.' }); continue }
        const address = pinOf(cells[0]!)
        const mine = changesOf(field, row, lines, address)
        for (const c of mine) source.set(`${c.id}|${c.field}`, { key: `${t.fact}|${p}`, label: `${field.label}, ${row.sku}` })
        changes.push(...mine); kept.fields.push({ id: p, fact: field.fact, own: ownLines(field, row.values), wrote: next, address }); saved.add(t)
      }
    }
    const wrong = await save(changes, spot, actor)
    if (wrong.length) {
      const named = wrong.flatMap((w) => { const from = source.get(`${w.id}|${w.field}`); return from ? [{ ...from, words: w.error }] : [] })
      if (!named.length) throw new ReadLiveError(wrong[0].error)
      throw new Refused(named)
    }
    if (prices.length) {
      const own = prices.flatMap((t) => [...new Set(t.productIds)].filter((p) => rows.has(p)).map((productId) => ({ productId, was: t.was, value: Number(t.value) }))), answer = await takePrices(own, at(spot), actor.id, spot.name)
      kept.prices = answer.before
      for (const t of prices) { if (answer.before.some((b) => t.productIds.includes(b.productId))) saved.add(t); if (answer.already.some((p) => t.productIds.includes(p))) there.add(t) }
      problems.push(...answer.problems.map((p) => ({ label: `Price, ${rows.get(p.productId)?.sku ?? ''}`, words: p.words })))
    }
    // Counted as the person ticked them: one line is one value, for one size or for twelve.
    const already = [...there].filter((t) => !saved.has(t)).length
    if (!saved.size) return { saved: 0, already, undo: null, problems }
    const log = await prisma.auditLog.create({ data: { entityType: 'Product', entityId: root.id, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: kept as never, after: { place: key, values: saved.size, prices: kept.prices.length } as never, metadata: { reason: REASON, channel: spot.channel, marketplace: spot.market, accountId: spot.accountId } }, select: { id: true } })
    return { saved: saved.size, already, undo: log.id, problems }
  })
  let done: Awaited<ReturnType<typeof attempt>> | null = null
  // Each try names at least one more field, so it ends.
  while (!done) try { done = await attempt() } catch (error) { if (!(error instanceof Refused) || error.list.every((r) => refused.has(r.key))) throw error; for (const r of error.list) refused.set(r.key, { label: r.label, words: r.words }) }
  if (done.saved) forgetTexts()
  return done
}

/** Takes one press back, once: what stands as it was written goes back; what somebody changed since stays, and it is said. */
export async function undoLive(logId: string, actor: Who): Promise<{ back: number; kept: number }> {
  const log = await prisma.auditLog.findFirst({ where: { id: logId } }), kept = log?.before as unknown as Kept | null
  if (!log || (log.metadata as { reason?: string } | null)?.reason !== REASON || !kept) throw new ReadLiveError('This cannot be taken back.', 404)
  if (kept.prices.length && !mayPrice(actor)) throw new ReadLiveError('You may not change prices.', 403)
  const spot = await spotOf(kept.spot)
  const done = await together(kept.root, spot, async () => {
    const twice = { entityType: 'Product', entityId: kept.root, metadata: { path: ['of'], equals: logId } }
    if (await prisma.auditLog.findFirst({ where: twice, select: { id: true } })) throw new ReadLiveError('This was taken back already.', 410)
    const sheet = await sheetAt(kept.root, spot), rows = new Map(rowsOf(sheet).map((r) => [r.id, r])), fields = new Map(fieldsOf(sheet.columns as unknown as LiveColumn[]).map((f) => [f.fact, f])), changes: Change[] = []
    let back = 0, stays = 0
    for (const b of kept.fields) {
      const row = rows.get(b.id), field = fields.get(b.fact)
      if (!row || !field || heldCell(field.columns.map((c) => row.values[c.key])) || wordsOf(nexusLines(field, row.values), field) !== b.wrote) { stays++; continue }
      changes.push(...changesOf(field, row, b.own, b.address)); back++
    }
    const wrong = await save(changes, spot, actor)
    if (wrong.length) throw new ReadLiveError(wrong[0].error)
    const priced = await putPricesBack(kept.prices, at(spot), actor.id)
    back += kept.prices.length - priced.length; stays += priced.length
    await prisma.auditLog.create({ data: { entityType: 'Product', entityId: kept.root, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: { back, stays } as never, metadata: { reason: `${REASON}-undo`, of: logId } } })
    return { back, kept: stays }
  })
  forgetTexts()
  return done
}
