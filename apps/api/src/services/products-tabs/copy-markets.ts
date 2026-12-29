/**
 * "Copy to other markets": facts and texts of one place (Amazon IT) for other places (Amazon DE, eBay IT) of the same product. A
 * person sees every value before it is saved: what stands there, what would come, and what cannot come. Nothing is sent.
 *
 *   never copied   prices, stock, offers, SKUs, bar codes, categories, the variation theme, photos: each place has its own
 *   a text         only between places of the same language; in another language it is a proposal a person reads (AI, or typed)
 *   allowed words  a list of the other place takes only its own words: the same word, or the one that means it (AI, or picked)
 * The write is the studio's own (`applyProductBulkEdits` on the listing), with a draft listing where the product is not listed yet.
 * One place is one transaction with its own line in the log: all of it is saved together with what Undo needs, or nothing is.
 * Many products use the same two steps, one product after the other (`copy-many.ts`).
 */
import prisma from '../../db.js'
import { inDatabaseTransaction, transactionMustRestart } from '../../lib/database-context.js'
import { logger } from '../../utils/logger.js'
import { ask, block, contentAiProblem, DATA, languageName } from '../content/content-ai.js'
import { PRIMARY_CONTENT_LOCALE } from '../pim/content-locale.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import type { Actor } from '../pim/family-moves.service.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { saveEdits } from './save-edits.js'
import { readSpots, type Spot } from './places.js'
import { rebuildOnce } from './readiness-once.js'
import { forgetTexts } from './texts-read.js'
import { readUnits, type Unit } from './units.js'

export class CopyError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
type Sheet = Awaited<ReturnType<typeof getStudioSheet>>
type Row = Sheet['rows'][number]; export type Column = Sheet['columns'][number]; export type Cell = Row['values'][string]

/** Each place has its own: copying one would sell at a wrong price, send a wrong number, or break the listing. */
const NEVER = /^(?:__|sku$|name__|listing_|variation_?theme|child_parent|purchasable_offer|fulfillment_|fulfilment|list_price|price|sale|stock|business_|quantity|externally_|gtin|ean|upc|image|picture|photo|main_product|swatch|other_product|productType|product_type|category|recommended_browse|merchant|condition|supplier_declared_has|item_package_quantity|status|policy|payment|return|shipping|action$|language|vat|handling|best_?offer|format|listing|item_?location|item_?postal|package|dimension|video|subtitle|descriptionTheme|theme|colou?r|size|unita_|quantita|skip_offer|m(?:ax|in)_order|gift_|product_tax|product_site_launch|map_policy|ships_globally|main_offer|other_offer|parentage|supplemental_condition|ec_medical_device_sales)/i
// Colour and size belong to the family: the variation theme brings them to each place.
const NEVER_GROUP = /variation|of+er|angebot|offre|price|stock|image|photo|media|identif|polic|publish/i
export const COPYABLE = ['AMAZON', 'EBAY']
export const canCopy = (c: Pick<Column, 'key'> & { group?: string; storage?: string }) => !NEVER.test(c.key) && (!NEVER_GROUP.test(c.group ?? '') || c.key === 'name')
const fold = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '')
const numbers = (t: string) => (t.match(/\d+/g) ?? []).join(' ')
/** The same words, however they are written. 1.5 and 15 are two numbers. */
export const sameWords = (a: string, b: string) => fold(a) === fold(b) && numbers(a) === numbers(b)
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
const measureOf = (value: unknown) => { const m = value as { value?: unknown; unit?: unknown } | null; return m && typeof m === 'object' && typeof m.unit === 'string' && m.unit && (typeof m.value === 'number' || (typeof m.value === 'string' && m.value.trim())) ? { value: m.value, unit: m.unit } : null }
export const shown = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map(shown).filter(Boolean).join(', ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const measure = measureOf(value)
  return measure ? `${measure.value} ${measure.unit}` : typeof value === 'object' ? '' : String(value).trim()
}
type Shape = { shape?: string; kind?: string; options?: string[]; unitOptions?: string[] }
export const isMeasure = (c: unknown) => (c as Shape).shape === 'measure', isYesNo = (c: unknown) => (c as Shape).kind === 'boolean' && !(c as Shape).options?.length
/** A written value as the field stores it: a weight has a number and a unit, a yes is a yes and no word. Null = the field does not take it. */
export function storedAs(column: unknown, text: string, now: unknown): unknown {
  const { shape, options, unitOptions } = column as Shape
  if (isMeasure(column)) { const [, n, unit] = /^(-?\d+(?:\.\d+)?) (\S.*)$/.exec(text) ?? []; return n && (!unitOptions?.length || unitOptions.includes(unit)) ? { value: Number(n), unit } : null }
  if (isYesNo(column)) return text === 'Yes' ? true : text === 'No' ? false : null
  return shape === 'list' || Array.isArray(now) ? (options?.includes(text) ? [text] : text.split(/\s*,\s*/).filter(Boolean)) : text
}
/** Numbers, codes and sizes read the same in every language. */
export const wordless = (t: string) => !/\p{L}{3,}/u.test(t)
export const NAME = /^(?:brand|marca|marke|marque|manufacturer|model)/i
/**
 * The language a value is really in. A sheet shows a text of another language where its own is missing, and a shared word (the
 * material of the product) stands on every market: neither is a word of the place it is read at.
 */
export function languageOfCell(cell: { language?: string; layer?: string; value?: unknown } | undefined, column: { options?: string[] } | null, place: string): string {
  if (cell?.language) return cell.language
  return cell?.layer === 'master' && !column?.options?.includes(shown(cell.value)) ? PRIMARY_CONTENT_LOCALE : place
}
/** What stands in a field of a place. A text that only fills in from another language is none: the place has no text yet. */
export const standing = (cell: { value?: unknown; language?: string } | undefined, language: string): string => (cell?.language && cell.language !== language ? '' : shown(cell?.value))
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
  return options.find((o) => o === value) ?? options.find((o) => sameWords(o, value) || sameWords(labels?.[o] ?? '', value)) ?? null
}

export type CopyState = 'NEW' | 'REPLACES' | 'SAME' | 'KEEPS' | 'WORD' | 'LANGUAGE' | 'LOCKED' | 'NONE'
export interface CopyItem { key: string; /** Another word than the ones of the list is fine. */ open: boolean; spot: string; fact: string; label: string; productIds: string[]; sizes: number; whole: boolean; was: string; value: string; from: string; state: CopyState; note: string | null; options: Array<{ value: string; label: string }> | null; long: boolean; max: number | null }
export interface CopyPlace { spot: string; name: string; /** The shop's own name there. */ account: string; language: string; languageName: string; first: boolean; listed: boolean }
export interface CopyPlan { product: { id: string; name: string }; from: { spot: string; name: string; account: string; language: string }; places: CopyPlace[]; facts: Array<{ key: string; label: string; text: boolean; value: string }>; items: CopyItem[]; aiProblem: string | null }
export interface CopyAsk { from: string; /** The account of the sheet the person stands on; without it the first account. */ account?: string; to: string[]; facts?: string[]; /** Without `facts`: the texts too. */ texts?: boolean; onlyEmpty: boolean; productIds?: string[]; /** Many products share one choice of places: every connected place may be named, also where this product is not on sale. */ anyPlace?: boolean }

export const sheetAt = (root: string, spot: Spot) => getStudioSheet({ productId: root, scope: 'channel' as never, market: spot.market, channel: spot.channel, accountId: spot.accountId, locale: spot.languages[0] })
/** The main listing only: a second listing of the same place has its own window. */
export const mainRows = (sheet: Sheet, only: ReadonlySet<string> | null) => sheet.rows.filter((r) => !(r as { aliasId?: string | null }).aliasId && (!only || only.has(r.id)))
export type At = Pick<Spot, 'channel' | 'market' | 'accountId'>
/** The products of this unit whose main listing stands at a place. */
export const listedThere = (unit: Unit, at: At & { main: boolean }): Set<string> => new Set([...unit.listings, ...unit.sizes.flatMap((x) => x.listings)].filter((l) => l.channel === at.channel && l.market === at.market && !l.aliasKey && (l.accountId ? l.accountId === at.accountId : at.main)).map((l) => l.productId))
/** A size without a listing beside its sisters was left out there by a person: writing to it would bring it back. */
const leftOutThere = (unit: Unit, there: ReadonlySet<string>, id: string) => unit.kind === 'family' && id !== unit.id && !there.has(id) && unit.sizes.some((x) => there.has(x.id))
export const ownText = (c: Column) => !!(c as { localizable?: boolean }).localizable || (c as { storage?: string }).storage === 'localizedContent'

export async function copyPlan(id: string, want: CopyAsk): Promise<CopyPlan> {
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [id] })]), every = spots.filter((s) => COPYABLE.includes(s.channel)), here = every.filter((s) => `${s.channel}:${s.market}` === want.from), from = want.account ? here.find((s) => s.accountId === want.account) : here.find((s) => s.main), unit = units[0]
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  if (!from && here.length) throw new CopyError('This account is not connected any more.')
  if (!from) throw new CopyError('Copying works between Amazon and eBay.', 400)
  const root = unit.kind === 'family' ? unit.id : id, listings = [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.status !== 'DRAFT')
  const listedAt = (s: Spot) => listings.some((l) => l.channel === s.channel && l.market === s.market && (l.accountId ? l.accountId === s.accountId : s.main))
  // Another account of a channel is a place to copy to when the person stands on it, or when the product is on sale there.
  const all = every.filter((s) => want.anyPlace || s.main || s.accountId === from.accountId || listedAt(s))
  // For eBay the first choice is "from Amazon" of the same country, and the same language comes before another one.
  const places = all.filter((s) => s.key !== from.key).map((s): CopyPlace => ({ spot: s.key, name: s.name, account: s.account, language: s.languages[0], languageName: languageName(s.languages[0]), first: s.languages[0] === from.languages[0], listed: listedAt(s) })).sort((a, b) => Number(b.first) - Number(a.first) || a.name.localeCompare(b.name) || a.account.localeCompare(b.account))
  const only = want.productIds?.length ? new Set(want.productIds) : null, source = await sheetAt(root, from), columns = source.columns.filter((c) => canCopy(c as never)), rows = mainRows(source, only)
  const filled = columns.flatMap((c) => { const cell = rows.map((r) => r.values[c.key]).find((v) => shown(v?.value)); return cell ? [{ c, value: shown(cell.value) }] : [] })
  const facts = filled.map(({ c, value }) => ({ key: c.key, label: c.label, text: ownText(c), value: value.length > 90 ? `${value.slice(0, 89)}…` : value }))
  const chosen = new Set(want.facts ?? facts.filter((f) => want.texts || !f.text).map((f) => f.key)), items: CopyItem[] = []
  for (const key of want.to) {
    const to = all.find((s) => s.key === key && s.key !== from.key)
    if (!to) throw new CopyError('A place you ticked is not connected any more.')
    const target = await sheetAt(root, to), part = listedThere(unit, to), noCategory = to.channel === 'EBAY' && !mainRows(target, null).some((r) => shown((r.values as Record<string, Cell | undefined>).categoryId?.value)), there = new Map(mainRows(target, only).map((r) => [r.id, r]))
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
        const seen = itemOf(c, column, cell, value, languageOfCell(r.values[c.key] as never, c as never, from.languages[0]), to, want.onlyEmpty, noCategory), item = (canBeSaved(seen.state) || seen.state === 'LOCKED') && leftOutThere(unit, part, r.id) ? { ...seen, state: 'LOCKED' as const, note: `This size is not part of the listing on ${to.name}` } : seen, group = [item.was, item.value, item.from, item.state].join('\u0000'), same = groups.get(group)
        if (same) { same.productIds.push(r.id); same.sizes++ } else groups.set(group, { ...item, key: `${to.key}|${column?.key ?? c.key}|${r.id}`, productIds: [r.id], sizes: 1, whole: !r.parentId })
      }
      items.push(...groups.values())
    }
  }
  return { product: { id: unit.id, name: unit.name.trim() }, from: { spot: from.key, name: from.name, account: from.account, language: languageName(from.languages[0]) }, places, facts, items, aiProblem: await contentAiProblem('listing-content') }
}
const canBeSaved = (state: CopyState) => ['NEW', 'REPLACES', 'WORD', 'LANGUAGE'].includes(state)
function itemOf(c: Column, column: Column | null, cell: Cell | undefined, value: string, language: string, to: Spot, onlyEmpty: boolean, noCategory: boolean): Omit<CopyItem, 'key' | 'productIds' | 'sizes' | 'whole'> {
  const was = standing(cell as never, to.languages[0]), options = column && (column as { options?: string[] }).options?.length ? (column as { options: string[] }).options : null, labels = (column as { optionLabels?: Record<string, string> } | null)?.optionLabels, max = (column as { maxLength?: number } | null)?.maxLength ?? null
  const base = { spot: to.key, fact: column?.key ?? c.key, label: c.label, was: labels?.[was] ?? was, open: !options || (column as { mode?: string } | null)?.mode === 'open', value, from: (c as { optionLabels?: Record<string, string> }).optionLabels?.[value] ?? value, note: null, options: options ? options.slice(0, 400).map((o) => ({ value: o, label: labels?.[o] ?? o })) : null, long: value.length > 90, max }
  if (!column) return { ...base, state: 'NONE', note: noCategory ? `${to.name} has no category yet: its fields are not known` : `${to.name} has no such field` }
  if (!cell || cell.editable === false || cell.writable === false || cell.writeTarget !== 'channelListing') return { ...base, state: 'LOCKED', note: (cell as { writeBlockedReason?: string | null } | undefined)?.writeBlockedReason ?? 'It cannot be changed for this place alone' }
  if (onlyEmpty && was) return { ...base, state: 'KEEPS', note: 'A value stands there. It stays' }
  if (was && sameWords(value, was)) return { ...base, state: 'SAME' }
  const fresh = was ? 'REPLACES' as const : 'NEW' as const
  if (isMeasure(column)) return storedAs(column, value, null) ? { ...base, state: fresh } : { ...base, value: '', state: 'LOCKED', note: `${to.name} wants a number with another unit` }
  if (isMeasure(c)) return { ...base, value: '', state: 'LANGUAGE', note: `Write it the way ${to.name} wants it` }
  if (isYesNo(column)) return storedAs(column, value, null) !== null ? { ...base, state: fresh } : { ...base, value: '', open: false, options: ['Yes', 'No'].map((o) => ({ value: o, label: o })), state: 'WORD', note: 'Is it so? Yes or no' }
  if (isYesNo(c) && !options) return { ...base, value: '', state: 'LANGUAGE', note: `Write it in ${languageName(to.languages[0])}` }
  const said = (c as { optionLabels?: Record<string, string> }).optionLabels?.[value], word = options ? allowedWord(value, options, labels) ?? (said ? allowedWord(said, options, labels) : null) : null, open = (column as { mode?: string }).mode === 'open'
  if (options && (word || !open)) { if (!word) return { ...base, value: '', state: 'WORD', note: `“${said ?? value}” is no word of ${to.name}. Pick one` }; return { ...base, value: word, state: sameWords(word, was) ? 'SAME' : was ? 'REPLACES' : 'NEW' } }
  if (language !== to.languages[0] && !wordless(value) && !NAME.test(c.key)) return { ...base, value: '', state: 'LANGUAGE', note: ownText(c) && value.length > 300 ? 'A long text: write it in AI texts' : `It is in ${languageName(language)}` }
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
    return Object.fromEntries(asks.flatMap((x, i) => { const v = got[String(i + 1)]; if (typeof v !== 'string' || !v.trim()) return []; const word = x.options ? x.options.find((o) => sameWords(o.label, v) || sameWords(o.value, v))?.value : v.trim(); return word && (!x.max || word.length <= x.max) ? [[x.key, word]] : [] }))
  })
}

export interface CopyWrite { spot: string; fact: string; productIds: string[]; value: string; was: string }
interface Before { id: string; field: string; value: unknown; address: unknown; /** The column, and what the copy wrote there: Undo touches it only while it still stands. */ fact?: string; wrote?: string; /** One value of a list (Material 1): the writer saves the list as one. Did the listing hold it itself, and what stood in its other lines? */ list?: { own: boolean; was: string; others: Record<string, string> } }
/** What one place held before. `drafts`: the listings the copy made there, each with its last change as the copy left it. */
export interface CopyPlaceUndo { channel: string; market: string; accountId: string; drafts: string[]; at?: Record<string, string>; before: Before[] }
export interface CopyUndo { places: CopyPlaceUndo[]; root: string }
export type Who = Actor & { ip?: string | null; can?: (right: string) => boolean }
async function save(place: At, changes: ReadonlyArray<{ id: string; field: string; value: unknown; address: unknown }>, actor: Who) {
  // The writer takes 1,000 values at once. All parts of a place stand in one transaction.
  for (let i = 0; i < changes.length; i += 1_000) {
    const answer = await saveEdits({
      changes: changes.slice(i, i + 1_000).map((c) => ({ id: c.id, field: c.field, value: c.value as never, target: 'channel' as const, intent: c.value === null ? 'reset' as const : 'set' as const, ...(c.address ? ofThisPlace(c.address) : {}) })) as never,
      marketplaceContexts: [{ channel: place.channel, marketplace: place.market, accountId: place.accountId } as never],
    }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, queueOutbound: false, logger })
    if (answer.errors?.length) throw new CopyError(answer.errors[0].error)
  }
}
/**
 * Reads the place again and saves in one transaction: two people who press at once, or somebody who types meanwhile, never write over
 * each other. The marks of the readiness around it run in transactions of their own: one that loses its race before the save is
 * tried again, one that loses it after the save never makes a saved press look like a failed one (its Undo would be lost).
 */
export async function inOneStep<T>(root: string, at: At, work: () => Promise<T>): Promise<T> {
  const done: T[] = []
  for (let attempt = 0; !done.length; attempt++) try {
    await rebuildOnce(root, { channel: at.channel, market: at.market, accountId: at.accountId }, async () => { done.push(await inDatabaseTransaction(prisma, work, { timeoutMs: 120_000, restarts: 4 })) })
  } catch (error) {
    if (done.length) { logger.warn('products-tabs: a copy is saved, its readiness follows later', { root, error: error instanceof Error ? error.message : String(error) }); break }
    if (!transactionMustRestart(error) || attempt === 4) throw error
    await new Promise((resolve) => setTimeout(resolve, (30 + Math.random() * 90) * (attempt + 1)))
  }
  return done[0]
}
/** A sentence of a neighbour (a SKU that is taken, a listing that moved) reaches the person; everything else is a fault and stays one. */
export function told(error: unknown): never {
  if (error instanceof CopyError) throw error
  if (transactionMustRestart(error)) throw new CopyError(SAME_MOMENT)
  const status = (error as { statusCode?: number }).statusCode
  if (status && status < 500) throw new CopyError((error as Error).message, status)
  throw error
}
const SAME_MOMENT = 'Somebody else saves this product at the same moment. Try again.'
export const lastChange = async (ids: readonly string[]): Promise<Record<string, string>> => (ids.length ? Object.fromEntries((await prisma.channelListing.findMany({ where: { id: { in: [...ids] } }, select: { id: true, version: true, updatedAt: true } })).map((l) => [l.id, `${l.version}|${l.updatedAt.toISOString()}`])) : {})
export const logCopy = (root: string, actor: Who, places: ReadonlyArray<At>, values: number, metadata: Record<string, unknown>) => prisma.auditLog.create({ data: { entityType: 'Product', entityId: root, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: { places: places.map((p) => `${p.channel}:${p.market}`), values } as never, metadata: { accounts: places.map((p) => p.accountId), ...metadata } as never } })

/**
 * Inside one step (`inOneStep`): the values a person looked at go into the listing of ONE place, and what Undo needs comes back. A value that changed there
 * meanwhile stops all of it. Also for the facts the AI proposed (`ai-facts.ts`).
 */
export async function writeAtPlace(unit: Unit, id: string, spot: Spot, mine: ReadonlyArray<Omit<CopyWrite, 'spot'>>, actor: Who): Promise<CopyPlaceUndo> {
  const root = unit.kind === 'family' ? unit.id : id, family = new Set([unit.id, ...unit.sizes.map((s) => s.id)]), there = listedThere(unit, spot)
  const place: CopyPlaceUndo = { channel: spot.channel, market: spot.market, accountId: spot.accountId, drafts: [], before: [] }
  const written = [...new Set(mine.flatMap((w) => w.productIds))].filter((p) => family.has(p) && !leftOutThere(unit, there, p))
  const members = await ensureDraftListingsInTransaction({ channel: spot.channel, market: spot.market, accountId: spot.accountId, productIds: unit.kind === 'family' ? [unit.id, ...written.filter((p) => p !== unit.id)] : [id], family: true }), part = new Set(members.map((m) => m.productId))
  place.drafts = members.filter((m) => m.created).map((m) => m.id)
  const sheet = await sheetAt(root, spot), rows = new Map(mainRows(sheet, null).map((r) => [r.id, r])), changes: Array<{ id: string; field: string; value: unknown; address: unknown }> = []
  for (const w of mine) {
    const column = sheet.columns.find((c) => c.key === w.fact)
    if (!column || !canCopy(column as never)) throw new CopyError(`${column?.label ?? w.fact} cannot be copied to ${spot.name}.`, 400)
    const labels = (column as { optionLabels?: Record<string, string> }).optionLabels, options = (column as { options?: string[] }).options
    if (options?.length && (column as { mode?: string }).mode !== 'open' && !options.includes(w.value)) throw new CopyError(`“${w.value}” is no word of ${spot.name} for ${column.label}.`)
    for (const p of w.productIds) {
      if (family.has(p) && !part.has(p)) throw new CopyError(`A size is not part of the listing on ${spot.name}. Look again.`)
      const cell = rows.get(p)?.values[column.key]
      if (!family.has(p) || !cell || cell.editable === false || cell.writeTarget !== 'channelListing') throw new CopyError(`${column.label} cannot be changed for ${spot.name}.`)
      const now = standing(cell as never, spot.languages[0])
      if ((labels?.[now] ?? now) !== w.was && now !== w.was) throw new CopyError(`${column.label} changed on ${spot.name} while you looked. Look again.`)
      const address = pinOf(cell as never), value = storedAs(column, w.value, cell.value)
      if (value === null) throw new CopyError(`${column.label} on ${spot.name} does not take “${w.value}”.`)
      changes.push({ id: p, field: cell.writeField, value, address }); place.before.push({ id: p, field: cell.writeField, value: ownValue(cell as never), address, fact: column.key, wrote: shown(value), ...listAround(sheet.columns, rows.get(p)!, column, now) })
    }
  }
  await save(place, changes, actor)
  place.at = await lastChange(place.drafts)
  return place
}

/**
 * Saves what a person looked at. A value that changed there meanwhile stops its place, and nothing of that place is saved.
 * `undo`: one line of the log for each place that was saved. `run`: many products that were copied with one press.
 */
export async function copyDo(id: string, writes: readonly CopyWrite[], actor: Who, run?: string): Promise<{ saved: number; undo: string[]; problems: Array<{ spot: string; words: string }> }> {
  if (!writes.length || writes.length > 2_000 || writes.some((w) => !w.value.trim() || !w.productIds.length)) throw new CopyError('Tick at least one value.', 400)
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [id] })]), unit = units[0]
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  const root = unit.kind === 'family' ? unit.id : id, undo: string[] = [], problems: Array<{ spot: string; words: string }> = []
  let saved = 0
  for (const key of new Set(writes.map((w) => w.spot))) {
    const spot = spots.find((s) => s.key === key && COPYABLE.includes(s.channel)), mine = writes.filter((w) => w.spot === key)
    if (!spot) { problems.push({ spot: key, words: 'This place is not connected any more.' }); continue }
    try {
      undo.push(await inOneStep(root, spot, async () => {
        const place = await writeAtPlace(unit, id, spot, mine, actor)
        return (await logCopy(root, actor, [place], mine.length, { reason: 'copy-markets', ...(run ? { run } : {}), undo: place })).id
      }))
      saved += mine.length
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      if (transactionMustRestart(error)) problems.push({ spot: key, words: SAME_MOMENT })
      else if (status && status < 500) problems.push({ spot: key, words: (error as Error).message })
      // The places before this one are saved: their Undo must reach the person.
      else if (undo.length) { logger.error('products-tabs: a copy failed at one place', { root, spot: key, error: error instanceof Error ? error.message : String(error) }); problems.push({ spot: key, words: 'Nexus could not save it there. Try again.' }) }
      else throw error
    }
  }
  forgetTexts()
  return { saved, undo, problems }
}

const LINE = /\[\d+\]$/
/** For one line of a list: its other lines as they stood. */
function listAround(columns: readonly Column[], row: Row, column: Column, was: string): Pick<Before, 'list'> {
  const of = (c: Column) => (c as { slot?: { of?: string } }).slot?.of
  if (!of(column)) return {}
  const lines = columns.filter((c) => of(c) === of(column))
  return { list: { own: lines.some((c) => ownValue((row.values[c.key] ?? {}) as never) !== null), was, others: Object.fromEntries(lines.filter((c) => c.key !== column.key).map((c) => [c.key, shown(row.values[c.key]?.value)])) } }
}
/** What brings these values back. A list the listing did not hold itself follows the product again, but only when nobody changed another line of it since. */
export function backTo(before: readonly Before[], now: (id: string, fact: string) => string, wrote: ReadonlyMap<string, string>): Array<{ id: string; field: string; value: unknown; address: unknown }> {
  const lists = new Set<string>()
  return before.flatMap((b) => {
    if (!b.list) return [b]
    const field = b.field.replace(LINE, ''), mine = before.filter((x) => x.id === b.id && x.list && x.field.replace(LINE, '') === field)
    const untouched = !b.list.own && mine.every((x) => Object.entries(x.list!.others).every(([fact, was]) => plain(now(b.id, fact)) === plain(wrote.get(`${b.id}|${fact}`) ?? was)))
    if (!untouched) return [{ ...b, value: b.list.was }]
    if (lists.has(`${b.id}|${field}`)) return []
    lists.add(`${b.id}|${field}`)
    return [{ ...b, field, value: null }]
  })
}
const plain = (t: string) => t.replace(/\s+/g, ' ').trim()

/**
 * The listings a step made go away only together, and only when nobody touched one of them since: one that is missing beside its
 * sisters would say "this size is not sold there". `at`: their last change as the step left them.
 */
export async function dropUntouched(drafts: readonly string[] | undefined, at: Record<string, string> | undefined): Promise<boolean> {
  if (!drafts?.length || !at) return false
  const now = await lastChange(drafts)
  if (!drafts.every((d) => now[d] && now[d] === at[d])) return false
  const free = { id: { in: [...drafts] }, listingStatus: 'DRAFT', isPublished: false, OR: [{ externalListingId: null }, { externalListingId: '' }], outboundSyncQueue: { none: {} }, offers: { none: {} }, images: { none: {} } }
  if (await prisma.channelListing.count({ where: free }) !== drafts.length) return false
  await prisma.channelListing.deleteMany({ where: free })
  return true
}
export const takenBackAlready = async (root: string, id: string): Promise<boolean> => !!(await prisma.auditLog.findFirst({ where: { entityType: 'Product', entityId: root, metadata: { path: ['of'], equals: id } }, select: { id: true } }))

/** What the shop stood at before the copy comes back, value by value. What somebody wrote there after it is theirs: it stays, and it is counted. */
export async function putBack(root: string, place: CopyPlaceUndo, spot: Spot, actor: Who): Promise<{ back: number; kept: number }> {
  if (await dropUntouched(place.drafts, place.at)) return { back: place.before.length, kept: 0 }
  const rows = new Map(mainRows(await sheetAt(root, spot), null).map((r) => [r.id, r])), now = (id: string, fact: string) => shown(rows.get(id)?.values[fact]?.value)
  const mine = place.before.filter((b) => b.fact === undefined || b.wrote === undefined || plain(now(b.id, b.fact)) === plain(b.wrote))
  if (mine.length) await save(place, backTo(mine, now, new Map(mine.map((b) => [`${b.id}|${b.fact}`, b.wrote ?? '']))), actor)
  return { back: mine.length, kept: place.before.length - mine.length }
}
/** `undo`: the lines of the log a copy gave back. (A page that was open while Nexus changed still sends the values themselves.) */
export async function copyUndo(undo: readonly string[] | CopyUndo, actor: Who): Promise<{ back: number; kept: number }> {
  const sum = { back: 0, kept: 0 }, spots = await readSpots(true)
  const at = (place: At) => { const spot = spots.find((x) => x.channel === place.channel && x.market === place.market && x.accountId === place.accountId); if (!spot) throw new CopyError('A place of this copy is not connected any more.'); return spot }
  const add = (one: { back: number; kept: number }) => { sum.back += one.back; sum.kept += one.kept }
  if (Array.isArray(undo)) {
    const ids = [...new Set(undo.filter((x): x is string => typeof x === 'string'))]
    const lines = ids.length && ids.length <= 200 ? (await prisma.auditLog.findMany({ where: { id: { in: ids }, entityType: 'Product' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })).flatMap((l) => { const about = l.metadata as { reason?: string; undo?: CopyPlaceUndo } | null; return about?.reason === 'copy-markets' && about.undo ? [{ id: l.id, root: l.entityId, place: about.undo }] : [] }) : []
    if (!lines.length || lines.length !== ids.length) throw new CopyError('This cannot be taken back.', 404)
    let before = 0
    // The newest first: two copies into one field go back step by step.
    for (const { id, root, place } of lines) {
      const spot = at(place), one = await inOneStep(root, place, async () => {
        if (await takenBackAlready(root, id)) return null
        const done = await putBack(root, place, spot, actor)
        await logCopy(root, actor, [place], done.back, { reason: 'copy-markets-undo', of: id })
        return done
      }).catch(told)
      if (one) add(one); else before++
    }
    if (before === lines.length) throw new CopyError('It is taken back already.', 410)
  } else {
    const old = undo as CopyUndo
    if (!Array.isArray(old?.places) || typeof old.root !== 'string' || old.places.some((p) => !Array.isArray(p.before) || p.before.length > 5_000 || !COPYABLE.includes(p.channel))) throw new CopyError('This cannot be taken back.', 400)
    for (const place of old.places) { const spot = at(place); add(await inOneStep(old.root, place, () => putBack(old.root, { ...place, drafts: [] }, spot, actor)).catch(told)) }
  }
  forgetTexts()
  return sum
}
