/**
 * "Copy to other markets": facts and texts of one place (Amazon IT) for other places (Amazon DE, eBay IT) of the same product. A
 * person sees every value before it is saved: what stands there, what would come, and what cannot come. Nothing is sent.
 *
 *   never copied   prices, stock, offers, SKUs, bar codes, categories, the variation theme, photos: each place has its own
 *   a text         only between places of the same language; in another language it is a proposal a person reads (AI, or typed)
 *   allowed words  a list of the other place takes only its own words: the same word, or the one that means it (AI, or picked)
 * The write is the studio's own (`applyProductBulkEdits` on the listing), with a draft listing where the product is not listed yet.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { ask, block, contentAiProblem, DATA, languageName } from '../content/content-ai.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import type { Actor } from '../pim/family-moves.service.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { saveEdits } from './save-edits.js'
import { deleteTouchedDrafts } from './draft-rows.js'
import { readSpots, type Spot } from './places.js'
import { rebuildOnce } from './readiness-once.js'
import { forgetTexts } from './texts-read.js'
import { readUnits } from './units.js'

export class CopyError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
type Sheet = Awaited<ReturnType<typeof getStudioSheet>>
type Row = Sheet['rows'][number]; type Column = Sheet['columns'][number]; type Cell = Row['values'][string]

/** Each place has its own: copying one would sell at a wrong price, send a wrong number, or break the listing. */
const NEVER = /^(?:__|sku$|name__|listing_|variation_?theme|child_parent|purchasable_offer|fulfillment_|fulfilment|list_price|price|sale|stock|business_|quantity|externally_|gtin|ean|upc|image|picture|photo|main_product|swatch|other_product|productType|product_type|category|recommended_browse|merchant|condition|supplier_declared_has|item_package_quantity|status|policy|payment|return|shipping|action$|language|vat|handling|best_?offer|format|listing|item_?location|item_?postal|package|dimension|video|subtitle|descriptionTheme|theme|colou?r|size|unita_|quantita)/i
// Colour and size belong to the family: the variation theme brings them to each place.
const NEVER_GROUP = /variation|offer|price|stock|image|photo|media|identif|polic|publish/i
const COPYABLE = ['AMAZON', 'EBAY']
export const canCopy = (c: Pick<Column, 'key'> & { group?: string; storage?: string }) => !NEVER.test(c.key) && (!NEVER_GROUP.test(c.group ?? '') || c.key === 'name')
const fold = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '')
/** "Material 1" of Amazon is "Material" of eBay; "Department" is "Reparto". Only names that mean one thing. */
const SAME: string[][] = [['material', 'material1', 'fabrictype', 'materiale', 'obermaterial', 'outershellmaterial'], ['department', 'reparto', 'abteilung', 'departement', 'departamento'], ['style', 'stile', 'stil'], ['color', 'colour', 'colore', 'farbe', 'couleur', 'colormap'], ['countryoforigin', 'paesediorigine', 'herstellungslandundregion', 'herstellungsland', 'paysdorigine'], ['closure', 'closure1', 'chiusura', 'verschluss', 'fermeture'], ['brand', 'marca', 'marke', 'marque'], ['pattern', 'fantasia', 'muster', 'motif'], ['season', 'stagione', 'jahreszeit', 'saison']]
const meaning = (names: Array<string | null | undefined>) => { const f = names.filter((n): n is string => !!n).map(fold); return SAME.findIndex((g) => f.some((x) => g.includes(x))) }
/** The column of the other place that holds the same fact; null = it has none. */
export function sameColumn(from: Pick<Column, 'key' | 'label'> & { channelLabel?: string | null }, there: ReadonlyArray<Pick<Column, 'key' | 'label'> & { channelLabel?: string | null }>): number {
  const byKey = there.findIndex((c) => c.key === from.key); if (byKey >= 0) return byKey
  const byName = there.findIndex((c) => fold(c.label) === fold(from.label)); if (byName >= 0) return byName
  const m = meaning([from.key, from.label, from.channelLabel])
  return m < 0 ? -1 : there.findIndex((c) => meaning([c.key, c.label, c.channelLabel]) === m)
}
export const shown = (value: unknown): string => (value === null || value === undefined ? '' : Array.isArray(value) ? value.map(shown).filter(Boolean).join(', ') : typeof value === 'object' ? '' : String(value).trim())
/** Numbers, codes and sizes read the same in every language. */
export const wordless = (t: string) => !/\p{L}{3,}/u.test(t)
export const NAME = /^(?:brand|marca|marke|marque|manufacturer|model)/i
/** What the listing of this place holds itself; null = it shows the shared value or a rule's. */
export const ownValue = (cell: { value?: unknown; pinned?: boolean; mapped?: unknown }): unknown => (cell.pinned || (cell.mapped as { provenance?: string } | null | undefined)?.provenance === 'override' ? cell.value ?? null : null)
/** Where a text of ONE place is saved, in the language of the place: the listing's own words. Null = this fact has no language. The shared text is never the answer. */
export function pinOf(cell: { contentAddress?: unknown; contentAcknowledgement?: unknown }): unknown {
  const chosen = (cell.contentAcknowledgement as { pin?: { address?: unknown } } | null | undefined)?.pin?.address, now = cell.contentAddress as { tier?: string } | null | undefined
  return chosen ?? (now?.tier === 'pin' ? now : null)
}
/** The person looked at the words and chose this place alone: the sheet's question "shared, or only here" is answered. */
export const ofThisPlace = (address: unknown) => ({ contentAddress: address, contentState: 'reviewed', contentAcknowledged: true })
/** The word of the other list that is the same; null = a person or the AI must say. */
export function allowedWord(value: string, options: readonly string[], labels: Readonly<Record<string, string>> | undefined): string | null {
  const f = fold(value)
  return options.find((o) => o === value) ?? options.find((o) => fold(o) === f || fold(labels?.[o] ?? '') === f) ?? null
}

export type CopyState = 'NEW' | 'REPLACES' | 'SAME' | 'KEEPS' | 'WORD' | 'LANGUAGE' | 'LOCKED' | 'NONE'
export interface CopyItem { key: string; /** Another word than the ones of the list is fine. */ open: boolean; spot: string; fact: string; label: string; productIds: string[]; sizes: number; whole: boolean; was: string; value: string; from: string; state: CopyState; note: string | null; options: Array<{ value: string; label: string }> | null; long: boolean; max: number | null }
export interface CopyPlace { spot: string; name: string; /** The shop's own name there. */ account: string; language: string; languageName: string; first: boolean; listed: boolean }
export interface CopyPlan { product: { id: string; name: string }; from: { spot: string; name: string; account: string; language: string }; places: CopyPlace[]; facts: Array<{ key: string; label: string; text: boolean; value: string }>; items: CopyItem[]; aiProblem: string | null }
export interface CopyAsk { from: string; /** The account of the sheet the person stands on; without it the first account. */ account?: string; to: string[]; facts?: string[]; onlyEmpty: boolean; productIds?: string[] }

const sheetAt = (root: string, spot: Spot) => getStudioSheet({ productId: root, scope: 'channel' as never, market: spot.market, channel: spot.channel, accountId: spot.accountId, locale: spot.languages[0] })
/** The main listing only: a second listing of the same place has its own window. */
const mainRows = (sheet: Sheet, only: ReadonlySet<string> | null) => sheet.rows.filter((r) => !(r as { aliasId?: string | null }).aliasId && (!only || only.has(r.id)))
const ownText = (c: Column) => !!(c as { localizable?: boolean }).localizable || (c as { storage?: string }).storage === 'localizedContent'

export async function copyPlan(id: string, want: CopyAsk): Promise<CopyPlan> {
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [id] })]), every = spots.filter((s) => COPYABLE.includes(s.channel)), here = every.filter((s) => `${s.channel}:${s.market}` === want.from), from = want.account ? here.find((s) => s.accountId === want.account) : here.find((s) => s.main), unit = units[0]
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  if (!from && here.length) throw new CopyError('This account is not connected any more.')
  if (!from) throw new CopyError('Copying works between Amazon and eBay.', 400)
  const root = unit.kind === 'family' ? unit.id : id, listings = [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.status !== 'DRAFT')
  const listedAt = (s: Spot) => listings.some((l) => l.channel === s.channel && l.market === s.market && (l.accountId ? l.accountId === s.accountId : s.main))
  // Another account of a channel is a place to copy to when the person stands on it, or when the product is on sale there.
  const all = every.filter((s) => s.main || s.accountId === from.accountId || listedAt(s))
  // For eBay the first choice is "from Amazon" of the same country, and the same language comes before another one.
  const places = all.filter((s) => s.key !== from.key).map((s): CopyPlace => ({ spot: s.key, name: s.name, account: s.account, language: s.languages[0], languageName: languageName(s.languages[0]), first: s.languages[0] === from.languages[0], listed: listedAt(s) })).sort((a, b) => Number(b.first) - Number(a.first) || a.name.localeCompare(b.name) || a.account.localeCompare(b.account))
  const only = want.productIds?.length ? new Set(want.productIds) : null, source = await sheetAt(root, from), columns = source.columns.filter((c) => canCopy(c as never)), rows = mainRows(source, only)
  const filled = columns.flatMap((c) => { const cell = rows.map((r) => r.values[c.key]).find((v) => shown(v?.value)); return cell ? [{ c, value: shown(cell.value) }] : [] })
  const facts = filled.map(({ c, value }) => ({ key: c.key, label: c.label, text: ownText(c), value: value.length > 90 ? `${value.slice(0, 89)}…` : value }))
  const chosen = new Set(want.facts ?? facts.filter((f) => !f.text).map((f) => f.key)), items: CopyItem[] = []
  for (const key of want.to) {
    const to = all.find((s) => s.key === key && s.key !== from.key)
    if (!to) throw new CopyError('A place you ticked is not connected any more.')
    const target = await sheetAt(root, to), noCategory = to.channel === 'EBAY' && !mainRows(target, null).some((r) => shown((r.values as Record<string, Cell | undefined>).categoryId?.value)), there = new Map(mainRows(target, only).map((r) => [r.id, r]))
    const open = target.columns.filter((x) => canCopy(x as never)), taken = new Set<string>()
    // The same field first, then a field that means the same; one field takes one fact.
    const wanted = filled.filter(({ c }) => chosen.has(c.key)).map(({ c }) => ({ c, at: sameColumn(c as never, open as never) })), exact = (x: (typeof wanted)[number]) => x.at >= 0 && (open[x.at].key === x.c.key || fold(open[x.at].label) === fold(x.c.label))
    for (const { c, at } of [...wanted.filter(exact), ...wanted.filter((x) => !exact(x))]) {
      const column = at < 0 || taken.has(open[at].key) ? null : open[at], groups = new Map<string, CopyItem>()
      if (column) taken.add(column.key)
      for (const r of rows) {
        const value = shown(r.values[c.key]?.value), cell = column ? there.get(r.id)?.values[column.key] : undefined
        // A size that only repeats the family's value is served by the family's row.
        if (!value || (r.parentId && r.values[c.key]?.inherited && rows.some((p) => p.id === r.parentId))) continue
        const item = itemOf(c, column, cell, value, from, to, want.onlyEmpty, noCategory), group = [item.was, item.value, item.from, item.state].join('\u0000'), same = groups.get(group)
        if (same) { same.productIds.push(r.id); same.sizes++ } else groups.set(group, { ...item, key: `${to.key}|${column?.key ?? c.key}|${r.id}`, productIds: [r.id], sizes: 1, whole: !r.parentId })
      }
      items.push(...groups.values())
    }
  }
  return { product: { id: unit.id, name: unit.name.trim() }, from: { spot: from.key, name: from.name, account: from.account, language: languageName(from.languages[0]) }, places, facts, items, aiProblem: await contentAiProblem('listing-content') }
}
function itemOf(c: Column, column: Column | null, cell: Cell | undefined, value: string, from: Spot, to: Spot, onlyEmpty: boolean, noCategory: boolean): Omit<CopyItem, 'key' | 'productIds' | 'sizes' | 'whole'> {
  const was = shown(cell?.value), options = column && (column as { options?: string[] }).options?.length ? (column as { options: string[] }).options : null, labels = (column as { optionLabels?: Record<string, string> } | null)?.optionLabels, max = (column as { maxLength?: number } | null)?.maxLength ?? null
  const base = { spot: to.key, fact: column?.key ?? c.key, label: c.label, was: labels?.[was] ?? was, open: !options || (column as { mode?: string } | null)?.mode === 'open', value, from: (c as { optionLabels?: Record<string, string> }).optionLabels?.[value] ?? value, note: null, options: options ? options.slice(0, 400).map((o) => ({ value: o, label: labels?.[o] ?? o })) : null, long: value.length > 90, max }
  if (!column) return { ...base, state: 'NONE', note: noCategory ? `${to.name} has no category yet: its fields are not known` : `${to.name} has no such field` }
  if (!cell || cell.editable === false || cell.writable === false || cell.writeTarget !== 'channelListing') return { ...base, state: 'LOCKED', note: (cell as { writeBlockedReason?: string | null } | undefined)?.writeBlockedReason ?? 'It cannot be changed for this place alone' }
  if (onlyEmpty && was) return { ...base, state: 'KEEPS', note: 'A value stands there. It stays' }
  if (was && fold(value) === fold(was)) return { ...base, state: 'SAME' }
  const said = (c as { optionLabels?: Record<string, string> }).optionLabels?.[value], word = options ? allowedWord(value, options, labels) ?? (said ? allowedWord(said, options, labels) : null) : null, open = (column as { mode?: string }).mode === 'open'
  if (options && (word || !open)) { if (!word) return { ...base, value: '', state: 'WORD', note: `“${said ?? value}” is no word of ${to.name}. Pick one` }; return { ...base, value: word, state: fold(word) === fold(was) ? 'SAME' : was ? 'REPLACES' : 'NEW' } }
  if (from.languages[0] !== to.languages[0] && !wordless(value) && !NAME.test(c.key)) return { ...base, value: '', state: 'LANGUAGE', note: ownText(c) && value.length > 300 ? 'A long text: write it in AI texts' : `It is in ${languageName(from.languages[0])}` }
  if (max && value.length > max) return { ...base, state: 'LANGUAGE', note: `Too long: ${value.length} of ${max} letters` }
  return { ...base, state: value === was ? 'SAME' : was ? 'REPLACES' : 'NEW' }
}

export interface WordAsk { key: string; label: string; value: string; spot: string; options: Array<{ value: string; label: string }> | null; max: number | null }
/** The AI proposes the word of the list that means the same, or the short text in the other language. A person looks at each. */
export async function proposeWords(productId: string, list: readonly WordAsk[]): Promise<Record<string, string>> {
  const spots = await readSpots(true), asks = list.slice(0, 60).filter((x) => x.value && x.value.length <= 300)
  if (!asks.length) return {}
  const lines = asks.map((x, i) => { const to = spots.find((s) => s.key === x.spot); return `${i + 1}. ${x.label}: "${x.value}" → ${x.options ? `one word of this list, exactly as written: ${JSON.stringify(x.options.slice(0, 150).map((o) => o.label))}` : `the same in ${languageName(to?.languages[0] ?? 'en')}${x.max ? `, at most ${x.max} letters` : ''}`}` })
  const prompt = `You carry product facts of a shop from one marketplace to another. For each line give the value for the other marketplace.\nRules: never add a fact. Pick from a list only when a word truly means the same; else answer null. Keep numbers, units and brand names.\n${DATA}\n${block({ lines })}\nAnswer as JSON: {"answers":{"1":"value or null"}}`
  return ask('listing-content', { type: 'Product', id: productId }, prompt, 2_000, (answer) => {
    const got = answer.answers && typeof answer.answers === 'object' ? (answer.answers as Record<string, unknown>) : null
    if (!got) return null
    return Object.fromEntries(asks.flatMap((x, i) => { const v = got[String(i + 1)]; if (typeof v !== 'string' || !v.trim()) return []; const word = x.options ? x.options.find((o) => fold(o.label) === fold(v) || fold(o.value) === fold(v))?.value : v.trim(); return word && (!x.max || word.length <= x.max) ? [[x.key, word]] : [] }))
  })
}

export interface CopyWrite { spot: string; fact: string; productIds: string[]; value: string; was: string }
export interface CopyUndo { places: Array<{ channel: string; market: string; accountId: string; drafts: string[]; before: Array<{ id: string; field: string; value: unknown; address: unknown; /** The column, and what the copy wrote there: Undo touches it only while it still stands. */ fact?: string; wrote?: string }> }>; root: string }
type Who = Actor & { ip?: string | null; can?: (right: string) => boolean }
async function save(place: CopyUndo['places'][number], changes: ReadonlyArray<{ id: string; field: string; value: unknown; address: unknown }>, actor: Who) {
  const answer = await saveEdits({
    changes: changes.map((c) => ({ id: c.id, field: c.field, value: c.value as never, target: 'channel' as const, intent: c.value === null ? 'reset' as const : 'set' as const, ...(c.address ? ofThisPlace(c.address) : {}) })) as never,
    marketplaceContexts: [{ channel: place.channel, marketplace: place.market, accountId: place.accountId } as never],
  }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, logger })
  if (answer.errors?.length) throw new CopyError(answer.errors[0].error)
}
/** Saves what a person looked at. A value that changed there meanwhile stops its place, and nothing of that place is saved. */
export async function copyDo(id: string, writes: readonly CopyWrite[], actor: Who): Promise<{ saved: number; undo: CopyUndo; problems: Array<{ spot: string; words: string }> }> {
  if (!writes.length || writes.length > 2_000 || writes.some((w) => !w.value.trim() || !w.productIds.length)) throw new CopyError('Tick at least one value.', 400)
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [id] })]), unit = units[0]
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  const root = unit.kind === 'family' ? unit.id : id, family = new Set([unit.id, ...unit.sizes.map((s) => s.id)]), undo: CopyUndo = { places: [], root }, problems: Array<{ spot: string; words: string }> = []
  let saved = 0
  for (const key of new Set(writes.map((w) => w.spot))) {
    const spot = spots.find((s) => s.key === key && COPYABLE.includes(s.channel)), mine = writes.filter((w) => w.spot === key)
    if (!spot) { problems.push({ spot: key, words: 'This place is not connected any more.' }); continue }
    const place: CopyUndo['places'][number] = { channel: spot.channel, market: spot.market, accountId: spot.accountId, drafts: [], before: [] }
    try {
      place.drafts = (await ensureDraftListingsInTransaction({ channel: spot.channel, market: spot.market, accountId: spot.accountId, productIds: unit.kind === 'family' ? [unit.id] : [id], family: true })).filter((m) => m.created).map((m) => m.id)
      const sheet = await sheetAt(root, spot), rows = new Map(mainRows(sheet, null).map((r) => [r.id, r])), changes: Array<{ id: string; field: string; value: unknown; address: unknown }> = []
      for (const w of mine) {
        const column = sheet.columns.find((c) => c.key === w.fact)
        if (!column || !canCopy(column as never)) throw new CopyError(`${w.fact} cannot be copied.`, 400)
        const labels = (column as { optionLabels?: Record<string, string> }).optionLabels, options = (column as { options?: string[] }).options
        if (options?.length && (column as { mode?: string }).mode !== 'open' && !options.includes(w.value)) throw new CopyError(`“${w.value}” is no word of ${spot.name} for ${column.label}.`)
        for (const p of w.productIds) {
          const cell = rows.get(p)?.values[column.key]
          if (!family.has(p) || !cell || cell.editable === false || cell.writeTarget !== 'channelListing') throw new CopyError(`${column.label} cannot be changed for ${spot.name}.`)
          const now = shown(cell.value)
          if ((labels?.[now] ?? now) !== w.was && now !== w.was) throw new CopyError(`${column.label} changed on ${spot.name} while you looked. Look again.`)
          const address = pinOf(cell as never), list = (column as { shape?: string }).shape === 'list' || Array.isArray(cell.value), value = !list ? w.value : options?.includes(w.value) ? [w.value] : w.value.split(/\s*,\s*/).filter(Boolean)
          changes.push({ id: p, field: cell.writeField, value, address }); place.before.push({ id: p, field: cell.writeField, value: ownValue(cell as never), address, fact: column.key, wrote: shown(value) })
        }
      }
      await rebuildOnce(root, { channel: spot.channel, market: spot.market, accountId: spot.accountId }, () => save(place, changes, actor))
      saved += mine.length; undo.places.push(place)
    } catch (error) {
      if (place.drafts.length) await deleteTouchedDrafts(place.drafts)
      if (!(error instanceof CopyError) && !(error as { statusCode?: number }).statusCode) throw error
      problems.push({ spot: key, words: (error as Error).message })
    }
  }
  forgetTexts()
  if (saved) await prisma.auditLog.create({ data: { entityType: 'Product', entityId: root, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: { places: undo.places.map((p) => `${p.channel}:${p.market}`), values: saved } as never, metadata: { reason: 'copy-markets', accounts: undo.places.map((p) => p.accountId) } } })
  return { saved, undo, problems }
}
export async function copyUndo(undo: CopyUndo, actor: Who): Promise<void> {
  if (!Array.isArray(undo?.places) || typeof undo.root !== 'string' || undo.places.some((p) => !Array.isArray(p.before) || p.before.length > 5_000 || !COPYABLE.includes(p.channel))) throw new CopyError('This cannot be taken back.', 400)
  const spots = await readSpots(true)
  const plain = (t: string) => t.replace(/\s+/g, ' ').trim()
  let kept = 0
  for (const place of undo.places) await rebuildOnce(undo.root, { channel: place.channel, market: place.market, accountId: place.accountId }, async () => {
    const spot = spots.find((x) => x.channel === place.channel && x.market === place.market && x.accountId === place.accountId)
    if (!spot) throw new CopyError('A place of this copy is not connected any more.')
    // What somebody wrote there after the copy is theirs: it stays, and it is said.
    const rows = new Map(mainRows(await sheetAt(undo.root, spot), null).map((r) => [r.id, r]))
    const mine = place.before.filter((b) => b.fact === undefined || b.wrote === undefined || plain(shown(rows.get(b.id)?.values[b.fact]?.value)) === plain(b.wrote))
    kept += place.before.length - mine.length
    if (place.drafts?.length && mine.length === place.before.length && await deleteTouchedDrafts(place.drafts)) return
    if (mine.length) await save(place, mine, actor)
  })
  forgetTexts()
  if (kept) throw new CopyError(`${kept} ${kept === 1 ? 'value was' : 'values were'} changed after the copy. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.`)
}
