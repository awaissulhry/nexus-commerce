/**
 * "Needs attention" — the readiness problems of a product, grouped by CAUSE. Pure, tested.
 *
 * The page listed every place twice (a table of places × languages, then the same places again with a list of field
 * names) and never said what to do. One cause is now one line: what is wrong in plain words, where, how many products,
 * and the ONE place that repairs it. Nothing is computed here: the entries are the readiness index's own (the same read
 * as the dots), and "stops publishing" is the server's own `blocks`.
 */
import { fieldNameFromKey } from '@nexus/shared/sheet-names'

import { channelLabel } from '@/app/listings/_readiness/marketChips'
import { studioRowId } from '../sheet/channel/types'
import { languageLabel } from '../scopes'
import type { ReadinessMatrixEntry } from '../types'

type Missing = ReadinessMatrixEntry['missing'][number] & { rule?: string }

/** Which page repairs it. `none` = nothing to repair (a fact about a live listing). */
export type ProblemFix = 'sheet' | 'variants' | 'none'

export interface ProblemPlace {
  key: string
  label: string
  language: string
  products: number
  /** The first row and field it is about: where the link lands. */
  href: string
}

export interface Problem {
  id: string
  /** The server says that this stops a publish. */
  blocks: boolean
  title: string
  /** Why, or what to do, in one sentence. */
  text: string
  /** The fields it is about, when it is about more than one. */
  fields: string[]
  products: number
  places: ProblemPlace[]
  fix: ProblemFix
}

const LOCKED = /cannot be edited on an existing Amazon listing/i
const UNTRANSLATED = /is not translated|content is missing; showing|Showing it fallback/i
const REVIEW = /^Review the .+ before publishing/i
const EMPTY = /is required by |^Required and empty$|^Required by the category schema/i
const NO_RULES = /^Requirements for .+ are unavailable|requirement validation is unavailable|^Product type is not set|not downloaded yet/i

/** `bulletPoints` → `Bullet points`; a name with words in it is already one. */
export const fieldWords = (label: string): string => (/\s/.test(label) ? label : fieldNameFromKey(label))

/** The server's sentence for a person: no field key at its start, no "schema", one full stop. */
function sentence(m: Missing): string {
  const text = m.reason.replace(/^[a-z]+(?:_[a-z]+)+\b/, () => fieldWords(m.label)).replace(/\bcategory schema\b/g, 'rules of the category').trim()
  const first = text.charAt(0).toUpperCase() + text.slice(1)
  return /[.!?]$/.test(first) ? first : `${first}.`
}

/** What a line is made of: everything its entries say, so that the words can count ("in 5 languages", "200 on Amazon"). */
interface Said { languages: string[]; attributes: string[]; limits: string[]; fields: number }
interface Cause { id: string; fix: ProblemFix; title: (said: Said) => string; text: (said: Said) => string; fields?: boolean; perLanguage?: boolean }

const list = (words: readonly string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`

/** What kind of problem one entry is. Two entries with one `id` are one line on the page. */
function causeOf(m: Missing, entry: ReadinessMatrixEntry): Cause {
  const label = fieldWords(m.label)
  if (LOCKED.test(m.reason)) return { id: 'locked', fix: 'none', fields: true, title: () => 'Amazon keeps some fields of a live listing',
    text: () => 'You can write them here as a draft, but Amazon does not take a change of them. This does not stop a publish of the other fields.' }
  if (m.kind === 'language-fallback' || UNTRANSLATED.test(m.reason)) return { id: 'translation', fix: 'sheet', fields: true, perLanguage: true,
    title: s => s.languages.length === 1 ? `No ${s.languages[0]} text yet` : `Texts are missing in ${s.languages.length} languages`,
    text: () => 'Another language is shown in their place. Write the texts, or let AI make drafts.' }
  if (REVIEW.test(m.reason)) return { id: 'review', fix: 'sheet', fields: true, perLanguage: true,
    title: s => `${list(s.languages)} texts wait for your check`, text: () => 'They are drafts. Read them, then accept or change them.' }
  if (m.kind === 'theme-unset') return { id: 'theme-unset', fix: 'variants', title: () => 'No variation theme fits',
    text: () => 'Nexus found no theme that fits how this product varies. Choose one in Variants.' }
  if (m.kind === 'attribute-unbound') return { id: 'attribute-unbound', fix: 'variants',
    title: s => `${list(s.attributes)} ${s.attributes.length === 1 ? 'has' : 'have'} no field on the channel yet`, text: () => 'Open Variants and choose the field of the channel.' }
  if (m.kind === 'collision') return { id: 'collision', fix: 'variants', title: () => 'Some variants look the same there', text: () => sentence(m) }
  // The rule of the channel ("Category is required") and the reason behind it ("no category is chosen") are one fault.
  if (m.kind === 'category-unset' || (m.requiredEmpty && m.field === 'categoryId')) return { id: 'category', fix: 'sheet', title: () => 'No category is chosen',
    text: () => 'Choose one in Categories. The rules of the channel come with it.' }
  if (m.kind === 'rules-missing' || NO_RULES.test(m.reason)) return { id: 'rules', fix: 'sheet', title: () => 'The channel’s rules are not known',
    text: () => 'Nexus cannot check these places until it has the rules. Open the place and choose Download rules.' }
  if (TOO_LONG.test(m.reason)) return { id: `long:${m.field}`, fix: 'sheet', title: () => `${label} is too long`, text: s => `The most is ${list(s.limits)}.` }
  if (m.requiredEmpty || EMPTY.test(m.reason)) return { id: `${EMPTY_CAUSE}${m.field}`, fix: 'sheet', title: () => `${label} is empty`, text: () => 'The channel needs it.' }
  // A refused value (wrong check digit, a choice the channel does not know) keeps its own sentence: it says what is wrong.
  return { id: `value:${m.field}:${m.rule ?? m.reason}`, fix: 'sheet', title: () => `${label} is not right`, text: () => sentence(m) }
}
const TOO_LONG = /exceeds the ([\d.,]+)[- ]character limit/i
const EMPTY_CAUSE = 'empty:'
/** From here on the empty fields are one line with their names: thirty lines "X is empty" are not a list to work on. */
const EMPTY_LINES = 5

/** The studio at the exact row and field of one place. Bare path: the app's Link adds the business. */
export function placeHref(pageProductId: string, entry: Pick<ReadinessMatrixEntry, 'channel' | 'market' | 'accountId' | 'aliasId' | 'language'>, at: { productId: string; field: string }, fix: ProblemFix): string {
  const query = new URLSearchParams()
  if (entry.channel) {
    query.set('scope', entry.channel)
    if (entry.market) query.set('market', entry.market)
    if (entry.accountId) query.set('account', entry.accountId)
  }
  query.set('locale', entry.language)
  if (fix === 'variants') query.set('tab', 'variants')
  else {
    query.set('rec', entry.channel ? studioRowId(entry.aliasId, at.productId) : at.productId)
    if (at.field) query.set('cell', at.field)
  }
  return `/products/${encodeURIComponent(pageProductId)}/edit/studio?${query}`
}

/** `eBay · IT · Rivano · Outlet` stays the server's label; a store's `GLOBAL` is not a word. */
export const placeWords = (entry: Pick<ReadinessMatrixEntry, 'label' | 'channel'>): string =>
  entry.channel ? entry.label.replace(/\s*·\s*GLOBAL\b/, '') || channelLabel(entry.channel) : 'Shared product'

/** Nothing is listed there: a fact, not a problem. */
export const isNotListed = (entry: Pick<ReadinessMatrixEntry, 'state' | 'channel'>): boolean => entry.state === 'absent' && !!entry.channel

interface Group { cause: Cause; blocks: boolean; here: boolean; fields: Set<string>; products: Set<string>; languages: Set<string>; attributes: Set<string>; limits: Map<string, string>; places: Map<string, ProblemPlace & { ids: Set<string> }> }

/**
 * One line per cause: what stops a publish first, then what is about the place on the screen (`here`), then the most
 * products.
 */
export function groupProblems(entries: readonly ReadinessMatrixEntry[], pageProductId: string, here: (entry: ReadinessMatrixEntry) => boolean = () => false): Problem[] {
  const listed = entries.filter(entry => !isNotListed(entry))
  const languagesOf = new Map<string, number>()
  for (const entry of listed) languagesOf.set(entry.coordinateKey, (languagesOf.get(entry.coordinateKey) ?? 0) + 1)
  const emptyFields = new Set(listed.flatMap(entry => (entry.missing as Missing[]).filter(m => causeOf(m, entry).id.startsWith(EMPTY_CAUSE)).map(m => m.field)))
  const byCause = new Map<string, Group>()
  for (const entry of listed) {
    for (const m of entry.missing as Missing[]) {
      let cause = causeOf(m, entry)
      if (emptyFields.size > EMPTY_LINES && cause.id.startsWith(EMPTY_CAUSE)) cause = { id: EMPTY_CAUSE, fix: 'sheet', fields: true, title: s => `${s.fields} fields are empty`, text: () => 'The channels need them.' }
      const group = byCause.get(cause.id) ?? { cause, blocks: false, here: false, fields: new Set(), products: new Set(), languages: new Set(), attributes: new Set(), limits: new Map(), places: new Map() }
      // One way in per place; a fault about a language has one per language.
      const label = placeWords(entry), key = cause.perLanguage ? `${entry.coordinateKey}:${entry.language}` : entry.coordinateKey
      group.blocks ||= m.blocks === true
      group.here ||= here(entry)
      if (m.field) group.fields.add(fieldWords(m.label))
      group.products.add(m.productId)
      group.languages.add(languageLabel(entry.language))
      if (m.kind === 'attribute-unbound') group.attributes.add(m.reason.split(/ on |:/)[0].trim())
      const limit = m.reason.match(TOO_LONG)?.[1]
      if (limit) group.limits.set(entry.channel ? channelLabel(entry.channel) : '', limit)
      const place = group.places.get(key) ?? { key, language: entry.language, products: 0, href: placeHref(pageProductId, entry, m, cause.fix), ids: new Set<string>(),
        // A place with several languages says which one, when the fault is about a language.
        label: cause.perLanguage && (languagesOf.get(entry.coordinateKey) ?? 0) > 1 ? `${label} · ${languageLabel(entry.language)}` : label }
      place.ids.add(m.productId); place.products = place.ids.size
      group.places.set(key, place); byCause.set(cause.id, group)
    }
  }
  return [...byCause.entries()].map(([id, g]) => {
    const said: Said = { fields: g.fields.size, languages: [...g.languages].sort(), attributes: [...g.attributes].sort(),
      limits: [...g.limits].map(([channel, limit], i) => `${limit}${i === 0 ? ' characters' : ''}${channel ? ` on ${channel}` : ''}`) }
    return { here: g.here, problem: {
      id, blocks: g.blocks, title: g.cause.title(said), text: g.cause.text(said), fix: g.cause.fix, fields: g.cause.fields ? [...g.fields].sort((a, b) => a.localeCompare(b)) : [],
      products: g.products.size, places: [...g.places.values()].map(({ ids: _ids, ...place }) => place),
    } satisfies Problem }
  }).sort((a, b) => Number(b.problem.blocks) - Number(a.problem.blocks) || Number(a.problem.fix === 'none') - Number(b.problem.fix === 'none') || Number(b.here) - Number(a.here)
    || b.problem.products - a.problem.products || a.problem.title.localeCompare(b.problem.title)).map(row => row.problem)
}

/** `3 problems stop a publish · 4 more to look at` — the one line above the list. */
export function problemsSummary(problems: readonly Problem[]): string {
  const stops = problems.filter(p => p.blocks).length, other = problems.length - stops
  if (!problems.length) return 'Nothing needs your attention: every place where this product is listed is ready.'
  const first = stops ? `${stops} ${stops === 1 ? 'problem stops' : 'problems stop'} a publish` : 'Nothing stops a publish'
  return other ? `${first} · ${other} ${stops ? 'more ' : ''}to look at` : `${first}.`
}

/** `1 product` · `12 products` */
export const productsWords = (n: number): string => `${n} ${n === 1 ? 'product' : 'products'}`
