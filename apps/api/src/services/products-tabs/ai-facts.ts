/**
 * "AI fills the facts" (29 December 2026), in Make ready and on the sheet of the studio. The old list wizard had one button for an AI;
 * it wrote texts only (that is AI texts now). Here the AI reads what the product says about itself and proposes what a place asks for.
 *
 *   look   which facts are missing, and the most a press can cost. No AI is asked
 *   ask    one press. Without a kind (category) the AI names up to three, only from the downloaded tree; else it looks for the facts.
 *          Nothing is saved
 *   save   the kind a person chose, or the facts a person ticked, old → new, for this place, each in one step with its Undo. Nothing is sent
 *
 * The AI must show the words it read a fact from, and Nexus looks them up in the product. When they are not there the page says so, and
 * the fact is in no "tick all". A number or a claim (waterproof, CE) that the product does not say never reaches the page. What a
 * person declares by law (dangerous goods, batteries, safety) is never asked: the page names it.
 */
import { isStillDraftListing } from '@nexus/shared/push-lock'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { checkBudget, estimateCallCostUSD } from '../ai/budget.service.js'
import { getProviderForFeature, resolveModelForFeature } from '../ai/model-resolver.service.js'
import { ask, block, contentAiProblem, DATA, languageName } from '../content/content-ai.js'
import { convertCentsToEur } from '../fx-rate.service.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import { channelCategoryField } from '../pim/mapping/category-mapping.service.js'
import { productCategoryContext } from '../pim/product-category-context.js'
import { getTaxonomyNode, searchTaxonomy, taxonomyNames } from '../taxonomy/repository.js'
import { claimsIn } from './claims.js'
import { allowedWord, canCopy, COPYABLE, CopyError, dropUntouched, inOneStep, isMeasure, isYesNo, lastChange, logCopy, mainRows, NAME, ownText, putBack, sameWords, sheetAt, shown, standing, storedAs, takenBackAlready, told, writeAtPlace, type At, type Cell, type Column, type CopyPlaceUndo, type Who } from './copy-markets.js'
import { readSpots, type Spot } from './places.js'
import { categoriesLike, type CategoryOption } from './ready.js'
import { saveEdits } from './save-edits.js'
import { factsOf, forgetTexts, type Fact } from './texts-read.js'
import { readUnits, type Unit } from './units.js'

/** What a person or a paper declares; a wrong word here is against the law, so no machine proposes one. */
const ONLY_A_PERSON = /supplier_declared|batter|hazmat|ghs|gpsr|safety|warning|complian|regulat|certif|prop_?65|cpsia|energy|epr_|warranty|garan[tz]i|medical|pesticide|legal|responsible|contains_|flammab|liquid/i
/** These are taken only when the product says them in words: a guess would mislead a buyer or a customs officer. */
const MUST_BE_SAID = /origin|herkunft|herstell|protection|protezion|schutz|norm|standard|class|level/i
/** Facts in one press, and in one question to the model. */
export const MOST_FACTS = 60, IN_ONE = 20
/** Of a long list this many words go to the AI; the others are found by name in its answer. */
const WORDS = 150
/** Of a list with many lines (Material 1 to 5) this many are asked. */
const LINES = 3

export type AiWhich = 'MUST' | 'ALL'
export interface AiChoice { which: AiWhich; /** Facts that are filled already are looked at too. */ filled: boolean; facts: number; /** Euro cents, the most it can cost; null = Nexus does not know the price of the model. */ cents: number | null }
export interface AiLook {
  product: { id: string; name: string; sku: string }
  place: { spot: string; channel: string; market: string; accountId: string; name: string; account: string; language: string }
  kind: { word: 'kind' | 'category'; id: string | null; name: string | null; /** It stands at the shop: its kind is not changed here. */ live: boolean; /** The tree of the shop is downloaded. */ tree: boolean; /** The most that finding the kind and then its facts can cost. */ cents: number | null }
  /** The list of facts of this kind is not downloaded yet: its key for the download. */
  rules: string | null
  choices: AiChoice[]
  /** What the place must have and no AI may say. */
  yours: string[]
  problem: string | null
}
export interface AiLine {
  fact: string; label: string; must: boolean; was: string; value: string; english: string | null
  /** The words of the product it was read from; null = the product does not say it, the AI only thinks so. */
  read: string | null
  note: string | null; options: Array<{ value: string; label: string }> | null; open: boolean; max: number | null
}
export interface AiKind extends CategoryOption { why: string }
export type AiAnswer = { step: 'KIND'; kinds: AiKind[]; cents: number | null } | { step: 'FACTS'; lines: AiLine[]; /** Asked, and the product does not say it. */ silent: string[]; /** They stand there as the AI would write them. */ same: number; cents: number | null }

interface Asked { column: Column; cell: Cell; must: boolean; was: string; rank: number }
interface Read { unit: Unit; id: string; root: string; spot: Spot; kindId: string | null; live: boolean; asked: Asked[]; yours: string[]; rules: string | null }
const label = (c: Column) => c.label || c.key
const words = (column: Column) => ((column as { options?: string[] }).options?.length ? (column as { options: string[] }).options : null)
const labelsOf = (column: Column) => (column as { optionLabels?: Record<string, string> }).optionLabels
/** What the place says of a field: must, better with it, or free. */
function rankOf(column: Column): number {
  const all = Object.values((column as { channels?: Record<string, { requirement?: string }> }).channels ?? {}).map((c) => c.requirement)
  return (column as { requiredBy?: string[] }).requiredBy?.length ? 0 : all.includes('bestPractice') ? 1 : all.includes('requiredIfRelevant') ? 2 : 3
}
/** One field of the family as a whole that an AI may propose. Texts have their own page; colours, sizes, prices and photos never. */
export function mayAsk(column: Column): boolean {
  const c = column as { key: string; scope?: string; hidden?: boolean; kind?: string; slot?: { index: number } }
  return canCopy(column as never) && !ownText(column) && !ONLY_A_PERSON.test(c.key) && c.scope !== 'per_variant' && !c.hidden && c.kind !== 'date' && (c.slot?.index ?? 1) <= LINES
}

async function readPlace(id: string, spotKey: string): Promise<Read> {
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [id] })]), unit = units[0], spot = spots.find((s) => s.key === spotKey || `${s.channel}:${s.market}@${s.accountId}` === spotKey)
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  if (!spot) throw new CopyError('This place is not connected any more.', 404)
  if (!COPYABLE.includes(spot.channel)) throw new CopyError('The AI fills facts for Amazon and eBay.', 400)
  const root = unit.kind === 'family' ? unit.id : id, members = unit.kind === 'family' ? [unit.id, ...unit.sizes.map((s) => s.id)] : [root]
  const [context, sheet, listings] = await Promise.all([
    productCategoryContext([root], spot.channel, spot.market, spot.accountId), sheetAt(root, spot),
    prisma.channelListing.findMany({ where: { productId: { in: members }, channel: spot.channel, marketplace: spot.market, channelConnectionId: spot.accountId, aliasKey: '' }, select: { listingStatus: true, isPublished: true, externalListingId: true } }),
  ])
  const kindId = context.byRow.get(`${root}:`)?.channelCategoryId ?? null, row = mainRows(sheet, new Set([root]))[0]
  if (!row) throw new CopyError('This product is not here any more.', 404)
  const missing = new Set(((row as { completeness?: { required?: { missing?: Array<{ key: string }> } } }).completeness?.required?.missing ?? []).map((m) => m.key))
  const yours: string[] = [], asked = sheet.columns.flatMap((column): Asked[] => {
    const cell = row.values[column.key] as Cell | undefined, must = missing.has(column.key) || rankOf(column) === 0
    if (!cell || cell.editable === false || cell.writeTarget !== 'channelListing') return []
    const was = standing(cell as never, spot.languages[0])
    if (!mayAsk(column)) { if (missing.has(column.key) && ONLY_A_PERSON.test(column.key)) yours.push(label(column)); return [] }
    return [{ column, cell, must, was: labelsOf(column)?.[was] ?? was, rank: must ? 0 : rankOf(column) }]
  })
  // The order of the sheet stays inside each group.
  asked.sort((a, b) => a.rank - b.rank)
  const rules = kindId ? sheet.meta.schemaMissing.find((k) => (k === kindId || k.endsWith(`:${kindId}`))) ?? null : null
  return { unit, id, root, spot, kindId, live: listings.some((l) => !isStillDraftListing(l)), asked, yours, rules: rules ? kindId : null }
}
const chosen = (read: Read, which: AiWhich, filled: boolean) => read.asked.filter((a) => (which === 'ALL' || a.must) && (filled || !a.was)).slice(0, MOST_FACTS)

// ── What the AI reads ────────────────────────────────────────────────────────────────────────────
interface Said { data: Record<string, unknown>; /** All of it as one text: a proof is looked up here. */ text: string }
const plainText = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
async function saidOf({ unit, root }: Read): Promise<Said> {
  const [{ facts }, product, listings] = await Promise.all([
    factsOf({ ...unit, id: root }), prisma.product.findUniqueOrThrow({ where: { id: root }, select: { name: true, description: true, bulletPoints: true, keywords: true } }),
    prisma.channelListing.findMany({ where: { productId: root, aliasKey: '' }, select: { channel: true, marketplace: true, overrideData: true, platformAttributes: true }, orderBy: { id: 'asc' } }),
  ])
  // What a person wrote for another place is known too: the material on Amazon IT helps on eBay DE.
  const elsewhere = listings.flatMap((l) => {
    const own = [...Object.entries((l.overrideData ?? {}) as Record<string, unknown>), ...Object.entries(((l.platformAttributes as { itemSpecifics?: Record<string, unknown> } | null)?.itemSpecifics ?? {}) as Record<string, unknown>)]
    const known = Object.fromEntries(own.flatMap(([key, value]) => { const v = shown(value); return v && canCopy({ key }) && !ONLY_A_PERSON.test(key) ? [[key, v.slice(0, 300)]] : [] }))
    return Object.keys(known).length ? [{ place: `${l.channel} ${l.marketplace}`, facts: known }] : []
  })
  const data = { name: product.name, ...(product.description ? { description: plainText(product.description).slice(0, 3_000) } : {}), ...(product.bulletPoints.length ? { bullets: product.bulletPoints.map((b) => b.slice(0, 500)) } : {}), ...(product.keywords.length ? { searchWords: product.keywords.slice(0, 40) } : {}), facts: facts.map((f: Fact) => `${f.label}: ${f.value}`), ...(elsewhere.length ? { otherPlaces: elsewhere } : {}) }
  const flat = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.map(flat).join('\n') : value && typeof value === 'object' ? Object.entries(value).map(([k, v]) => `${k}: ${flat(v)}`).join('\n') : String(value ?? ''))
  return { data, text: flat(data) }
}
function factPrompt(read: Read, said: Said, part: readonly Asked[], kind: string): string {
  const { spot } = read, language = languageName(spot.languages[0])
  const lines = part.map(({ column, was }, i) => {
    const c = column as Column & { channelLabel?: string; helpText?: string; unitOptions?: string[]; maxLength?: number }, options = words(column), labels = labelsOf(column)
    return { line: i + 1, field: [label(column), c.channelLabel && c.channelLabel !== label(column) ? `(${c.channelLabel})` : ''].filter(Boolean).join(' '), ...(c.helpText ? { about: c.helpText.slice(0, 160) } : {}), ...(was ? { now: was.slice(0, 200) } : {}), answer: options ? { choose: options.slice(0, WORDS).map((o) => labels?.[o] ?? o), ...(options.length > WORDS ? { more: 'the list is longer: another common word is fine' } : {}), ...((column as { mode?: string }).mode === 'open' ? { free: 'another word is fine when none of these is right' } : {}) } : isMeasure(column) ? `a number, a space, a unit${c.unitOptions?.length ? ` of ${c.unitOptions.slice(0, 20).join(', ')}` : ''}` : isYesNo(column) ? 'Yes or No' : c.kind === 'number' ? 'a number' : `a short text in ${language}${c.maxLength ? `, at most ${c.maxLength} letters` : ''}` }
  })
  return [
    `You fill in what ${spot.name} asks about one product${kind ? ` (${kind})` : ''}. ${DATA}`,
    'Use ONLY what the product says. When it does not say it, answer null for that line. Never guess a number, a material, a norm, a certificate, a protection or an origin.',
    'With a list to choose from, answer with one word of it, exactly as written.',
    `Answer with JSON: {"answers": {"1": {"value": "…", "read": "the exact words of the product that say it, copied, at most 15 words", "english": "the value in simple English"}, "2": null}}. Give "read" only when these words stand in the product.`,
    block({ product: said.data, lines }),
  ].join('\n\n')
}
const answerRoom = (facts: number) => Math.min(4_096, 300 + facts * 110)

// ── What it costs ────────────────────────────────────────────────────────────────────────────────
/** Dollars into euro cents, in tenths: a press often costs less than one cent. */
async function euro(): Promise<number | null> { return convertCentsToEur(prisma as never, 'USD', 10_000).then((c) => (c > 0 ? c / 10_000 : null)).catch(() => null) }
const centsOf = (usd: number, rate: number | null) => (rate === null || !(usd > 0) ? null : Math.ceil(usd * 1_000 * rate) / 10)
async function pricer(): Promise<{ usd: (prompt: string, answer: number) => number } | null> {
  const provider = await getProviderForFeature('listing-content').catch(() => null)
  if (!provider) return null
  const model = await resolveModelForFeature('listing-content', provider)
  return { usd: (prompt, maxOutputTokens) => estimateCallCostUSD({ prompt, maxOutputTokens, provider: provider.name, model }) }
}
const partsOf = <T,>(all: readonly T[]) => Array.from({ length: Math.ceil(all.length / IN_ONE) }, (_, i) => all.slice(i * IN_ONE, (i + 1) * IN_ONE))

export async function aiFactsLook(id: string, spotKey: string): Promise<AiLook> {
  const read = await readPlace(id, spotKey), { unit, spot } = read, [said, problem, price, rate, tree, names] = await Promise.all([
    saidOf(read), contentAiProblem('listing-content'), pricer(), euro(), read.kindId ? true : searchTaxonomy(spot.channel, spot.market, { query: 'a', assignableOnly: true, page: 1 }).then((t) => t.state !== 'missing').catch(() => false),
    read.kindId ? taxonomyNames(spot.channel, spot.market, [read.kindId]).catch(() => ({} as Record<string, string>)) : ({} as Record<string, string>),
  ])
  const kind = read.kindId ? names[read.kindId]?.split(/\s*[›>]\s*/).pop() ?? read.kindId : null
  const spend = (facts: readonly Asked[]) => (price ? partsOf(facts).reduce((n, part) => n + price.usd(factPrompt(read, said, part, kind ?? ''), answerRoom(part.length)), 0) : 0)
  // The dearest choice that is one press; the budget says no before the person presses.
  const most = spend(chosen(read, 'ALL', true)), size = unit.sizes.find((s) => s.id === read.root)
  const budget = !problem && price && most > 0 ? await checkBudget(most / Math.max(1, partsOf(chosen(read, 'ALL', true)).length), { feature: 'listing-content' }) : null
  // Without a kind nobody knows the facts yet: two short questions for the kind, then as much as twenty facts ask.
  const kindUsd = price ? price.usd(kindPrompt(read, said, []) + 'x'.repeat(4_000), 700) + price.usd(searchPrompt(read, said), 300) + price.usd(factPrompt(read, said, [], '') + 'x'.repeat(6_000), answerRoom(IN_ONE)) : 0
  return {
    product: { id: read.root, name: (unit.kind === 'family' ? unit.name : size?.name ?? unit.name).trim(), sku: unit.kind === 'family' ? unit.sku : size?.sku ?? unit.sku },
    place: { spot: spot.key, channel: spot.channel, market: spot.market, accountId: spot.accountId, name: spot.name, account: spot.account, language: languageName(spot.languages[0]) },
    kind: { word: spot.channel === 'AMAZON' ? 'kind' : 'category', id: read.kindId, name: kind, live: read.live, tree, cents: centsOf(kindUsd, rate) },
    rules: read.rules, yours: read.yours,
    choices: (['MUST', 'ALL'] as const).flatMap((which) => [false, true].map((filled) => { const facts = chosen(read, which, filled); return { which, filled, facts: facts.length, cents: facts.length ? centsOf(spend(facts), rate) : 0 } })),
    problem: problem ?? (budget && !budget.allowed ? 'The AI budget is used up. Raise it in Settings, or fill the facts by hand.' : null),
  }
}

// ── The kind ─────────────────────────────────────────────────────────────────────────────────────
function searchPrompt({ spot }: Read, said: Said): string {
  return [
    `Under which category of ${spot.name} does a shop put this product? ${DATA}`,
    `Give 3 to 6 short search words for its category, each one or two words, from the exact thing to the wider group, in ${languageName(spot.languages[0])}${spot.channel === 'AMAZON' ? ' and in English' : ''}. No brand, no colour, no size.`,
    'Answer with JSON: {"words": ["…"]}', block({ product: said.data }),
  ].join('\n\n')
}
function kindPrompt({ spot }: Read, said: Said, list: ReadonlyArray<{ id: string; path: string }>): string {
  return [
    `Choose the category of ${spot.name} for this product. ${DATA}`,
    'Choose only from the list, by its number: the one that fits exactly first, then at most two others that a careful person would also think of. When none fits, answer with an empty list.',
    'Answer with JSON: {"kinds": [{"line": 1, "why": "one short sentence in simple English"}]}', block({ product: said.data, list: list.map((l, i) => `${i + 1}. ${l.path}`) }),
  ].join('\n\n')
}
async function askKind(read: Read, said: Said, onCost: (usd: number) => void): Promise<AiKind[]> {
  const { unit, root, spot } = read, entity = { type: 'Product', id: root }
  const search = await ask('listing-content', entity, searchPrompt(read, said), 300, (o) => { const list = Array.isArray(o.words) ? o.words.flatMap((w) => (typeof w === 'string' && w.trim().length > 1 ? [w.trim().slice(0, 60)] : [])) : []; return list.length ? list.slice(0, 8) : null }, onCost)
  const like = await categoriesLike(unit, spot).catch(() => [] as CategoryOption[]), found = new Map<string, CategoryOption>(like.filter((l) => l.path).map((l) => [l.id, l]))
  for (const query of search) {
    const page = await searchTaxonomy(spot.channel, spot.market, { query, assignableOnly: true, page: 1 })
    if (page.state === 'missing') throw new CopyError(`The categories of ${spot.name} are not downloaded yet. Do it in Channels, Field mapping.`)
    for (const n of (page.items as Array<{ externalId: string; name: string; path: string }>).slice(0, 15)) if (!found.has(n.externalId) && found.size < 60) found.set(n.externalId, { id: n.externalId, name: n.name, path: n.path || n.name, like: 0, of: 0 })
  }
  const list = [...found.values()]
  if (!list.length) return []
  return ask('listing-content', entity, kindPrompt(read, said, list), 700, (o) => {
    if (!Array.isArray(o.kinds)) return null
    const seen = new Set<string>()
    return o.kinds.flatMap((k): AiKind[] => { const at = k as { line?: unknown; why?: unknown } | null, one = list[Number(at?.line) - 1]; if (!one || seen.has(one.id)) return []; seen.add(one.id); return [{ ...one, why: typeof at?.why === 'string' ? at.why.trim().slice(0, 200) : '' }] }).slice(0, 3)
  }, onCost)
}

// ── The facts ────────────────────────────────────────────────────────────────────────────────────
const fold = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const numbersIn = (t: string) => (t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.').replace(/\.0+$/, ''))
/** Do these words stand in the product? */
export const standsIn = (said: string, quote: string) => { const q = fold(quote); return q.length > 1 && ` ${fold(said)} `.includes(` ${q} `) }

/** One answer of the AI as a line a person can judge; null = it is no answer, or one that nobody may see. */
export function lineOf({ column, must, was }: Asked, answer: unknown, said: string): AiLine | 'SAME' | null {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { value?: unknown; read?: unknown; english?: unknown }, options = words(column), labels = labelsOf(column), max = (column as { maxLength?: number }).maxLength ?? null
  let value = (typeof a.value === 'string' ? a.value : typeof a.value === 'number' || typeof a.value === 'boolean' ? String(a.value) : '').replace(/\s+/g, ' ').trim(), note: string | null = null
  if (!value || /^(?:null|n\/?a|none|unknown|-)$/i.test(value)) return null
  const quote = typeof a.read === 'string' ? a.read.replace(/\s+/g, ' ').trim() : '', read = quote && standsIn(said, quote) ? quote.slice(0, 160) : null, open = !options || (column as { mode?: string }).mode === 'open'
  if (isYesNo(column)) { value = /^(?:yes|true|ja|s[iì]|oui)$/i.test(value) ? 'Yes' : /^(?:no|false|nein|non)$/i.test(value) ? 'No' : ''; if (!value || !read) return null }
  if (MUST_BE_SAID.test(`${column.key} ${label(column)}`) && !read) return null
  if (isMeasure(column)) {
    const [, n, unit] = /^(-?\d+(?:[.,]\d+)?)\s*(\S.*)$/.exec(value) ?? [], units = (column as { unitOptions?: string[] }).unitOptions
    value = n ? `${n.replace(',', '.')} ${units?.find((u) => sameWords(u, unit)) ?? unit}` : ''
    if (!value || !storedAs(column, value, null)) return null
  }
  if ((column as { kind?: string }).kind === 'number' && !options && !isMeasure(column) && !/^-?\d+(?:[.,]\d+)?$/.test(value)) return null
  // A number the product does not say never reaches the page; a claim (waterproof, CE) only together with the words that make it.
  const known = new Set(numbersIn(said))
  if (numbersIn(value).some((n) => !known.has(n)) || (!read && claimsIn(value, said).length)) return null
  if (options) {
    const word = allowedWord(value, options, labels)
    if (word) value = word
    else if (!open) { note = `The AI says “${value.slice(0, 80)}”. That is not in the list: pick one`; value = '' }
  } else if (max && value.length > max) note = `Too long: ${value.length} of ${max} letters`
  if (value && was && (sameWords(value, was) || sameWords(labels?.[value] ?? value, was))) return 'SAME'
  const english = typeof a.english === 'string' ? a.english.replace(/\s+/g, ' ').trim().slice(0, 200) : '', shownAs = labels?.[value] ?? value
  return { fact: column.key, label: label(column), must, was, value, english: english && !sameWords(english, shownAs) && !NAME.test(column.key) ? english : null, read, note, options: options && !open ? [...new Set([value, ...options.slice(0, 500)])].filter(Boolean).map((o) => ({ value: o, label: labels?.[o] ?? o })) : isYesNo(column) ? ['Yes', 'No'].map((o) => ({ value: o, label: o })) : null, open: open && !isYesNo(column), max }
}
/** One press. It costs money: the door answers a resend with the first answer (`command-idempotency.ts`). */
export async function aiFactsAsk(id: string, spotKey: string, want: { which: AiWhich; filled: boolean }): Promise<AiAnswer> {
  try { return await askNow(id, spotKey, want) } catch (error) {
    // An AI that did not answer ends the press. A 502 would make the page ask again by itself, and pay again (`lib/command-key.ts` of the web).
    const { statusCode, message } = error as { statusCode?: number; message: string }
    throw statusCode === 502 ? new CopyError(message) : error
  }
}
async function askNow(id: string, spotKey: string, want: { which: AiWhich; filled: boolean }): Promise<AiAnswer> {
  const read = await readPlace(id, spotKey), said = await saidOf(read), rate = await euro()
  let usd = 0
  const cost = (n: number) => { usd += n }
  if (!read.kindId) {
    if (read.live) throw new CopyError(`This product stands at ${read.spot.name} already. Choose its kind in the sheet.`)
    const kinds = await askKind(read, said, cost)
    return { step: 'KIND', kinds, cents: centsOf(usd, rate) }
  }
  const facts = chosen(read, want.which, want.filled), names = await taxonomyNames(read.spot.channel, read.spot.market, [read.kindId]).catch(() => ({} as Record<string, string>))
  if (!facts.length) throw new CopyError('There is nothing to look for. All these facts are filled.')
  const lines: AiLine[] = [], silent: string[] = []
  let same = 0, answered = 0
  for (const part of partsOf(facts)) {
    let answers: Record<string, unknown>
    try { answers = await ask('listing-content', { type: 'Product', id: read.root }, factPrompt(read, said, part, names[read.kindId] ?? read.kindId), answerRoom(part.length), (o) => (o.answers && typeof o.answers === 'object' ? (o.answers as Record<string, unknown>) : null), cost) } catch (error) {
      // The parts before this one are paid for: the person gets them.
      if (!answered) throw error
      silent.push(...part.map((a) => label(a.column))); continue
    }
    answered++
    part.forEach((a, i) => { const line = lineOf(a, answers[String(i + 1)], said.text); if (line === 'SAME') same++; else if (line) lines.push(line); else if (!a.was) silent.push(label(a.column)) })
  }
  return { step: 'FACTS', lines, silent, same, cents: centsOf(usd, rate) }
}

// ── What a person said yes to ────────────────────────────────────────────────────────────────────
export interface AiFactWrite { fact: string; value: string; was: string }
interface KindUndo extends At { drafts: string[]; at: Record<string, string>; field: string; ids: string[]; wrote: string }
/** `chain`: the listings before and after this step. When it goes back whole, they are what the step before it left. */
interface FactsUndo extends CopyPlaceUndo { chain: { before: Record<string, string>; after: Record<string, string> } }
const listingsAt = async (read: Pick<Read, 'unit' | 'root'>, at: At) => (await prisma.channelListing.findMany({ where: { productId: { in: read.unit.kind === 'family' ? [read.unit.id, ...read.unit.sizes.map((s) => s.id)] : [read.root] }, channel: at.channel, marketplace: at.market, channelConnectionId: at.accountId, aliasKey: '' }, select: { id: true } })).map((l) => l.id)
const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

/** The kind a person chose goes into the draft of this place. On Amazon a product has one kind for all its markets, as in Make ready. */
export async function aiKindSave(id: string, spotKey: string, kindId: string, actor: Who): Promise<{ undo: string }> {
  const { root, spot } = await readPlace(id, spotKey), field = channelCategoryField(spot.channel)!
  // Only a category of the downloaded tree in which a product may stand.
  const { node } = await getTaxonomyNode(spot.channel, spot.market, kindId).catch(told)
  if (!node.assignable) throw new CopyError(`“${node.name}” of ${spot.name} is a group. Choose one inside it.`, 400)
  return inOneStep(root, spot, async () => {
    const now = await readPlace(id, spotKey)
    if (now.kindId) throw new CopyError('Somebody chose one while you looked. Look again.')
    if (now.live) throw new CopyError(`This product stands at ${spot.name} already. Choose its kind in the sheet.`)
    const members = await ensureDraftListingsInTransaction({ channel: spot.channel, market: spot.market, accountId: spot.accountId, productIds: [root], family: true }), drafts = members.filter((m) => m.created).map((m) => m.id)
    // Only where none stands: a size with a kind of its own keeps it.
    const ids = spot.channel === 'AMAZON' ? (await prisma.product.findMany({ where: { id: { in: [root, ...(now.unit.kind === 'family' ? now.unit.sizes.map((s) => s.id) : [])] }, OR: [{ productType: null }, { productType: '' }] }, select: { id: true }, orderBy: { id: 'asc' } })).map((p) => p.id) : [root]
    await writeKind(spot, field, ids, kindId, actor)
    const undo: KindUndo = { channel: spot.channel, market: spot.market, accountId: spot.accountId, drafts, at: await lastChange(drafts), field, ids, wrote: kindId }
    return { undo: (await logCopy(root, actor, [undo], 1, { reason: 'ai-facts', part: 'KIND', undo })).id }
  }).catch(told).finally(forgetTexts)
}
async function writeKind(at: At, field: string, ids: readonly string[], value: string | null, actor: Who) {
  if (!ids.length) return
  const own = at.channel !== 'AMAZON'
  const answer = await saveEdits({ changes: ids.map((id) => (own ? { id, field: `attr_${field}`, value, target: 'channel' as const, intent: value === null ? 'reset' as const : 'set' as const } : { id, field: 'productType', value })) as never, ...(own ? { marketplaceContexts: [{ channel: at.channel, marketplace: at.market, accountId: at.accountId } as never] } : {}) }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, queueOutbound: false, logger })
  if (answer.errors?.length) throw new CopyError(answer.errors[0].error)
}

/** The facts a person ticked go into the listing of this place, all or none. */
export async function aiFactsSave(id: string, spotKey: string, writes: readonly AiFactWrite[], actor: Who): Promise<{ saved: number; undo: string }> {
  if (!writes.length || writes.length > MOST_FACTS || writes.some((w) => !w.fact || !w.value.trim())) throw new CopyError('Tick at least one fact.', 400)
  if (new Set(writes.map((w) => w.fact)).size !== writes.length) throw new CopyError('One fact is there twice. Look again.', 400)
  const { unit, root, spot, asked } = await readPlace(id, spotKey), may = new Set(asked.map((a) => a.column.key))
  if (writes.some((w) => !may.has(w.fact))) throw new CopyError('One of these facts is not for the AI. Look again.', 400)
  return inOneStep(root, spot, async () => {
    const before = await lastChange(await listingsAt({ unit, root }, spot)), place = await writeAtPlace(unit, id, spot, writes.map((w) => ({ ...w, productIds: [root] })), actor)
    const undo: FactsUndo = { ...place, chain: { before, after: await lastChange(Object.keys(before)) } }
    return { saved: writes.length, undo: (await logCopy(root, actor, [undo], writes.length, { reason: 'ai-facts', part: 'FACTS', undo })).id }
  }).catch(told).finally(forgetTexts)
}

/** Takes back what one window saved, the newest first. What somebody wrote there since is theirs: it stays, and it is counted. */
export async function aiFactsUndo(ids: readonly string[], actor: Who): Promise<{ back: number; kept: number }> {
  const wanted = [...new Set(ids)], sum = { back: 0, kept: 0 }
  const lines = wanted.length && wanted.length <= 20 ? (await prisma.auditLog.findMany({ where: { id: { in: wanted }, entityType: 'Product' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })).flatMap((l) => { const about = l.metadata as { reason?: string; part?: string; undo?: FactsUndo | KindUndo } | null; return about?.reason === 'ai-facts' && about.undo ? [{ id: l.id, root: l.entityId, part: about.part, undo: about.undo }] : [] }) : []
  if (!lines.length || lines.length !== wanted.length) throw new CopyError('This cannot be taken back.', 404)
  const spots = await readSpots(true), moved = new Map<string, string>()
  let already = 0
  for (const line of lines) {
    const spot = spots.find((s) => s.channel === line.undo.channel && s.market === line.undo.market && s.accountId === line.undo.accountId)
    if (!spot) throw new CopyError('This place is not connected any more.')
    const one = await inOneStep(line.root, line.undo, async () => {
      if (await takenBackAlready(line.root, line.id)) return null
      const done = line.part === 'KIND' ? await kindBack(line.root, withMoves(line.undo as KindUndo, moved), actor) : await factsBack(line.root, line.undo as FactsUndo, spot, actor, moved)
      await logCopy(line.root, actor, [line.undo], done.back, { reason: 'ai-facts-undo', of: line.id })
      return done
    }).catch(told)
    if (one) { sum.back += one.back; sum.kept += one.kept } else already++
  }
  forgetTexts()
  if (already === lines.length) throw new CopyError('It is taken back already.', 410)
  return sum
}
/** Facts and kind of one window go back together: the draft that was made for them is then as untouched as before the facts. */
const withMoves = (undo: KindUndo, moved: ReadonlyMap<string, string>): KindUndo => ({ ...undo, at: Object.fromEntries(Object.entries(undo.at).map(([id, at]) => [id, moved.get(`${id} ${at}`) ?? at])) })
async function factsBack(root: string, undo: FactsUndo, spot: Spot, actor: Who, moved: Map<string, string>): Promise<{ back: number; kept: number }> {
  const ids = Object.keys(undo.chain.after), whole = same(await lastChange(ids), undo.chain.after), done = await putBack(root, undo, spot, actor)
  if (whole && !done.kept) for (const [id, at] of Object.entries(await lastChange(ids))) moved.set(`${id} ${undo.chain.before[id]}`, at)
  return done
}
async function kindBack(root: string, undo: KindUndo, actor: Who): Promise<{ back: number; kept: number }> {
  const gone = await dropUntouched(undo.drafts, undo.at)
  if (undo.channel === 'AMAZON') {
    const mine = (await prisma.product.findMany({ where: { id: { in: undo.ids }, productType: undo.wrote, deletedAt: null }, select: { id: true } })).map((p) => p.id)
    await writeKind(undo, undo.field, mine, null, actor)
    return mine.length ? { back: 1, kept: 0 } : { back: 0, kept: 1 }
  }
  if (gone) return { back: 1, kept: 0 }
  const now = await prisma.channelListing.findFirst({ where: { productId: root, channel: undo.channel, marketplace: undo.market, channelConnectionId: undo.accountId, aliasKey: '' }, select: { platformAttributes: true, listingStatus: true, isPublished: true, externalListingId: true } })
  if (!now || !isStillDraftListing(now) || String((now.platformAttributes as Record<string, unknown> | null)?.[undo.field] ?? '') !== undo.wrote) return { back: 0, kept: 1 }
  await writeKind(undo, undo.field, [root], null, actor)
  return { back: 1, kept: 0 }
}
