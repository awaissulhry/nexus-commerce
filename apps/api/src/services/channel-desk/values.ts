/**
 * Channels › Field mapping › Values and sizes — how our words become the words of each market.
 *
 * One place holds the lists (`FieldValueMap`, `SizeScaleMap`; `value-map.service.ts` is their writer). This file puts them on one
 * screen: a row for each word we use with its number of products, a cell for each market in another language. A cell is
 *   `list`       a word somebody (or an earlier step) wrote in the list: it is what the market gets;
 *   `known`      nobody wrote it, but the dictionary knows the word in the market's language and the sending uses it by itself;
 *   `missing`    the buyer reads our own word;
 *   `notUsed`    this market does not read the list for this field: a word written here would change nothing.
 * Markets in our own language, Shopify and Etsy take our words, so they have no column.
 */
import { conceptByKey, conceptValueCode, matchConceptValue } from '@nexus/shared/attribute-concepts'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { getProviderForFeature, resolveModelForFeature } from '../ai/model-resolver.service.js'
import { logUsage } from '../ai/usage-logger.service.js'
import { auditLogService } from '../audit-log.service.js'
import { normalizeLanguage } from '../pim/content-language.js'
import { PRIMARY_CONTENT_LOCALE } from '../pim/content-locale.js'
import { ebayMarketWords } from '../pim/ebay-market-label.js'
import { parseAiJson } from '../pim/mapping-suggest-ai.service.js'
import { getFieldCatalogue } from '../pim/mapping/field-catalogue.service.js'
import { marketLanguages } from '../pim/market-languages.js'
import { distinctAttributeValues, axisNamesFor } from '../pim/value-map-auto.service.js'
import { removeSizeScale, removeValueMap, upsertSizeScale, upsertValueMap } from '../pim/value-map.service.js'
import { variationDictionary } from '../pim/variation-dictionary.js'

export type CellState = 'list' | 'known' | 'missing' | 'notUsed'
export interface ValueCell { state: CellState; word: string | null; /** AI wrote it and nobody looked at it yet. */ unseen?: true }
export interface Place { id: string; channel: string; market: string; name: string; language: string }
export interface ValueRow { value: string; /** The word in English, when the dictionary knows it. */ english: string | null; /** The dictionary's code ("black"): the colour of the dot. */ code: string | null; products: number; cells: Record<string, ValueCell>; missing: number }
export interface FieldView { attribute: string; label: string; places: Place[]; rows: ValueRow[]; missing: number }
export interface FieldChip { attribute: string; label: string; missing: number; values: number }
export interface ValuesHead { fields: FieldChip[]; more: Array<{ attribute: string; label: string }>; missing: number; ours: string }

/** Fields that have a few fixed words. Texts, numbers and sizes are no list (sizes have their own card). */
const FIRST = ['color', 'material', 'target_gender', 'season', 'closure']
const NO_LIST = new Set(['size', 'size_system', 'model_number', 'model_name', 'care_instructions', 'fabric_type', 'features', 'certification'])
/** More different words than this is a text, not a list. */
const MOST_WORDS = 80
/** Product types whose fields are looked at, the biggest first. */
const TYPES_READ = 8
const languageName = (code: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code

async function attributes(): Promise<Array<{ attribute: string; label: string; semanticKey: string | null }>> {
  const [own, mapped] = await Promise.all([
    prisma.customAttribute.findMany({ select: { code: true, label: true, semanticKey: true }, orderBy: { label: 'asc' } }),
    prisma.fieldValueMap.findMany({ distinct: ['attribute'], select: { attribute: true } }),
  ])
  const known = new Map(own.filter((a) => !NO_LIST.has(a.semanticKey ?? a.code)).map((a) => [a.code, { attribute: a.code, label: a.label, semanticKey: a.semanticKey }]))
  for (const { attribute } of mapped) if (!known.has(attribute)) known.set(attribute, { attribute, label: conceptByKey(attribute)?.label ?? attribute.replace(/^aspect_/, '').replace(/_/g, ' '), semanticKey: null })
  const rank = (a: { attribute: string; semanticKey: string | null }) => { const at = FIRST.indexOf(a.semanticKey ?? a.attribute); return at < 0 ? 99 : at }
  return [...known.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
}

/** The markets with a column: where we list, and the market does not speak our language (or somebody wrote words for it). */
async function places(): Promise<Place[]> {
  const [listed, mapped, markets] = await Promise.all([
    prisma.channelListing.groupBy({ by: ['channel', 'marketplace'], where: { channel: { in: ['AMAZON', 'EBAY'] } } }),
    prisma.fieldValueMap.groupBy({ by: ['channel', 'marketplace'] }),
    prisma.marketplace.findMany({ select: { channel: true, code: true, language: true, languages: true } }),
  ])
  const out = new Map<string, Place>()
  const add = (channel: string, market: string, written: boolean) => {
    const id = `${channel}|${market}`
    if (out.has(id) || market.length !== 2) return
    let language: string
    try { language = marketLanguages(channel, market, markets)[0] } catch { return }
    if (!written && normalizeLanguage(language) === PRIMARY_CONTENT_LOCALE) return
    out.set(id, { id, channel, market, name: placeName(channel, market), language })
  }
  for (const m of mapped) add(m.channel, m.marketplace, true)
  for (const l of listed) add(l.channel, l.marketplace, false)
  const order = ['DE', 'FR', 'ES', 'UK']
  const at = (m: string) => { const i = order.indexOf(m); return i < 0 ? 9 : i }
  return [...out.values()].sort((a, b) => b.channel.localeCompare(a.channel) || at(a.market) - at(b.market) || a.market.localeCompare(b.market))
}

/** Which of these places read the list for this attribute, and the closed list of the channel when it has one. */
async function readers(attribute: string, semanticKey: string | null, at: readonly Place[]): Promise<Map<string, { reads: boolean; options: string[] | null }>> {
  const types = (await prisma.product.groupBy({ by: ['productType'], where: { parentId: null, deletedAt: null }, _count: { _all: true }, orderBy: { _count: { productType: 'desc' } }, take: TYPES_READ })).map((t) => t.productType)
  const out = new Map<string, { reads: boolean; options: string[] | null }>()
  for (const p of at) {
    // Every automatic link into an eBay item specific reads the list, and so does the colour on an Amazon market in another language.
    let reads = p.channel === 'EBAY' || (semanticKey ?? attribute) === 'color'
    let options: string[] | null = null
    if (p.channel === 'AMAZON') for (const productType of types) {
      const { fields } = await getFieldCatalogue({ channel: 'AMAZON', marketplace: p.market, productType })
      for (const f of fields) {
        if (!f.rule?.transforms?.some((t) => t.type === 'valueMap' && t.attribute === attribute)) continue
        reads = true
        if (f.selectionOnly && f.options?.length) options = [...new Set([...(options ?? []), ...f.options])]
      }
    }
    out.set(p.id, { reads, options })
  }
  return out
}

async function productsOf(attribute: string, axisNames: string[]): Promise<Map<string, number>> {
  const names = axisNames.map((n) => n.toLowerCase())
  const rows = await prisma.$queryRaw<Array<{ value: string; n: number }>>`
    SELECT v.value, COUNT(DISTINCT v.family)::int AS n FROM (
      SELECT COALESCE(p."parentId", p.id) AS family, TRIM(x) AS value FROM "Product" p,
        LATERAL jsonb_array_elements_text(CASE jsonb_typeof(p."categoryAttributes" -> ${attribute}) WHEN 'array' THEN p."categoryAttributes" -> ${attribute} WHEN 'string' THEN jsonb_build_array(p."categoryAttributes" -> ${attribute}) ELSE '[]'::jsonb END) x
      WHERE p."deletedAt" IS NULL AND jsonb_exists(p."categoryAttributes", ${attribute})
      UNION ALL
      SELECT COALESCE(p."parentId", p.id), TRIM(e.value #>> '{}') FROM "Product" p,
        LATERAL jsonb_each(CASE WHEN jsonb_typeof(p."categoryAttributes" -> 'variations') = 'object' THEN p."categoryAttributes" -> 'variations' ELSE '{}'::jsonb END) e
      WHERE p."deletedAt" IS NULL AND jsonb_typeof(e.value) = 'string' AND LOWER(e.key) = ANY(${names}::text[])
    ) v GROUP BY 1`
  return new Map(rows.map((r) => [r.value, r.n]))
}

type Known = { attribute: string; label: string; semanticKey: string | null }
async function view(field: Known, at: readonly Place[]): Promise<FieldView> {
  const concept = conceptByKey(field.semanticKey ?? field.attribute) ?? null
  const axisNames = [field.attribute, ...axisNamesFor(concept)]
  const [values, products, maps, dictionary, reads] = await Promise.all([
    distinctAttributeValues(field.attribute, axisNamesFor(concept)), productsOf(field.attribute, axisNames),
    prisma.fieldValueMap.findMany({ where: { attribute: field.attribute } }), variationDictionary(), readers(field.attribute, field.semanticKey, at),
  ])
  const byKey = new Map(maps.map((m) => [`${m.channel}|${m.marketplace}|${m.fromValue}`, m]))
  const words = new Map(at.map((p) => [p.id, ebayMarketWords(dictionary, p.language)]))
  const all = [...new Set([...values, ...maps.map((m) => m.fromValue)])]
  const rows = all.map((value): ValueRow => {
    const code = concept ? conceptValueCode(concept, value) ?? null : null
    const cells: Record<string, ValueCell> = {}
    let missing = 0
    for (const p of at) {
      const row = byKey.get(`${p.channel}|${p.market}|${value}`) ?? byKey.get(`${p.channel}|*|${value}`)
      const read = reads.get(p.id)!
      const word = p.channel === 'EBAY' || (field.semanticKey ?? field.attribute) === 'color' ? words.get(p.id)!(field.attribute, value) : value
      const option = !row && read.options ? matchConceptValue(concept ?? undefined, value, read.options)?.to ?? null : null
      cells[p.id] = row ? { state: 'list', word: row.toValue, ...(row.reviewedAt ? {} : { unseen: true as const }) }
        : !read.reads ? { state: 'notUsed', word: null } : option ? { state: 'known', word: option } : word !== value || (code !== null && concept?.valueLabels?.[code]?.[p.language as 'en'] === value) ? { state: 'known', word } : { state: 'missing', word: null }
      if (cells[p.id].state === 'missing') missing++
    }
    const n = products.get(value) ?? 0
    return { value, english: code ? concept?.valueLabels?.[code]?.en ?? null : null, code, products: n, cells, missing: n > 0 ? missing : 0 }
  }).sort((a, b) => b.missing - a.missing || b.products - a.products || a.value.localeCompare(b.value))
  return { attribute: field.attribute, label: concept?.key === 'color' ? 'Colour' : field.label, places: [...at], rows, missing: rows.reduce((n, r) => n + r.missing, 0) }
}

const isList = (v: FieldView) => v.rows.length > 0 && v.rows.length <= MOST_WORDS
/** The chips above the table: the usual fields and every field with words in the list. The others stand behind "Field with a value list". */
export async function readValues(): Promise<ValuesHead> {
  const [fields, at] = await Promise.all([attributes(), places()])
  const written = new Set((await prisma.fieldValueMap.findMany({ distinct: ['attribute'], select: { attribute: true } })).map((m) => m.attribute))
  const shown: FieldChip[] = [], more: ValuesHead['more'] = []
  for (const f of fields) {
    if (!FIRST.includes(f.semanticKey ?? f.attribute) && !written.has(f.attribute)) { more.push({ attribute: f.attribute, label: f.label }); continue }
    const v = await view(f, at)
    if (isList(v)) shown.push({ attribute: f.attribute, label: v.label, missing: v.missing, values: v.rows.length })
    else more.push({ attribute: f.attribute, label: f.label })
  }
  return { fields: shown, more, missing: shown.reduce((n, f) => n + f.missing, 0), ours: languageName(PRIMARY_CONTENT_LOCALE) }
}
/** One field with all its words. Null = there is no such field. */
export async function readField(attribute: string): Promise<FieldView | null> {
  const [fields, at] = await Promise.all([attributes(), places()])
  const field = fields.find((f) => f.attribute === attribute)
  return field ? view(field, at) : null
}

export interface ValueEdit { value: string; channel: string; market: string; /** Null = take the word out of the list. */ word: string | null }
const LONGEST = 120
export class ValuesRefused extends Error {}
/** Write words into the list. Answers what stood there before, in the same shape: sending that back is the Undo. */
export async function saveValues(attribute: string, edits: readonly ValueEdit[], actor: string | null, isUndo = false): Promise<{ saved: number; before: ValueEdit[] }> {
  const at = new Set((await places()).map((p) => p.id))
  if (edits.length === 0 || edits.length > 500) throw new ValuesRefused('Send 1 to 500 words.')
  for (const e of edits) {
    if (!e.value?.trim() || !at.has(`${e.channel}|${e.market}`)) throw new ValuesRefused('One of the words is for a market that has no column. Reload the page.')
    if (e.word !== null && (!e.word.trim() || e.word.length > LONGEST)) throw new ValuesRefused(`A word has 1 to ${LONGEST} letters.`)
  }
  const now = await prisma.fieldValueMap.findMany({ where: { attribute, fromValue: { in: [...new Set(edits.map((e) => e.value))] } } })
  const rowOf = (e: ValueEdit) => now.find((r) => r.channel === e.channel && r.marketplace === e.market && r.fromValue === e.value)
  const before = edits.map((e): ValueEdit => ({ ...e, word: rowOf(e)?.toValue ?? null }))
  for (const e of edits) {
    if (e.word === null) { const row = rowOf(e); if (row) await removeValueMap(row.id) }
    else await upsertValueMap({ channel: e.channel, marketplace: e.market, attribute, fromValue: e.value, toValue: e.word.trim(), confidence: 'MANUAL', reviewed: true })
  }
  const bag = (list: readonly ValueEdit[]) => Object.fromEntries(list.slice(0, 40).map((e) => [`${e.value} on ${placeName(e.channel, e.market)}`, e.word]))
  await auditLogService.write({ userId: actor, entityType: 'FieldValueMap', entityId: attribute, action: 'update', before: bag(before), after: bag(edits), metadata: isUndo ? { undo: true } : { list: 'values', before, after: edits } })
  return { saved: edits.length, before }
}

export interface Proposal extends ValueEdit { word: string; /** "your eBay Germany list", "the word book of Nexus" or "AI". */ from: string }
export interface Proposals { proposals: Proposal[]; open: number; /** Why some stay open; null = nothing to say. */ note: string | null }
const ASK_AT_ONCE = 40
/** Words for the missing cells: from the same market on the other channel, from the word book, then from AI. Nothing is saved here. */
export async function proposeValues(attribute: string): Promise<Proposals | null> {
  const found = (await attributes()).find((f) => f.attribute === attribute)
  if (!found) return null
  const field = await view(found, await places()), concept = conceptByKey(found.semanticKey ?? attribute)
  const reads = await readers(attribute, found.semanticKey, field.places)
  const gaps = field.rows.filter((r) => r.products > 0).flatMap((r) => field.places.filter((p) => r.cells[p.id].state === 'missing').map((p) => ({ r, p })))
  const proposals: Proposal[] = []
  const fits = (p: Place, word: string): string | null => {
    const options = reads.get(p.id)?.options
    return options ? matchConceptValue(concept, word, options)?.to ?? null : word
  }
  const left: typeof gaps = []
  for (const g of gaps) {
    const other = field.places.find((x) => x.id !== g.p.id && x.language === g.p.language && g.r.cells[x.id].word)
    const word = other ? fits(g.p, g.r.cells[other.id].word!) : null
    // The words that every shop uses (black, winter, leather …) stand in the word book of Nexus: no AI is needed for them.
    const label = g.r.code ? concept?.valueLabels?.[g.r.code]?.[g.p.language as 'en'] : undefined
    const known = word || !label ? null : fits(g.p, label)
    if (word) proposals.push({ value: g.r.value, channel: g.p.channel, market: g.p.market, word, from: `your ${other!.name} list` })
    else if (known) proposals.push({ value: g.r.value, channel: g.p.channel, market: g.p.market, word: known, from: 'the word book of Nexus' })
    else left.push(g)
  }
  let note: string | null = null
  if (left.length > 0) {
    const asked = left.slice(0, ASK_AT_ONCE * 4)
    const answer = await askAi(field.label, [...new Set(asked.map((g) => g.r.value))].slice(0, ASK_AT_ONCE), [...new Set(asked.map((g) => g.p.language))])
    if (typeof answer === 'string') note = answer
    else for (const g of asked) {
      const word = answer[g.r.value]?.[g.p.language], fit = word ? fits(g.p, word) : null
      if (fit) proposals.push({ value: g.r.value, channel: g.p.channel, market: g.p.market, word: fit, from: 'AI' })
    }
  }
  return { proposals, open: gaps.length - proposals.length, note }
}

/** One call: every word in every language that misses it. A sentence instead of words = why there is no answer. */
async function askAi(label: string, values: string[], languages: string[]): Promise<Record<string, Record<string, string>> | string> {
  const feature = 'pim-ebay-value-map'
  const provider = await getProviderForFeature(feature).catch(() => null)
  if (!provider) return 'AI is not switched on. Type these words yourself, or switch AI on in Settings.'
  const model = await resolveModelForFeature(feature, provider), started = Date.now()
  try {
    const res = await provider.generate({
      prompt: [
        `These are values of the product field "${label}" in ${languageName(PRIMARY_CONTENT_LOCALE)}. Give the word a shop in each language uses for a buyer.`,
        `Languages: ${languages.map((l) => `${l} (${languageName(l)})`).join(', ')}.`,
        'Answer ONLY JSON: { "<value>": { "<language code>": "<word>" } }. Leave a word out when you are not sure. Short words, no explanation.', '', ...values.map((v) => `- ${v}`),
      ].join('\n'),
      model, jsonMode: true, maxOutputTokens: 3000, temperature: 0.1, feature,
    })
    logUsage({ provider: res.usage.provider, model: res.usage.model, feature, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, costUSD: res.usage.costUSD, latencyMs: Date.now() - started, ok: true, metadata: { values: values.length, languages } })
    const out: Record<string, Record<string, string>> = {}
    for (const [value, bag] of Object.entries(parseAiJson(res.text))) {
      if (!values.includes(value) || !bag || typeof bag !== 'object') continue
      out[value] = Object.fromEntries(Object.entries(bag as Record<string, unknown>).filter((e): e is [string, string] => languages.includes(e[0]) && typeof e[1] === 'string' && e[1].trim() !== '' && e[1].length <= LONGEST).map(([l, w]) => [l, w.trim()]))
    }
    return out
  } catch (err) {
    logger.warn('[channel-desk] AI gave no words', { error: err instanceof Error ? err.message : String(err) })
    return 'AI gave no answer now. Try again in a minute.'
  }
}

// ── Sizes ────────────────────────────────────────────────────────────────────

export interface SizeScale { id: string; label: string; from: string; to: string[]; rows: Array<{ value: string; cells: Record<string, string | null>; products: number }>; missing: number; /** A push rule reads it; else a word here changes nothing yet. */ used: boolean }
export const SIZE_SYSTEMS = ['EU', 'IT', 'DE', 'FR', 'ES', 'UK', 'US', 'ALPHA', 'CM'] as const
const scaleLabel = (id: string) => { const w = id.replace(/_/g, ' ').toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1) }
const bySize = (a: string, b: string) => { const x = Number(a), y = Number(b); return Number.isFinite(x) && Number.isFinite(y) ? x - y : a.localeCompare(b, undefined, { numeric: true }) }

export async function readSizes(): Promise<SizeScale[]> {
  const [rows, products, markets] = await Promise.all([
    prisma.sizeScaleMap.findMany(), productsOf('size', ['size', 'taglia', 'größe']), prisma.marketplace.findMany({ select: { schemaMapping: true } }),
  ])
  const rules = JSON.stringify(markets.map((m) => m.schemaMapping)).toUpperCase()
  const scales = [...new Set(rows.map((r) => r.scale))].sort()
  return scales.flatMap((id) => {
    const mine = rows.filter((r) => r.scale === id), froms = [...new Set(mine.map((r) => r.fromSystem))]
    // The system most sizes start from is the first column; a second one is a table of its own.
    return froms.map((from): SizeScale => {
      const own = mine.filter((r) => r.fromSystem === from), to = [...new Set(own.map((r) => r.toSystem))].sort((a, b) => SIZE_SYSTEMS.indexOf(a as 'EU') - SIZE_SYSTEMS.indexOf(b as 'EU'))
      const list = [...new Set(own.map((r) => r.fromValue))].sort(bySize).map((value) => ({ value, products: products.get(value) ?? 0, cells: Object.fromEntries(to.map((t) => [t, own.find((r) => r.fromValue === value && r.toSystem === t)?.toValue ?? null])) }))
      return { id: `${id}|${from}`, label: froms.length > 1 ? `${scaleLabel(id)}, from ${from}` : scaleLabel(id), from, to, rows: list, missing: list.reduce((n, r) => n + to.filter((t) => r.cells[t] === null).length, 0), used: rules.includes(`"SCALE":"${id}"`) }
    })
  })
}
export interface SizeEdit { from: string; to: string; value: string; word: string | null }
export async function saveSizes(scale: string, edits: readonly SizeEdit[], actor: string | null, isUndo = false): Promise<{ saved: number; before: SizeEdit[] }> {
  const id = scale.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!id) throw new ValuesRefused('Give the scale a name.')
  if (edits.length === 0 || edits.length > 500) throw new ValuesRefused('Send 1 to 500 sizes.')
  for (const e of edits) if (!e.value?.trim() || !e.from?.trim() || !e.to?.trim() || e.from === e.to || (e.word !== null && (!e.word.trim() || e.word.length > 20))) throw new ValuesRefused('A size has 1 to 20 letters, and goes from one system to another.')
  const now = await prisma.sizeScaleMap.findMany({ where: { scale: id } })
  const before = edits.map((e): SizeEdit => ({ ...e, word: now.find((r) => r.fromSystem === e.from.toUpperCase() && r.toSystem === e.to.toUpperCase() && r.fromValue === e.value)?.toValue ?? null }))
  for (const e of edits) {
    if (e.word === null) await removeSizeScale({ scale: id, fromSystem: e.from, toSystem: e.to, fromValue: e.value })
    else await upsertSizeScale({ scale: id, fromSystem: e.from, toSystem: e.to, fromValue: e.value.trim(), toValue: e.word.trim() })
  }
  const bag = (list: readonly SizeEdit[]) => Object.fromEntries(list.slice(0, 40).map((e) => [`${e.from} ${e.value} in ${e.to}`, e.word]))
  await auditLogService.write({ userId: actor, entityType: 'SizeScaleMap', entityId: id, action: 'update', before: bag(before), after: bag(edits), metadata: isUndo ? { undo: true } : { list: 'sizes', before, after: edits } })
  return { saved: edits.length, before }
}

// ── Undo in Change history ───────────────────────────────────────────────────

export type ListEdits = { kind: 'values'; attribute: string; before: ValueEdit[]; after: ValueEdit[] } | { kind: 'sizes'; scale: string; before: SizeEdit[]; after: SizeEdit[] }
/** What a row of the history changed in a list; null = it is no such row (or it is the Undo of one). */
export function listEditsOf(row: { entityType: string; entityId: string; metadata: unknown }): ListEdits | null {
  const m = row.metadata as { list?: unknown; before?: unknown; after?: unknown } | null
  if (!m || !Array.isArray(m.before) || !Array.isArray(m.after)) return null
  if (row.entityType === 'FieldValueMap' && m.list === 'values') return { kind: 'values', attribute: row.entityId, before: m.before as ValueEdit[], after: m.after as ValueEdit[] }
  if (row.entityType === 'SizeScaleMap' && m.list === 'sizes') return { kind: 'sizes', scale: row.entityId, before: m.before as SizeEdit[], after: m.after as SizeEdit[] }
  return null
}
/** Somebody wrote another word there since. */
export async function listChangedSince(list: ListEdits): Promise<boolean> {
  if (list.kind === 'values') {
    const now = await prisma.fieldValueMap.findMany({ where: { attribute: list.attribute, fromValue: { in: list.after.map((e) => e.value) } } })
    return list.after.some((e) => (now.find((r) => r.channel === e.channel && r.marketplace === e.market && r.fromValue === e.value)?.toValue ?? null) !== (e.word?.trim() ?? null))
  }
  const now = await prisma.sizeScaleMap.findMany({ where: { scale: list.scale } })
  return list.after.some((e) => (now.find((r) => r.fromSystem === e.from.toUpperCase() && r.toSystem === e.to.toUpperCase() && r.fromValue === e.value.trim())?.toValue ?? null) !== (e.word?.trim() ?? null))
}
