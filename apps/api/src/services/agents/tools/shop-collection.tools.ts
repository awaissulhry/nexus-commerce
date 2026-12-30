/**
 * Round 37 — the collections of the Shopify store, read live and changed live (services/shopify/collections.service.ts; Nexus keeps nothing of them).
 *
 *   shop-collections      the list, or one collection with its products, its other languages and where it is used
 *   set-shop-collection   create, change, add-products, remove-products, arrange, publish, unpublish, delete, put-back
 *
 * A buyer sees a change at once, so a person decides every action, whatever the business's switch says (person-locks.ts). Only unpublish follows the
 * switch: it takes something away from buyers, and publish brings it back.
 *
 * Each action works out the parts that shall stand there (`Parts`), shows them from → to, writes exactly these, and reads them back. What the store
 * says then is the answer, never what was asked. put-back is the undo: the request names the recorded change, and the old values come from the
 * record (undo-record.ts), so a request written by hand can bring in nothing of its own.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { languageName } from '@nexus/shared/message-language'
import { basisOf } from '../../automation/row-basis.js'
import {
  MAX_ARRANGED, RULE_FIELDS, RULE_IS, SORTS, SORT_NAMES, ShopNotRead, WORD_KEYS, channelsNamed, collectionProducts, collectionsTitled, countForRules, deleteCollection, differences, findCollection, htmlOf, linksOf,
  jobPace, listCollections, madeOf, makeCollection, money, namedProducts, notRead, plainRules, plannedFor, productOrder, productsByHand, readCollection, readCollections, readParts, salesChannels, skusOf, sortName, sortWords, takesByHand,
  pieces, together, usedIn, wantedOrder, wordsIn, wordsOf, writeParts,
  type NamedProducts, type Parts, type Rules, type SalesChannel, type ShopCollection, type SortName, type Store, type StoreProduct, type WordKey, type Words, type Written,
} from '../../shopify/collections.service.js'
import { shopFacts, shopGid, shopHeld, shopLacks, shopNumber, theShop } from '../../shopify/shop-door.js'
import { personLockOf } from '../person-locks.js'
import { leakIn } from './leak-check.js'
import { staleRefusal } from './stale-preview.js'
import { recordedUndo } from './undo-record.js'
import type { AgentTool, PlanEntityKey, ToolChange, ToolContext, ToolResult } from '../tool-types.js'

const NOTHING = 'Nothing was changed.'
const no = (why: string) => ({ no: `${why.replace(/[.\s]+$/, '')}. ${NOTHING}` })
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const listed = (items: readonly string[], cap = 10) => (items.length > cap ? `${items.slice(0, cap).join(', ')} and ${items.length - cap} more` : items.join(', '))
const and = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

// ── The store ───────────────────────────────────────────────────────────────────────────────────────────────────

interface Shop extends Store { name: string; domain: string; timezone: string; language: string; languages: string[]; channels: SalesChannel[] }
async function openShop(accountId?: string | null): Promise<Shop | { error: string }> {
  const which = await theShop(accountId)
  if ('error' in which) return which
  const facts = await shopFacts(which.accountId).catch((error) => { throw notRead(error) })
  return { ...facts, name: which.name, channels: await salesChannels(facts) }
}
const addressOf = (shop: Shop, c: Pick<ShopCollection, 'handle'>) => `https://${shop.domain}/collections/${c.handle}`
const channelName = (shop: Shop, id: string) => shop.channels.find((c) => c.id === id)?.name ?? null
/** The sales channels of the store on which it stands; a price list for a market or a company is not one of them. */
const placesOf = (shop: Shop, c: ShopCollection) => c.channels.flatMap((p) => { const name = channelName(shop, p.id); return name ? [{ id: p.id, name, ...(p.from ? { from: p.from } : {}) }] : [] })
const dayIn = (shop: Shop, at: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: shop.timezone }).format(new Date(at))
const placeWords = (shop: Shop, places: ReadonlyArray<{ name: string; from?: string }>) => places.map((p) => (plannedFor(p) ? `${p.name} (from ${dayIn(shop, plannedFor(p)!)}, time of the store)` : p.name))
const seenWords = (shop: Shop, c: ShopCollection) => { const on = placesOf(shop, c).filter((p) => !plannedFor(p)); return on.length ? `Buyers see it at once on ${and(on.map((p) => p.name))}` : 'Buyers do not see this collection now: it is on no sales channel' }

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────

const IS_WORDS: Record<string, string> = {
  is: 'is', 'is-not': 'is not', contains: 'contains', 'contains-not': 'does not contain', 'starts-with': 'starts with', 'ends-with': 'ends with', 'more-than': 'is more than', 'less-than': 'is less than',
}
const ruleWords = (rules: Rules, currency: string) => rules.list.map((r) => `${r.field} ${IS_WORDS[r.is] ?? r.is} ${r.field === 'price' ? `${money(r.value)} ${currency}` : `“${r.value}”`}`).join(rules.match === 'all' ? ' and ' : ' or ')
/** How the products come in, in one line. */
function comesFrom(shop: Shop, c: ShopCollection): string {
  const plain = plainRules(c)
  if (plain) return ruleWords(plain, shop.currency)
  const parts = c.sources.flatMap((s) => [
    ...(s.kind === 'collections' ? [`the products of ${and(s.from.map((t) => `“${t}”`))}`] : s.kind === 'app' ? [`an app or a source that Nexus cannot change (${s.from.join(', ') || 'no name'})`] : []),
    ...(s.byHand ? ['products chosen by hand'] : []),
    ...(s.kind === 'own' && s.conditions.length ? [s.conditions.map((one) => (one.rules ? ruleWords({ match: one.each === 'ANY' ? 'any' : 'all', list: one.rules }, shop.currency) : `a rule about the ${one.kind}`)).join(s.match === 'ANY' ? ' or ' : ' and ')] : []),
    ...(s.leavesOut ? ['some products are kept out'] : []),
  ])
  return parts.join('; ') || (madeOf(c) === 'by hand' ? 'products chosen by hand' : 'Shopify did not say how')
}
const WORD_LABEL: Record<WordKey, string> = { title: 'Title', text: 'Text', seoTitle: 'Title in search engines', seoText: 'Text in search engines' }
const labelIn = (key: WordKey, language: string) => `${WORD_LABEL[key]} in ${languageName(language)}`
const productName = (p: { title: string; sku?: string | null }) => (p.sku ? `${p.sku} (${p.title})` : p.title)

/** "qui → https://…; la guida → /pages/guida": every one, because a person must see where a buyer is led. */
const linkWords = (html: string | null | undefined) => linksOf(html).map((l) => `${l.words} → ${l.to}`).join('; ')
type Changes = Record<string, { from: string | null; to: string | null }>
/** What a person reads, from → to, for the parts of a change. Products and their order are told by the action itself. */
function changesOf(shop: Shop, now: Parts, to: Parts, c?: ShopCollection): Changes {
  const out: Changes = {}
  const put = (label: string, from: string | null | undefined, next: string | null | undefined) => { if (from || next) out[label] = { from: from || null, to: next || null } }
  if (to.title !== undefined) put('Title', now.title, to.title)
  /** What a buyer reads, where each link leads, and whether only the look is another. */
  const putText = (where: string, from: string | null | undefined, next: string | null | undefined) => {
    const [was, is] = [wordsOf(from), wordsOf(next)], [ledTo, leadsTo] = [linkWords(from), linkWords(next)]
    if (was !== is) put(`Text${where}`, was, is)
    if (ledTo !== leadsTo) put(`Links in the text${where}`, ledTo, leadsTo)
    if (was === is && ledTo === leadsTo && is) put(`Look of the text${where}`, 'as it is now', 'other paragraphs, headings, lists or bold words; the words stay')
  }
  if (to.html !== undefined) putText('', now.html, to.html)
  if (to.seoTitle !== undefined) put(WORD_LABEL.seoTitle, now.seoTitle, to.seoTitle)
  if (to.seoText !== undefined) put(WORD_LABEL.seoText, now.seoText, to.seoText)
  if (to.rules) put('Products by rules', now.rules && ruleWords(now.rules, shop.currency), ruleWords(to.rules, shop.currency))
  if (to.sort !== undefined) put('Products sorted by', now.sort && sortWords(now.sort), sortWords(to.sort))
  for (const [language, words] of Object.entries(to.words ?? {})) for (const [key, value] of Object.entries(words) as Array<[WordKey, string | null]>) {
    if (key === 'text') putText(` in ${languageName(language)}`, now.words?.[language]?.text, value)
    else put(labelIn(key, language), now.words?.[language]?.[key], value)
  }
  if (to.channels) {
    const was = c ? placesOf(shop, c) : []
    const is = [...was.filter((p) => !(p.id in to.channels!)), ...Object.entries(to.channels).filter(([, p]) => p.on).map(([id, p]) => ({ id, ...p }))]
    put('Sales channels', placeWords(shop, was).join(', ') || 'none', placeWords(shop, is).join(', ') || 'none')
  }
  return out
}
const PART_WORDS: Record<keyof Parts, string> = {
  title: 'title', html: 'text', seoTitle: 'title in search engines', seoText: 'text in search engines', sort: 'how the products are sorted', rules: 'rules', hand: 'products', sequence: 'order of the products', channels: 'sales channels', words: 'words in other languages',
}
/** Always in the same order: a record comes back from the database with its keys in another one. */
const partsWords = (keys: ReadonlyArray<keyof Parts>) => and((Object.keys(PART_WORDS) as Array<keyof Parts>).filter((k) => keys.includes(k)).map((k) => PART_WORDS[k]))
const pick = (parts: Parts, keys: ReadonlyArray<keyof Parts>): Parts => Object.fromEntries(keys.filter((k) => parts[k] !== undefined).map((k) => [k, parts[k]]))

// ── What a run leaves behind, and its undo ──────────────────────────────────────────────────────────────────────

/**
 * `there`: is the collection in the store? `parts`: only what the change touched. `unsure`: of these parts nobody knew at the end whether the store took
 * them; both ways are as the change left it. `title`: made, but Shopify did not say its number. `cannot`: why Nexus cannot make a deleted one again.
 */
interface Stored { accountId: string; id: string | null; there: boolean; parts: Parts; unsure?: Parts; title?: string; cannot?: string }

interface Work { preview: Record<string, unknown>; run: () => Promise<ToolResult> }
type Planned = Work | { no: string }
const idOf = (c: Pick<ShopCollection, 'id' | 'title'> | null, title?: string) => ({ id: c ? shopNumber(c.id) : null, title: c?.title ?? title ?? '' })

const howMany = (c: ShopCollection) => (c.products === null ? 'Shopify did not say how many products' : `${c.atLeast ? 'at least ' : ''}${count(c.products, 'product')}`)
/** What the store says after a run, for the person who asked. */
async function readBack(shop: Shop, id: string) {
  const c = await readCollection(shop, id)
  if (!c) return null
  return { c, data: { collectionId: shopNumber(c.id), title: c.title, address: addressOf(shop, c), products: c.products, sortedBy: sortWords(c.sort), seenOn: placeWords(shop, placesOf(shop, c)) } }
}

/** Writes the parts that differ, reads them back, and says what is true. */
async function writeAndRead(shop: Shop, c: ShopCollection, before: Parts, wanted: Parts, words: string): Promise<ToolResult> {
  const written = await writeParts(shop, c.id, wanted)
  return truthOf(shop, c.id, { accountId: shop.accountId, id: c.id, there: true, parts: before }, wanted, written, words)
}
/** Which piece it is: "hand gid://…", "words de title". */
const nameOf = (piece: Parts): string => { const [key, value] = Object.entries(piece)[0]; return ['hand', 'channels', 'words'].includes(key) ? `${key} ${Object.entries(value as object).map(([a, b]) => (key === 'words' ? `${a} ${Object.keys(b as object)[0]}` : a))[0]}` : key }
const keysOf = (parts: Parts) => (Object.keys(parts) as Array<keyof Parts>).filter((k) => parts[k] !== undefined)
/** What of these parts is not as asked, and how much of it is: "products (250 of 255 are in)", "words in other languages (English)". */
function missingWords(keys: ReadonlyArray<keyof Parts>, now: Parts, wanted: Parts, are = 'are done'): string {
  return and((Object.keys(PART_WORDS) as Array<keyof Parts>).filter((k) => keys.includes(k)).map((k) => {
    const hand = Object.entries(wanted.hand ?? {}), right = hand.filter(([id, on]) => now.hand?.[id] === on).length
    if (k === 'hand' && right) return `${PART_WORDS.hand} (${right} of ${hand.length} ${are})`
    if (k === 'words') return `${PART_WORDS.words} (${and(Object.keys(wanted.words!).filter((l) => differences({ words: now.words ?? {} }, { words: { [l]: wanted.words![l] } }).length).map(languageName))})`
    return PART_WORDS[k]
  }))
}
/**
 * The end of every run: from here on something went out. What is said comes from the store, or, when it cannot be read, from what Shopify answered to
 * each call; and there is always a record, so that one undo takes back what was done. Never throws.
 */
async function truthOf(shop: Shop, id: string, before: Stored, wanted: Parts, written: Written, words: string): Promise<ToolResult> {
  const made = !before.there, { stopped, sent, unsure } = written
  if (!made && stopped && !keysOf(sent).length) return { ok: false, error: `${stopped}. ${NOTHING}` }
  const stored = (parts: Parts, open = unsure): ToolChange => ({ before, after: { accountId: shop.accountId, id, there: true, parts, ...(open ? { unsure: open } : {}) } satisfies Stored })
  let read: Awaited<ReturnType<typeof readBack>> = null, now: Parts = {}, blind: string | null = null
  try {
    read = await readBack(shop, id)
    if (read) now = await readParts(shop, read.c, wanted)
    // One that was made a moment ago may not be shown yet.
    else if (made) blind = 'The store does not show it yet'
  } catch (error) { blind = `The store could not be read afterwards${error instanceof ShopNotRead ? '' : ' (Nexus did not understand its answer)'}` }
  if (blind) {
    const unknown = new Set(pieces(unsure ?? {}).map(nameOf))
    const surely = pieces(sent).filter((one) => !unknown.has(nameOf(one))).reduce(together, {} as Parts)
    const after = together(made ? {} : pick(before.parts, keysOf(wanted)), surely)
    // Another sorting and other products shake the order up: nobody knows it then, so the record does not say one.
    if (!surely.sequence && (sent.sort || sent.hand || sent.sequence)) delete after.sequence
    const change = stored(after)
    if (!stopped) return { ok: true, data: { words, collectionId: shopNumber(id), readBack: `Shopify said yes to all of it. ${blind}: look with shop-collections.` }, change }
    const open = differences(together(made ? {} : before.parts, sent), wanted, before.parts), yes = keysOf(surely).filter((k) => !open.includes(k) && !(k in (unsure ?? {})))
    return {
      ok: false, change,
      error: `${made ? `The collection is made (number ${shopNumber(id)}). ` : ''}${yes.length ? `Shopify said yes to: ${partsWords(yes)}. ` : ''}${unsure ? `Not known: ${partsWords(keysOf(unsure))}. ` : ''}${open.length ? `Not sent: ${missingWords(open, sent, wanted, 'were sent')}. ` : ''}${stopped}. ${blind}: look with shop-collections.`,
    }
  }
  if (!read) return { ok: false, error: `${stopped ? `${stopped}. ` : ''}This collection is not in the store any more: somebody deleted it meanwhile.` }
  const missing = differences(now, wanted, before.parts), done = keysOf(wanted).filter((k) => !missing.includes(k))
  if (!missing.length) return { ok: true, data: { words, ...read.data, readBack: 'This is what the store shows now.' }, change: stored(now, undefined) }
  if (!stopped) return { ok: false, change: stored(now), data: read.data, error: `Shopify said yes, but the store shows something else for: ${missingWords(missing, now, wanted)}. Look at it with shop-collections before you ask again.` }
  return {
    ok: false, change: stored(now), data: read.data,
    error: `${made ? `The collection is there (number ${shopNumber(id)}), but not whole. ` : ''}${done.length ? `Done: ${partsWords(done)}. ` : ''}Not done: ${missingWords(missing, now, wanted)}. ${stopped}.`,
  }
}

// ── The request ─────────────────────────────────────────────────────────────────────────────────────────────────

const ACTIONS = ['create', 'change', 'add-products', 'remove-products', 'arrange', 'publish', 'unpublish', 'delete', 'put-back'] as const
type Action = (typeof ACTIONS)[number]
const MAX_REFS = 250
const accountArg = z.string().trim().min(1).max(64).optional().describe('the Shopify store account, when the business has more than one')
const text = (max: number) => z.string().trim().min(1).max(max)
const wordArgs = {
  text: text(20_000).nullable().optional().describe('the text buyers read above the products: plain words, or simple HTML (p, br, strong, em, ul, ol, li, a, h2 to h4); null = empty'),
  seoTitle: text(255).nullable().optional().describe('the title in search engines, best up to 70 signs; null = as the title'),
  seoText: text(1000).nullable().optional().describe('the text in search engines, best up to 160 signs; null = as the text'),
}
const input = z.object({
  action: z.enum(ACTIONS).describe('create · change (words, rules, sorting, other languages) · add-products · remove-products · arrange (these products first) · publish / unpublish (on sales channels) · delete · put-back (only undo-change writes it)'),
  accountId: accountArg,
  collection: text(255).optional().describe('which one (not for create): its collectionId, its address or its exact title, from shop-collections. In a plan with several steps: the collectionId'),
  title: text(255).optional().describe("the title buyers read, in the store's own language"),
  ...wordArgs,
  address: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'small letters, numbers and hyphens').max(200).optional().describe('create only: the last part of its web address, e.g. summer-2027; left out = Shopify makes it from the title'),
  products: z.array(text(191)).min(1).max(MAX_REFS).optional()
    .describe('create, add-products, remove-products, arrange: SKUs or Nexus product ids (a size names its family), or the shopifyId of shop-collections. For create and arrange: in the order buyers shall see them'),
  rules: z.object({
    match: z.enum(['all', 'any']).describe('a product comes in when it fits all rules, or any one of them'),
    list: z.array(z.object({
      field: z.enum(RULE_FIELDS).describe('what is looked at in the store: tag, type (product type), vendor, title, price'),
      is: z.enum(['is', 'is-not', 'contains', 'contains-not', 'starts-with', 'ends-with', 'more-than', 'less-than']).describe('tag: is, is-not; price: is, is-not, more-than, less-than; the others: not more-than, less-than'),
      value: text(255).describe("the word, or for price a number like 49.90 in the store's currency"),
    })).min(1).max(20).describe('the rules'),
  }).optional().describe('create, change: products that fit come in by themselves, now and later. Instead of products: a collection is made by hand or by rules'),
  sortedBy: z.enum(SORT_NAMES as [SortName, ...SortName[]]).optional().describe('create, change: how buyers see the products sorted (default: by-hand with products, best-selling with rules)'),
  channels: z.array(text(255)).min(1).max(20).optional().describe('publish, unpublish, create: the sales channels by their name in Shopify, e.g. Online Store (shop-collections lists them)'),
  translations: z.array(z.object({ language: z.string().trim().min(2).max(10).describe('the language, e.g. de'), title: text(255).nullable().optional().describe('the title; null takes it away'), ...wordArgs })).min(1).max(20).optional()
    .describe("create, change: the same words in the store's other languages; only what is named changes"),
  englishMeaning: text(6000).optional().describe('needed when new words are not English: what they say in English, for the person who decides'),
  changeId: text(64).optional().describe('put-back only: the change that undo-change puts back; a call by hand does not run'),
})
type Args = z.infer<typeof input>
const TAKES: Record<Action, ReadonlyArray<keyof Args>> = {
  create: ['title', 'text', 'seoTitle', 'seoText', 'address', 'products', 'rules', 'sortedBy', 'channels', 'translations', 'englishMeaning'],
  change: ['collection', 'title', 'text', 'seoTitle', 'seoText', 'rules', 'sortedBy', 'translations', 'englishMeaning'],
  'add-products': ['collection', 'products'], 'remove-products': ['collection', 'products'], arrange: ['collection', 'products'], publish: ['collection', 'channels'], unpublish: ['collection', 'channels'], delete: ['collection'], 'put-back': ['changeId'],
}

const STANDS = 'The store has a collection with this title already'
const sameLanguage = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const isEnglish = (language: string) => /^en\b/i.test(language)

/** The new words of a request as parts, checked: HTML, languages, the English for the person, nothing that no buyer may read. */
async function newWords(shop: Shop, a: Args): Promise<{ parts: Parts; warnings: string[]; notes: Record<string, unknown> } | { no: string }> {
  const parts: Parts = {}
  const html = (value: string | null) => (value === null ? { html: '' } : htmlOf(value))
  if (a.title !== undefined) parts.title = a.title
  if (a.text !== undefined) { const it = html(a.text); if ('error' in it) return no(it.error); parts.html = it.html }
  if (a.seoTitle !== undefined) parts.seoTitle = a.seoTitle
  if (a.seoText !== undefined) parts.seoText = a.seoText
  for (const { language, ...given } of a.translations ?? []) {
    const known = shop.languages.find((l) => sameLanguage(l, language))
    if (sameLanguage(language, shop.language)) return no(`${languageName(shop.language)} is the store's own language: give these words as title, text, seoTitle and seoText`)
    if (!known) return no(`Buyers cannot read the store in ${languageName(language)}. Its languages: ${and(shop.languages.map(languageName))}`)
    if (parts.words?.[known]) return no(`${languageName(known)} stands in translations twice`)
    const words: Words = {}
    for (const key of Object.keys(WORD_KEYS) as WordKey[]) {
      const value = given[key]
      if (value === undefined) continue
      if (key !== 'text') { words[key] = value; continue }
      const it = html(value)
      if ('error' in it) return no(it.error)
      words.text = it.html || null
    }
    if (!Object.keys(words).length) return no(`Say what changes in ${languageName(known)}`)
    parts.words = { ...parts.words, [known]: words }
  }
  // Which words are there in English to read? The store's own when it speaks English, a translation into English, or the meaning.
  const given = [{ language: shop.language, words: { title: parts.title, text: parts.html, seoTitle: parts.seoTitle, seoText: parts.seoText } as Words }, ...Object.entries(parts.words ?? {}).map(([language, words]) => ({ language, words }))]
  const keysIn = (rows: typeof given) => new Set(rows.flatMap(({ words }) => (Object.keys(words) as WordKey[]).filter((key) => words[key])))
  const inEnglish = keysIn(given.filter((g) => isEnglish(g.language)))
  if (!a.englishMeaning && [...keysIn(given.filter((g) => !isEnglish(g.language)))].some((key) => !inEnglish.has(key))) return no(`Give the new words in English too (englishMeaning), so that the person who decides can read them. The store's own language is ${languageName(shop.language)}`)
  const leak = await leakIn([...given.flatMap((g) => Object.values(g.words)), a.englishMeaning])
  if (leak) return { no: leak.replace('Nothing was queued.', NOTHING) }
  const others = shop.languages.filter((l) => !sameLanguage(l, shop.language) && !(parts.words && l in parts.words))
  const own = [parts.title, parts.html].some((value) => value !== undefined)
  return {
    parts, notes: a.englishMeaning ? { englishMeaning: a.englishMeaning } : {},
    warnings: [
      ...(own && others.length ? [`In ${and(others.map(languageName))} ${a.action === 'create' ? `buyers read the ${languageName(shop.language)} words until somebody translates them` : 'the words stay as they are: they were made for the old ones'}.`] : []),
      ...((parts.seoTitle?.length ?? 0) > 70 || (parts.seoText?.length ?? 0) > 160 ? ['The words for search engines are long: a search engine cuts a title after about 70 signs and a text after about 160.'] : []),
    ],
  }
}
/** One spelling of each value, so that what was asked and what the store says can be compared. */
const tidy = (rules: Rules): Rules => ({ match: rules.match, list: rules.list.map((r) => ({ ...r, value: r.field === 'price' ? money(r.value) : r.value })) })
function checkRules(rules: Rules): string | null {
  for (const r of rules.list) {
    if (!(r.is in RULE_IS[r.field])) return `A rule about the ${r.field} can only say: ${Object.keys(RULE_IS[r.field]).join(', ')}`
    if (r.field === 'price' && !/^\d+(\.\d{1,2})?$/.test(r.value)) return `“${r.value}” is not a clear price. Write it like 49.90 or 1200`
  }
  return null
}
/** What a person must know about the products a request names. */
function aboutProducts(found: NamedProducts): string[] {
  const hidden = found.list.filter((p) => p.status !== 'ACTIVE')
  return [
    ...(found.notThere.length ? [`Not in this store, so left out: ${listed(found.notThere)}.`] : []),
    ...(hidden.length ? [`Buyers do not see ${count(hidden.length, 'of these products', 'of these products')} (a draft or archived in the store): ${listed(hidden.map(productName), 5)}.`] : []),
  ]
}
async function findProducts(shop: Shop, a: Args): Promise<NamedProducts | { no: string }> {
  if (!a.products) return no('Name the products (products)')
  const found = await namedProducts(shop, a.products)
  if (found.unknown.length) return no(`This business has no product ${listed(found.unknown)}`)
  if (!found.list.length) return no(`Not in this store: ${listed(found.notThere)}. A product must be in Shopify first (publish-listing)`)
  return found
}
const ofRules = async (shop: Shop, rules: Rules): Promise<string> => {
  const now = await countForRules(shop, rules)
  return `${now.whole ? 'These rules fit' : 'Of the first products of the store these rules fit'} ${count(now.count, 'product')} now${now.count ? `: ${now.examples.join(', ')}${now.count > now.examples.length ? ' …' : ''}` : ' (buyers would see an empty page)'}. Nexus counted it; Shopify decides.`
}

async function planCreate(shop: Shop, a: Args, first: boolean): Promise<Planned> {
  if (!a.title) return no('Give the title')
  if (!a.products === !a.rules) return no(a.rules ? 'Give products or rules, not both: apps with an older version of Shopify do not see a collection that is made both ways' : 'Say which products come in: products (by hand) or rules')
  const wrong = a.rules && checkRules(a.rules as Rules)
  if (wrong) return no(wrong)
  const twin = await collectionsTitled(shop, a.title)
  if (twin.length) return no(`${STANDS}: “${twin[0].title}” (collectionId ${shopNumber(twin[0].id)}). Change that one, or choose another title`)
  const words = await newWords(shop, a)
  if ('no' in words) return words
  const found = a.products ? await findProducts(shop, a) : { list: [], unknown: [], notThere: [] }
  if ('no' in found) return found
  const places = a.channels ? channelsNamed(shop.channels, a.channels) : { channels: [] }
  if ('error' in places) return no(places.error)
  const sort = SORTS[a.sortedBy ?? (a.rules ? 'best-selling' : 'by-hand')][0]
  const wanted: Parts = {
    ...words.parts, sort, ...(a.rules ? { rules: tidy(a.rules as Rules) } : { hand: Object.fromEntries(found.list.map((p) => [p.id, true])) }), ...(!a.rules && sort === 'MANUAL' ? { sequence: found.list.map((p) => p.id) } : {}),
    ...(places.channels.length ? { channels: Object.fromEntries(places.channels.map((c) => [c.id, { name: c.name, on: true }])) } : {}),
  }
  return makeWork(shop, { title: a.title, wanted, handle: a.address, names: found.list, warnings: [...words.warnings, ...aboutProducts(found)], notes: { ...words.notes, ...(first && a.rules ? { productsNow: await ofRules(shop, a.rules as Rules) } : {}) } })
}

/** A new collection from its parts: for create, and for the undo of a delete. */
function makeWork(shop: Shop, it: { title: string; wanted: Parts; handle?: string; names: ReadonlyArray<{ title: string; sku?: string | null }>; warnings: string[]; notes: Record<string, unknown>; summary?: string }): Work {
  const { wanted } = it
  const on = Object.values(wanted.channels ?? {}).filter((c) => c.on)
  const hand = Object.keys(wanted.hand ?? {})
  const changes: Changes = {
    ...changesOf(shop, {}, wanted), ...(hand.length ? { Products: { from: null, to: `${count(hand.length, 'product')} chosen by hand${it.names.length ? `: ${listed(it.names.map(productName), 20)}` : ''}` } } : {}), ...(it.handle ? { 'Web address': { from: null, to: `https://${shop.domain}/collections/${it.handle}` } } : {}),
  }
  const seen = on.length ? `Buyers see it on ${and(placeWords(shop, on))}` : 'Buyers do not see it yet: publish puts it on a sales channel'
  return {
    preview: {
      summary: it.summary ?? `Make the collection “${it.title}” in the store ${shop.name}: ${wanted.rules ? `products come in by rules (${ruleWords(wanted.rules, shop.currency)})` : `${count(hand.length, 'product')} chosen by hand`}, ${sortWords(wanted.sort!)}. ${seen}.`,
      collection: idOf(null, it.title), changes, totals: { products: hand.length, salesChannels: on.length },
      warnings: [...it.warnings, 'It does not stand in the menu of the store by itself: a person puts it there in Shopify.'], ...it.notes,
      basis: basisOf({ wanted, handle: it.handle ?? null }),
    },
    async run() {
      const { title, html, seoTitle, seoText, sort, rules, ...later } = wanted
      const order = wanted.sequence ? [...wanted.sequence.filter((id) => hand.includes(id)), ...hand.filter((id) => !wanted.sequence!.includes(id))] : hand
      const made = await makeCollection(shop, { title: title!, html, seoTitle, seoText, handle: it.handle, sort: sort!, rules, products: order })
      const none: Stored = { accountId: shop.accountId, id: made.id, there: false, parts: {} }
      if (!made.id) {
        if (!('unsure' in made)) return { ok: false, error: `${made.stopped}. ${NOTHING}` }
        // Nobody knows whether it is there: the record knows its title, and the undo looks for it.
        return { ok: false, error: `${made.stopped}.`, change: { before: none, after: { accountId: shop.accountId, id: null, there: true, parts: {}, title } satisfies Stored } }
      }
      if (hand.length) await productsArrive(shop, made.id, Math.min(hand.length, 250))
      // The first 250 went with the new collection itself.
      const byHand = (ids: string[]) => (ids.length ? Object.fromEntries(ids.map((id) => [id, true])) : undefined)
      const written = await writeParts(shop, made.id, { ...later, hand: byHand(order.slice(250)) })
      written.sent = together(pick({ title, html, seoTitle, seoText, sort, rules, hand: byHand(order.slice(0, 250)) }, keysOf(wanted)), written.sent)
      return truthOf(shop, made.id, none, wanted, written, `The collection “${it.title}” is made. ${on.length ? `Buyers see it on ${and(placeWords(shop, on))}` : 'Buyers do not see it yet'}.`)
    },
  }
}
/** Shopify fills a new collection in its own time: waits until the products stand there, with an end. */
async function productsArrive(shop: Shop, id: string, wanted: number): Promise<void> {
  for (let left = jobPace.endMs / 3; left > 0; left -= jobPace.everyMs) {
    // It only waits: whatever goes wrong here is seen at the next step.
    const { rows, next } = await collectionProducts(shop, id, 250).catch(() => ({ rows: [], next: null }))
    if (rows.length >= wanted || next) return
    await new Promise((done) => setTimeout(done, jobPace.everyMs))
  }
}

/** What a yes to show a collection to buyers is for: its words, how it is made, and by hand the very products. By rules their number moves by itself. */
async function whatBuyersGet(shop: Shop, c: ShopCollection) {
  const { rows } = await collectionProducts(shop, c.id, 10)
  const more = Math.max((c.products ?? 0) - rows.length, 0), byRules = madeOf(c) === 'by rules'
  return {
    basis: { title: c.title, html: c.html, seo: [c.seoTitle, c.seoText], made: comesFrom(shop, c), hand: byRules ? null : [...(await productsByHand(shop, c))].sort() },
    notes: rows.length ? { productsInIt: `${rows.map((p) => p.title).join(', ')}${more ? ` and ${more} more` : ''}${byRules ? ' (by rules: they can change by themselves)' : ''}` } : {},
  }
}
/** Sorted by itself from now on: the order that somebody set by hand is lost, unless the record keeps it. */
async function orderGivenUp(shop: Shop, c: ShopCollection, sort: string | undefined): Promise<{ kept: Parts; warnings: string[] }> {
  if (c.sort !== 'MANUAL' || !sort || sort === 'MANUAL' || (c.products !== null && c.products < 2)) return { kept: {}, warnings: [] }
  const order = await productOrder(shop, c.id)
  return order ? { kept: { sequence: order.map((p) => p.id) }, warnings: ['The order that was set by hand is given up. Undo brings it back.'] }
    : { kept: {}, warnings: [`The order that was set by hand is given up, and undo cannot bring it back: the collection has more than ${MAX_ARRANGED} products.`] }
}

/** The parts of a collection that is there: only those that differ are written. `kept` goes into the record for the undo and is not compared. */
async function changeWork(shop: Shop, c: ShopCollection, wanted: Parts, say: {
  summary: (left: ReadonlyArray<keyof Parts>) => string; same: string; changes?: Changes; warnings?: string[]; notes?: Record<string, unknown>; words: string; kept?: Parts; basis?: unknown; totals?: Record<string, number>
}): Promise<Planned> {
  const now = await readParts(shop, c, wanted)
  // Against itself: a text whose words and links stay, and whose look changes, is a change too.
  const left = differences(now, wanted, now)
  if (!left.length) return no(say.same)
  // Another sorting, and products that come back, take the order by hand with them, also when what is there now stands in it already.
  const keys = (Object.keys(wanted) as Array<keyof Parts>).filter((k) => left.includes(k) || (k === 'sequence' && (left.includes('sort') || left.includes('hand'))))
  const target = pick(wanted, keys)
  // An order that sorts itself moves every day: who gives an order by hand says in `basis` what the yes stands on.
  const still = keys.filter((k) => k !== 'sequence')
  return {
    preview: {
      summary: say.summary(left), collection: idOf(c), changes: { ...changesOf(shop, now, pick(wanted, keys.filter((k) => k !== 'hand' && k !== 'sequence')), c), ...say.changes }, ...(say.totals ? { totals: say.totals } : {}),
      ...(say.warnings?.length ? { warnings: say.warnings } : {}), ...say.notes, basis: basisOf({ now: pick(now, still), target: pick(target, still), more: say.basis ?? null }),
    },
    run: () => writeAndRead(shop, c, { ...pick(now, keys), ...say.kept }, target, say.words),
  }
}

async function planChange(shop: Shop, c: ShopCollection, a: Args, first: boolean): Promise<Planned> {
  const words = await newWords(shop, a)
  if ('no' in words) return words
  const wanted: Parts = { ...words.parts, ...(a.sortedBy ? { sort: SORTS[a.sortedBy][0] } : {}) }
  if (a.rules) {
    const wrong = checkRules(a.rules as Rules)
    if (wrong) return no(wrong)
    if (!plainRules(c)) return no(madeOf(c) === 'by hand' ? `“${c.title}” takes its products by hand: a rule does not fit in. Make a new collection with rules` : `“${c.title}” takes its products in a way that Nexus cannot write back (${comesFrom(shop, c)}). A person changes it in Shopify`)
    wanted.rules = tidy(a.rules as Rules)
  }
  if (!Object.values(wanted).some((value) => value !== undefined)) return no('Say what changes: title, text, seoTitle, seoText, rules, sortedBy or translations')
  const order = await orderGivenUp(shop, c, wanted.sort)
  const twin = wanted.title !== undefined ? (await collectionsTitled(shop, wanted.title)).filter((other) => other.id !== c.id) : []
  return changeWork(shop, c, wanted, {
    summary: (left) => `Change the collection “${c.title}”: ${partsWords(left)}. ${seenWords(shop, c)}.`, same: `“${c.title}” is like this already`, words: `The collection “${wanted.title ?? c.title}” is changed.`,
    warnings: [
      ...(twin.length ? ['Another collection of the store has this title too.'] : []), ...order.warnings, ...words.warnings,
      ...(wanted.title !== undefined && wanted.title !== c.title ? [`Its web address stays the same: ${addressOf(shop, c)}`] : []),
      ...(wanted.rules ? ['Products that do not fit the new rules leave the collection, products that fit come in. They all stay in the shop.'] : []),
    ],
    kept: order.kept,
    notes: { ...words.notes, ...(first && wanted.rules ? { productsNow: await ofRules(shop, wanted.rules) } : {}) },
  })
}

async function planProducts(shop: Shop, c: ShopCollection, a: Args): Promise<Planned> {
  const add = a.action === 'add-products'
  if (!takesByHand(c)) return no(`“${c.title}” takes its products by rules (${comesFrom(shop, c)}): a product comes in when it fits. Change the rules (action change), or what the product says in the store, e.g. its tags (set-shopify-content)`)
  const found = await findProducts(shop, a)
  if ('no' in found) return found
  const hand = await productsByHand(shop, c)
  const go = found.list.filter((p) => hand.has(p.id) !== add), stay = found.list.filter((p) => hand.has(p.id) === add)
  // Taken out, a product loses its place: the order goes into the record, so that the undo can give it back.
  const order = !add && go.length && c.sort === 'MANUAL' ? await productOrder(shop, c.id) : null
  if (!go.length) return no(add ? `${stay.length === 1 ? 'This product is' : `These ${stay.length} products are`} in “${c.title}” already` : `None of these products was chosen by hand for “${c.title}”${madeOf(c) === 'by hand' ? ': they are not in it' : ': a rule brings them in. Change the rule, or the product'}`)
  return changeWork(shop, c, { hand: Object.fromEntries(go.map((p) => [p.id, add])) }, {
    summary: () => (add ? `Put ${count(go.length, 'product')} into the collection “${c.title}”. ${seenWords(shop, c)}.` : `Take ${count(go.length, 'product')} out of the collection “${c.title}”. ${go.length === 1 ? 'It stays' : 'They stay'} in the shop. ${seenWords(shop, c)}.`), same: '',
    changes: { [add ? 'Comes in' : 'Goes out']: { from: null, to: listed(go.map(productName), 20) } }, totals: { products: go.length, ...(stay.length ? { stayAsTheyAre: stay.length } : {}) },
    warnings: [...aboutProducts(found), ...(stay.length ? [`${add ? 'In it already' : 'Not chosen by hand here'}: ${listed(stay.map(productName))}.`] : []), ...(add || !madeOf(c).includes('rules') ? [] : ['A product that fits a rule of the collection stays in it.'])],
    words: `${count(go.length, 'product')} ${add ? 'put into' : 'taken out of'} “${c.title}”.`, ...(order ? { kept: { sequence: order.map((p) => p.id) } } : {}),
  })
}

async function planArrange(shop: Shop, c: ShopCollection, a: Args): Promise<Planned> {
  const found = await findProducts(shop, a)
  if ('no' in found) return found
  const now = await productOrder(shop, c.id)
  if (!now) return no(`“${c.title}” has more than ${MAX_ARRANGED} products: a person arranges it in Shopify`)
  const ids = now.map((p) => p.id), named = found.list.filter((p) => ids.includes(p.id)), out = found.list.filter((p) => !ids.includes(p.id))
  if (!named.length) return no(`None of these products is in “${c.title}”: add-products puts them in`)
  const byHand = c.sort === 'MANUAL', first = named.map((p) => p.id)
  const next = wantedOrder(ids, first), shown = Math.min(byHand ? Math.max(named.length, 5) : named.length, 10, ids.length)
  const names = (list: string[]) => list.slice(0, shown).map((id, i) => `${i + 1}. ${now.find((p) => p.id === id)!.title}`).join(', ')
  return changeWork(shop, c, { sort: 'MANUAL', sequence: byHand ? first : next }, {
    summary: () => `Show ${listed(named.map((p) => `“${p.title}”`), 3)} first in the collection “${c.title}”. ${seenWords(shop, c)}.`, same: `These products stand first in “${c.title}” already`,
    changes: { [shown === 1 ? 'First product' : `First ${shown} products`]: byHand ? { from: names(ids), to: names(next) } : { from: sortWords(c.sort), to: names(first) } }, totals: { products: named.length },
    warnings: [
      ...(byHand ? [] : [`Until now buyers see it sorted by itself (${sortWords(c.sort)}). From then on it stays in this order until somebody changes it.`]), ...(out.length ? [`Not in the collection, so left out: ${listed(out.map(productName))}.`] : []), ...aboutProducts(found),
    ],
    words: `“${c.title}” is in the new order.`, basis: { named: first, stood: byHand ? ids.slice(0, shown) : null }, kept: { sequence: ids },
  })
}

async function planChannels(shop: Shop, c: ShopCollection, a: Args): Promise<Planned> {
  const on = a.action === 'publish'
  if (!a.channels) return no(`Name the sales channels (channels). The store has: ${listed(shop.channels.map((p) => p.name), 20)}`)
  const found = channelsNamed(shop.channels, a.channels)
  if ('error' in found) return no(found.error)
  const there = placesOf(shop, c), stands = (p: SalesChannel) => there.find((x) => x.id === p.id)
  const go = found.channels.filter((p) => { const now = stands(p); return on ? !now || !!plannedFor(now) : !!now })
  const same = on ? `“${c.title}” is on ${and(found.channels.map((p) => p.name))} already` : `“${c.title}” is not on ${and(found.channels.map((p) => p.name))}`
  if (!go.length) return no(same)
  const names = and(go.map((p) => p.name)), stays = there.filter((p) => !go.some((g) => g.id === p.id))
  const links = on ? null : await usedIn(shop, c.id), shown = on ? await whatBuyersGet(shop, c) : null
  return changeWork(shop, c, { channels: Object.fromEntries(go.map((p) => [p.id, { name: p.name, on }])) }, {
    summary: () => (on ? `Show the collection “${c.title}” (${howMany(c)}) to buyers on ${names}.` : `Take the collection “${c.title}” off ${names}: buyers do not find it there any more. Its products stay for sale.`), same,
    warnings: on ? [
      ...(c.products === 0 ? ['It has no products now: buyers would see an empty page.'] : []), 'Buyers see in it only products that are on the same sales channel themselves.',
      ...(there.length ? [] : ['It does not stand in the menu of the store by itself: a person puts it there in Shopify.']),
    ] : [...(stays.length ? [] : ['It is then on no sales channel at all.']), ...linkWarnings(links!)],
    ...(shown ? { notes: { ...shown.notes, webAddress: addressOf(shop, c) } } : {}),
    // The yes was for this collection as it stood: other words, rules or products are another decision.
    basis: shown?.basis ?? null, words: on ? `Buyers see “${c.title}” on ${names} now.` : `“${c.title}” is off ${names}.`,
  })
}
const linkWarnings = (used: { menus: string[] | null; discounts: string[] | null }): string[] => [
  ...(used.menus?.length ? [`The menu ${and(used.menus.map((m) => `“${m}”`))} of the store points at it: the link then leads to nothing. A person takes it out in Shopify.`] : used.menus ? [] : ['Shopify did not say whether a menu of the store points at it: look there.']),
  // Only how many: a request is read by people who may not see prices.
  ...(used.discounts?.length ? [`${count(used.discounts.length, 'discount works', 'discounts work')} on it: shop-discounts names ${used.discounts.length === 1 ? 'it' : 'them'}.`] : used.discounts ? [] : ['Shopify did not say whether a discount works on it: look there.']),
  'The home page can show it too: Shopify does not tell Nexus that.',
]

/** Why Nexus could not make this collection again, or null. */
function notAgain(shop: Shop, c: ShopCollection): string | null {
  const made = madeOf(c)
  if (made === 'by hand') return (c.products ?? 0) > MAX_ARRANGED ? `it has more than ${MAX_ARRANGED} products` : null
  return plainRules(c) ? null : `it takes its products in a way that Nexus cannot write (${comesFrom(shop, c)})`
}
async function planDelete(shop: Shop, c: ShopCollection): Promise<Planned> {
  const cannot = notAgain(shop, c), places = placesOf(shop, c)
  return {
    preview: {
      summary: `Delete the collection “${c.title}” (${howMany(c)}) from the store ${shop.name}. Its products stay in the shop.`, collection: idOf(c),
      changes: { 'Collection': { from: c.title, to: 'deleted' }, 'Products come in by': { from: comesFrom(shop, c), to: null }, 'Sales channels': { from: placeWords(shop, places).join(', ') || 'none', to: 'none' } },
      warnings: [
        ...linkWarnings(await usedIn(shop, c.id)),
        cannot ? `This cannot be undone: ${cannot}.` : `Undo makes it again with its words, products, order, sales channels and web address, but with a new number: menus and discounts must point at the new one.${c.picture ? ' Its picture does not come back.' : ''} Its own fields and its page design do not come back.`,
      ],
      basis: basisOf({ c: { ...c, updatedAt: null, products: null }, cannot }),
    },
    async run() {
      const parts: Parts & { handle?: string } = { title: c.title, html: c.html, seoTitle: c.seoTitle, seoText: c.seoText, sort: c.sort, handle: c.handle }
      if (!cannot) {
        parts.channels = Object.fromEntries(places.map(({ id, ...p }) => [id, { ...p, on: true }]))
        if (madeOf(c) === 'by rules') parts.rules = plainRules(c)
        else parts.hand = Object.fromEntries([...(await productsByHand(shop, c))].map((id) => [id, true]))
        if (c.sort === 'MANUAL') parts.sequence = (await productOrder(shop, c.id))?.map((p) => p.id)
        for (const language of shop.languages.filter((l) => !sameLanguage(l, shop.language))) {
          const words = Object.fromEntries(Object.entries((await wordsIn(shop, c.id, language)).words).filter(([, value]) => value))
          if (Object.keys(words).length) parts.words = { ...parts.words, [language]: words }
        }
      }
      const gone = await deleteCollection(shop, c.id)
      const change: ToolChange = { before: { accountId: shop.accountId, id: c.id, there: true, parts, ...(cannot ? { cannot } : {}) } satisfies Stored, after: { accountId: shop.accountId, id: c.id, there: false, parts: {} } satisfies Stored }
      if (gone.stopped) return gone.unsure ? { ok: false, error: `${gone.stopped}.`, change } : { ok: false, error: `${gone.stopped}. ${NOTHING}` }
      return { ok: true, data: { words: `The collection “${c.title}” is deleted. Its products are still in the shop.`, collectionId: shopNumber(c.id), ...(cannot ? {} : { undo: 'undo-change makes it again, with a new number.' }) }, change }
    },
  }
}

/** The undo that no other action can say: what goes back is read from the record, never from the request. */
async function planBack(a: Args, approvalId: string | undefined): Promise<Planned> {
  const recorded = await recordedUndo('set-shop-collection', a.changeId, approvalId)
  if ('error' in recorded) return no(recorded.error)
  const [before, after] = [recorded.change.before as Stored, recorded.change.after as Stored]
  const shop = await openShop(before.accountId)
  if ('error' in shop) return no(shop.error)
  // Products that left the store since cannot come back.
  const hand = Object.entries(before.parts.hand ?? {})
  const names = hand.length ? (await namedProducts(shop, hand.filter(([, on]) => on).map(([id]) => id))).list : [], live = new Set(names.map((p) => p.id))
  const back = hand.filter(([id, on]) => !on || live.has(id)), lost = hand.length - back.length
  const warnings = lost ? [`${count(lost, 'product')} left the store since: ${lost === 1 ? 'it does' : 'they do'} not come back.`] : []
  const { handle, ...parts } = before.parts as Parts & { handle?: string }
  const wanted: Parts = { ...parts, ...(hand.length ? { hand: Object.fromEntries(back) } : {}) }
  // A sales channel that the store does not have any more is not asked for.
  if (wanted.channels) wanted.channels = Object.fromEntries(Object.entries(wanted.channels).filter(([id]) => channelName(shop, id)))
  if (before.there && !after.there) {
    if (before.cannot) return no(`Nexus cannot make it again: ${before.cannot}`)
    const twin = await collectionsTitled(shop, wanted.title!)
    if (twin.length) return no(`${STANDS}: “${twin[0].title}”`)
    return makeWork(shop, { title: wanted.title!, wanted, handle, names, warnings: [...warnings, 'It gets a new number: menus and discounts that pointed at the old one must be set again in Shopify.'], notes: {},
      summary: `Make the deleted collection “${wanted.title}” again in the store ${shop.name}, as it was.${Object.keys(wanted.channels ?? {}).length ? ` Buyers see it on ${and(Object.values(wanted.channels!).map((p) => p.name))}.` : ''}` })
  }
  const c = before.id ? await readCollection(shop, before.id) : null
  if (!c) return no('This collection is not in the store any more')
  if (wanted.rules === null || (wanted.rules && !plainRules(c))) return no('This collection does not take its products by plain rules any more')
  if (wanted.sort && wanted.sort !== 'MANUAL') delete wanted.sequence
  const goes = back.map(([id, on]) => `${on ? 'in' : 'out'} ${id}`), order = await orderGivenUp(shop, c, wanted.sort)
  const shown = Object.values(wanted.channels ?? {}).some((p) => p.on) ? await whatBuyersGet(shop, c) : null
  return changeWork(shop, c, wanted, {
    summary: (left) => `Put back in the collection “${c.title}”: ${partsWords(left)}, as before. ${seenWords(shop, c)}.`, same: `“${c.title}” is as before already`, warnings: [...warnings, ...order.warnings], ...(shown ? { notes: shown.notes } : {}), words: `“${wanted.title ?? c.title}” is as before.`,
    changes: { ...(back.length ? { Products: { from: null, to: [[true, 'come in again'], [false, 'go out again']].flatMap(([on, words]) => { const n = back.filter(([, is]) => is === on).length; return n ? [`${count(n, 'product')} ${words}`] : [] }).join(', ') } } : {}), ...(wanted.sequence ? { 'Order of the products': { from: 'as it is now', to: 'as it was before' } } : {}) },
    basis: shown ? { goes, shown: shown.basis } : goes, kept: wanted.sequence ? { sequence: (await productOrder(shop, c.id))?.map((p) => p.id) ?? [] } : order.kept,
  })
}

async function plan(a: Args, approvalId?: string): Promise<Planned> {
  const stray = (Object.keys(a) as Array<keyof Args>).filter((key) => a[key] !== undefined && !['action', 'accountId', ...TAKES[a.action]].includes(key))
  if (stray.length) return no(`${a.action} does not take ${and(stray)}. It takes: ${TAKES[a.action].join(', ')}`)
  // First whose store it is: a store of another business is not there, whatever this server sends.
  const which = a.action === 'put-back' ? null : await theShop(a.accountId)
  if (which && 'error' in which) return no(which.error)
  const held = shopHeld()
  if (held) return no(held)
  if (a.action === 'put-back') return planBack(a, approvalId)
  const shop = await openShop(a.accountId)
  if ('error' in shop) return no(shop.error)
  const lacks = [await shopLacks(shop.accountId, 'write_products'), ...(a.channels ? [await shopLacks(shop.accountId, 'write_publications')] : []), ...(a.translations ? [await shopLacks(shop.accountId, 'write_translations')] : [])].find(Boolean)
  if (lacks) return no(lacks)
  // The count of the products that fit new rules is for the person who decides; the check before the run does not need it.
  if (a.action === 'create') return planCreate(shop, a, approvalId === undefined)
  if (!a.collection) return no('Name the collection (collection, from shop-collections)')
  const found = await findCollection(shop, a.collection)
  if ('error' in found) return no(found.error)
  const c = found.collection
  if (a.action === 'change') return planChange(shop, c, a, approvalId === undefined)
  if (a.action === 'add-products' || a.action === 'remove-products') return planProducts(shop, c, a)
  if (a.action === 'arrange') return planArrange(shop, c, a)
  if (a.action === 'delete') return planDelete(shop, c)
  return planChannels(shop, c, a)
}

const MATERIAL = ['action', 'collection', 'changes', 'basis'] as const
async function guarded(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try { return await work() } catch (error) { if (error instanceof ShopNotRead) return { ok: false, error: `${error.message}. ${NOTHING}` }; throw error }
}

const setShopCollection: AgentTool = {
  name: 'set-shop-collection',
  title: 'Change a collection of the shop',
  category: 'listings',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPersonFor: personLockOf('set-shop-collection'),
  // unpublish takes something away from the shop: a buyer who writes "take it off" must not do that alone. The others wait for a person anyway.
  afterOutsideWords: 'person',
  openWorld: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  requires: [F.productsEdit, F.productsPublish],
  // Several steps on one collection in one plan: each stands on what the one before left there, not on what stood there at the yes.
  planEntities: (_args, preview) => {
    const id = (preview as { collection?: { id?: string | null } } | null)?.collection?.id
    const key: PlanEntityKey[] = id ? [`shop-collection:${id}`] : []
    return { reads: key, writes: key }
  },
  input,
  description:
    'Change the collections of the Shopify store, live: create, change (title, text, search engine words, rules, sorting, other languages), add-products, remove-products, arrange (these products first), publish and unpublish on named sales channels, delete. '
    + 'Buyers see most of it at once, so a person approves every action in Nexus, always; only unpublish follows the business\'s switch "no approval". '
    + 'A collection takes its products by hand (products) or by rules (tag, type, vendor, title, price), not both. '
    + 'A new one is seen by nobody until it is on a sales channel: name channels in create, or publish it later. '
    + 'Titles and texts are for buyers: write them in the store\'s own language (shop-collections says which) and give englishMeaning when that is not English. '
    + 'A product that is not in the store is named and left out. '
    + 'The answer says what the store shows afterwards. undo-change puts each change back; a deleted collection is made again with a new number. '
    + 'Read it first with shop-collections. Several changes, also of one collection, go in one submit-change-plan: one yes.',
  handler: (args, ctx) => guarded(async () => {
    const planned = await plan(args as Args, ctx.approvalId)
    return 'no' in planned ? { ok: false, error: planned.no } : { ok: true, preview: { action: (args as Args).action, ...planned.preview, order: Object.keys(planned.preview.changes ?? {}) } }
  }),
  execute: (args, ctx: ToolContext) => guarded(async () => {
    // Without an approval there is no tie to a recorded change: '' is the id of none.
    const planned = await plan(args as Args, ctx.approvalId ?? '')
    if ('no' in planned) return { ok: false, error: planned.no }
    const stale = staleRefusal(ctx.approvedPreview, { action: (args as Args).action, ...planned.preview }, MATERIAL, 'this collection')
    return stale ? { ok: false, error: stale } : planned.run()
  }),
  undo: {
    async current(change) {
      const after = change.after as Stored
      const shop = await openShop(after.accountId)
      if ('error' in shop) throw new Error(shop.error)
      // Made without an answer: it is there when one with its title is.
      if (!after.id) return { ...after, there: (await collectionsTitled(shop, after.title ?? '')).length === 1 }
      const c = await readCollection(shop, after.id)
      if (!c) return { ...after, there: false, parts: {} }
      const parts = await readParts(shop, c, after.parts)
      // A product that came in since is no reason against the undo: only those that the change knew are compared.
      if (parts.sequence) parts.sequence = parts.sequence.filter((id) => after.parts.sequence!.includes(id))
      // What nobody knew at the end may have come true or not: both are as the change left it.
      const left = new Map(pieces(after.parts).map((one) => [nameOf(one), one]))
      const same = pieces(after.unsure ?? {}).filter((one) => !differences(parts, one).length).flatMap((one) => left.get(nameOf(one)) ?? [])
      return { ...after, there: true, parts: same.reduce(together, parts) }
    },
    request(change) {
      const [before, after] = [change.before as Stored, change.after as Stored]
      const ask = (action: Action, args: Partial<Args> = {}) => ({ tool: 'set-shop-collection', args: { action, ...args } as Record<string, unknown> })
      if (before.there && !after.there && before.cannot) return { refusal: `Nexus cannot make this collection again: ${before.cannot}.` }
      const it = { accountId: after.accountId, collection: after.id ? shopNumber(after.id) : after.title }
      if (!before.there && after.there) return ask('delete', it)
      const places = Object.entries(before.parts.channels ?? {})
      // Only sales channels, all the same way, and none that was planned for a day: publish and unpublish say it themselves.
      if (Object.keys(before.parts).join() === 'channels' && places.length && places.every(([, p]) => p.on === places[0][1].on && !p.from)) return ask(places[0][1].on ? 'publish' : 'unpublish', { ...it, channels: places.map(([id]) => id) })
      return ask('put-back', change.id ? { changeId: change.id } : {})
    },
  },
}

// ── shop-collections ────────────────────────────────────────────────────────────────────────────────────────────

const PAGE = 50
const readInput = z.object({
  accountId: accountArg,
  collection: text(255).optional().describe('one collection with its products: its collectionId, its address or its exact title. Left out = the list'),
  search: text(100).optional().describe('the list: words to look for in the titles and texts'),
  limit: z.number().int().min(1).max(PAGE).default(20).describe('how many collections, or products of the one collection, at once (at most 50)'),
  cursor: text(2000).optional().describe('nextCursor of the answer before, for the next page'),
  whereUsed: z.boolean().optional().describe('one collection: also say which menus and discounts of the store point at it'),
})
const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value)

function lineOf(shop: Shop, c: ShopCollection, full: boolean) {
  const words = wordsOf(c.html), rules = plainRules(c)
  return {
    collectionId: shopNumber(c.id), title: c.title, text: full ? words : cut(words.replace(/\n/g, ' '), 160), ...(full && /<(?!\/?(p|br)\b)[a-z]/i.test(c.html) ? { html: c.html } : {}),
    ...(full || c.seoTitle || c.seoText ? { searchEngines: { title: c.seoTitle ?? '(as the title)', text: c.seoText ?? '(as the text)' } } : {}), address: addressOf(shop, c),
    made: madeOf(c), productsComeFrom: comesFrom(shop, c), ...(full && rules ? { rules } : {}), products: c.products ?? 'not known', ...(c.atLeast ? { productsNote: 'at least this many' } : {}),
    sortedBy: sortName(c.sort) ?? c.sort, sortedInWords: sortWords(c.sort), seenOn: placeWords(shop, placesOf(shop, c)), picture: c.picture?.url ?? null, changedAt: c.updatedAt,
  }
}

const shopCollections: AgentTool = {
  name: 'shop-collections',
  title: 'Collections of the shop',
  category: 'listings',
  riskTier: 'low',
  readOnly: true,
  openWorld: true,
  requires: [F.productsView],
  input: readInput,
  description:
    'Read the collections of the Shopify store, live from the store. The list: title, text, web address, made by hand or by rules (and which rules), how many products, how they are sorted, on which sales channels buyers see it, picture. '
    + 'With collection: one of them whole, with its products in the order buyers see them (the SKU in Nexus beside each) and its words in the store\'s other languages; whereUsed adds the menus and discounts that point at it. '
    + 'seenOn empty = no buyer sees it. At most 50 at once; nextCursor gives the next page. '
    + 'The answer also names the store\'s own language and its sales channels: set-shop-collection needs both.',
  handler: (args, ctx) => guarded(async () => {
    const a = args as z.infer<typeof readInput>
    const shop = await openShop(a.accountId)
    if ('error' in shop) return { ok: false, error: `${shop.error}.`.replace(/\.\.$/, '.') }
    const store = { store: shop.name, accountId: shop.accountId, language: shop.language, languageName: languageName(shop.language), otherLanguages: shop.languages.filter((l) => l !== shop.language), currency: shop.currency, salesChannels: shop.channels.map((c) => c.name) }
    if (!a.collection) {
      const { rows, next } = await listCollections(shop, { search: a.search, first: a.limit, after: a.cursor })
      const collections = await readCollections(shop, rows.map((r) => r.id))
      return { ok: true, data: { ...store, collections: collections.map((c) => lineOf(shop, c, false)), ...(next ? { nextCursor: next } : {}), ...(collections.length ? {} : { note: a.search ? `No collection fits “${a.search}”.` : 'The store has no collection.' }) } }
    }
    const found = await findCollection(shop, a.collection)
    if ('error' in found) return { ok: false, error: `${found.error}.` }
    const c = found.collection
    const { rows, next } = await collectionProducts(shop, c.id, a.limit, a.cursor)
    const skus = await skusOf(shop.accountId, rows.map((p) => p.id))
    const inLanguages = a.cursor ? [] : await Promise.all(store.otherLanguages.slice(0, 8).map(async (language) => {
      const { words, old } = await wordsIn(shop, c.id, language)
      return { language, name: languageName(language), title: words.title, text: wordsOf(words.text) || null, seoTitle: words.seoTitle, seoText: words.seoText, ...(old.length ? { madeForOlderWords: old } : {}) }
    }))
    const used = a.whereUsed ? await usedIn(shop, c.id) : null
    const state = (p: StoreProduct) => (p.status === 'ACTIVE' ? {} : { buyersDoNotSeeIt: p.status === 'DRAFT' ? 'a draft in the store' : p.status.toLowerCase() })
    return {
      ok: true,
      data: {
        ...store, collection: lineOf(shop, c, true), ...(inLanguages.length ? { inOtherLanguages: inLanguages } : {}),
        productsInOrder: rows.map((p) => ({ sku: skus.get(p.id)?.sku ?? null, title: p.title, ...state(p), productId: skus.get(p.id)?.productId ?? null, shopifyId: p.id })), ...(next ? { nextCursor: next } : {}),
        ...(used ? { whereUsed: { menus: used.menus ?? 'Shopify did not say', discounts: used.discounts === null ? 'Shopify did not say' : used.discounts.length && !ctx.can(F.pricingView) ? `${count(used.discounts.length, 'discount')} (their names are for people who may see prices)` : used.discounts, homePage: 'Shopify does not tell Nexus this: look there' } } : {}),
        note: 'sku null = a product of the store that Nexus does not know.',
      },
    }
  }),
}

export const SHOP_COLLECTION_TOOLS: AgentTool[] = [shopCollections, setShopCollection]
