/**
 * Round 37 — shop-discounts (read) and set-shop-discount: the discount codes of the Shopify store.
 *
 * Everything is read live from the store and nothing of it is kept in Nexus. What a buyer sees waits for a person, always (person-locks.ts);
 * `end` is a brake and follows the business's switch. The change itself, the words and "what if no answer comes" are in
 * services/shopify/discounts.service.ts; what a code does to the prices is in services/shopify/discount-prices.ts.
 */
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { basisOf } from '../../automation/row-basis.js'
import { codeOnPrices, type CodePrices } from '../../shopify/discount-prices.js'
import {
  amount, changeCode, classOf, collectionsNamed as findCollections, createCode, deleteCode, discountByCode, discountsNamed, discountsThatCount, endCode, findDiscount, daysWords, givesWords, isShopTime, limitsWords, listDiscounts, momentOf, namesOf, namesOn, onWords, productsInCollections, sentence,
  startAgain, whenWords, WORKS_WITH, worksTogether, type CodeSettings, type DiscountKind, type Named, type Outcome, type Shop, type ShopDiscount,
} from '../../shopify/discounts.service.js'
import { shopFacts, shopGid, shopHeld, shopLacks, shopNumber, shopProductsOf, theShop } from '../../shopify/shop-door.js'
import { money } from '../../pricing/money-words.js'
import { personLockOf } from '../person-locks.js'
import { staleRefusal } from './stale-preview.js'
import type { AgentTool, ToolChange, ToolResult } from '../tool-types.js'

const NOTHING = 'Nothing was changed.'
const no = (why: string) => ({ no: `${why.replace(/\.$/, '')}. ${NOTHING}` })
type No = { no: string }
const isNo = (value: unknown): value is No => !!value && typeof value === 'object' && 'no' in value
const account = z.string().trim().min(1).max(64).optional().describe('the Shopify store account, when the business has more than one')

/** The store, or why it cannot be used. */
async function openShop(accountId: string | undefined, right: 'read_discounts' | 'write_discounts'): Promise<Shop | No> {
  const store = await theShop(accountId)
  if ('error' in store) return no(store.error)
  const lacks = await shopLacks(store.accountId, right)
  return lacks ? no(lacks) : shopFacts(store.accountId)
}
/** A read of the store that failed, in words. Our own refusals are answers, not errors, so what comes here is the store or the way to it. */
const unread = (error: unknown): ToolResult => ({ ok: false, error: `The store could not be read: ${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '').slice(0, 300)}. ${NOTHING}` })

// ── shop-discounts ────────────────────────────────────────────────────────────────────────────────────────────

const KIND_WORDS: Record<DiscountKind, string> = { percent: 'percent off', amount: 'amount of money off', 'free-shipping': 'free shipping', 'buy-get': 'buy some, get some', app: 'an offer of an app' }
const REVENUE = { salesWithIt: FIELDS.financialsRevenueView } as const
/** Our SKU beside each Shopify product; one that Nexus does not know has none. */
async function skusOf(accountId: string, gids: readonly string[]): Promise<Map<string, string>> {
  const ids = gids.map(shopNumber)
  const rows = ids.length ? await prisma.channelListing.findMany({ where: { channel: 'SHOPIFY', channelConnectionId: accountId, externalListingId: { in: [...ids, ...ids.map((id) => shopGid('Product', id))] }, product: { deletedAt: null } }, select: { externalListingId: true, product: { select: { sku: true, parent: { select: { sku: true } } } } } }) : []
  return new Map(rows.map((r) => [shopNumber(r.externalListingId), r.product.parent?.sku ?? r.product.sku]))
}
function rowOf(shop: Shop, d: ShopDiscount, now: Date) {
  const s = d.settings
  return {
    discountId: d.id, ...(d.code ? { code: d.code } : {}), ...(d.title !== d.code ? { name: d.title } : {}), automatic: d.automatic, state: d.state, says: sentence(shop, d, onWords(s, namesOn(d)), now),
    kind: KIND_WORDS[d.kind], ...(s.percent !== null ? { percent: s.percent } : {}), ...(s.amountOff !== null ? { amountOff: s.amountOff, onEachPiece: s.onEachPiece } : {}),
    firstDay: s.firstDay, lastDay: s.lastDay, minimumSum: s.minimumSum, minimumPieces: s.minimumPieces, timesInTotal: s.timesInTotal, ...(d.moreCodes && s.timesInTotal ? { timesCountFor: 'each code' } : {}), oncePerBuyer: s.oncePerBuyer,
    forWhom: d.buyers, worksWith: s.worksWith, used: d.used, ...(d.moreCodes ? { moreCodes: d.moreCodes } : {}), ...(d.maxShipping !== null ? { onlyShippingUpTo: d.maxShipping } : {}),
    ...(d.sales !== null ? { salesWithIt: d.sales } : {}),
  }
}

const readInput = z.object({
  accountId: account,
  discount: z.string().trim().min(1).max(255).optional().describe('one discount: its code (small and capital letters are the same) or its discountId. With everything of it: the products with our SKU, and what works together with it'),
  search: z.string().trim().min(1).max(100).optional().describe('a word of the code or the name, or its start'),
  show: z.enum(['works', 'planned', 'ended', 'works-or-planned', 'all']).default('all').describe('works (a buyer can use it now), planned (its first day is still to come), ended, works-or-planned, or all (default)'),
  type: z.enum(['code', 'automatic']).optional().describe('only codes that a buyer types, or only discounts that come by themselves'),
  limit: z.coerce.number().int().min(1).max(50).default(25).describe('how many (default 25, at most 50), the newest first'),
  cursor: z.string().min(1).max(500).optional().describe('nextCursor of the answer before, with the same search'),
})

const shopDiscounts: AgentTool = {
  name: 'shop-discounts',
  title: 'Discounts of the Shopify store',
  category: 'pricing',
  riskTier: 'low',
  readOnly: true,
  openWorld: true,
  requires: [F.pricingView, F.listingsView],
  restrictedFields: REVENUE,
  input: readInput,
  description:
    'The discount codes and the automatic discounts of the Shopify store, read live: what each one gives, on what, on which days (in the time of the store), from which sum or number of pieces, how often it may be used and how often it was, '
    + 'for whom, and which other kinds of discount it works with in one order. Search by a word, or name one by its code to see its products with our SKU and what works together with it. '
    + 'The number of uses comes a little late from Shopify. A sale price on a product is no discount here: price-sales shows those. set-shop-discount makes, changes and ends a code; an automatic discount is only read.',
  async handler(args): Promise<ToolResult> {
    const a = args as z.infer<typeof readInput>
    try {
      const shop = await openShop(a.accountId, 'read_discounts')
      if (isNo(shop)) return { ok: false, error: shop.no }
      const now = new Date()
      const head = { store: shop.name, accountId: shop.accountId, currency: shop.currency, timeZone: shop.timezone }
      if (a.discount) {
        const d = await findDiscount(shop, a.discount)
        if (!d) return { ok: false, error: `The store has no discount “${a.discount}”. Search for a word of it (search).` }
        const [skus, others] = await Promise.all([skusOf(shop.accountId, d.settings.products ?? []), discountsThatCount(shop)])
        return {
          ok: true,
          data: {
            ...head, discount: {
              ...rowOf(shop, d, now), createdAt: d.createdAt,
              ...(d.settings.products ? { products: d.productsNamed.map((p) => ({ title: p.title, sku: skus.get(shopNumber(p.id)) ?? null, shopifyId: shopNumber(p.id) })) } : {}),
              ...(d.settings.collections ? { collections: d.collectionsNamed.map((c) => ({ title: c.title, shopifyId: shopNumber(c.id) })) } : {}),
              ...(d.more ? { moreThanShown: true } : {}), ...(d.someSizes ? { onlySomeSizes: true } : {}),
              ...(d.settings.countries ? { countries: d.settings.countries, ...(d.settings.restOfWorld ? { restOfWorld: true } : {}) } : {}),
              worksTogetherWith: others.rows.filter((o) => o.id !== d.id && worksTogether({ classes: d.classes, worksWith: d.settings.worksWith }, o)).slice(0, 50).map((o) => o.title),
              ...(others.all ? {} : { notAllWereLookedAt: true }),
            },
          },
        }
      }
      const { rows, total, nextCursor } = await listDiscounts(shop, { words: a.search, show: a.show, type: a.type, limit: a.limit, cursor: a.cursor })
      return { ok: true, data: { ...head, total, discounts: rows.map((d) => rowOf(shop, d, now)), ...(nextCursor ? { nextCursor } : {}) } }
    } catch (error) { return unread(error) }
  },
}

// ── set-shop-discount: the request ────────────────────────────────────────────────────────────────────────────

const ACTIONS = ['create', 'change', 'end', 'start-again', 'delete'] as const
const time = z.string().trim().refine(isShopTime, 'a day as YYYY-MM-DD, or with an hour YYYY-MM-DD HH:MM')
const setInput = z.object({
  action: z.enum(ACTIONS).describe('create (a new code) · change (only what you name; the rest stays) · end (nobody can use it from now on) · start-again (a code that has ended) · delete (gone for good; end is enough nearly always)'),
  accountId: account,
  code: z.string().trim().min(1).max(255).optional().describe('create: what a buyer types, in the language of the store, e.g. ESTATE10: 2 to 50 letters, digits, - or _. Small and capital letters are the same'),
  discount: z.string().trim().min(1).max(255).optional().describe('all but create: the code, or its discountId from shop-discounts'),
  percent: z.number().positive().max(1000).optional().describe('so many percent off: 10 = 10 %. At most two digits after the point'),
  amountOff: z.number().positive().max(1_000_000).optional().describe('so much money off, in the money of the store; once in an order, shared over its pieces, unless onEachPiece'),
  onEachPiece: z.boolean().optional().describe('amountOff comes off every piece, not once in an order; only with products or collections'),
  freeShipping: z.literal(true).optional().describe('the parcel costs the buyer nothing'),
  products: z.array(z.string().trim().min(1).max(191)).min(1).max(250).optional().describe('only on these products: Nexus SKUs or ids (a size names its whole product), or Shopify ids (gid://shopify/Product/…). On change: the whole new list'),
  collections: z.array(z.string().trim().min(1).max(255)).min(1).max(100).optional().describe('only on the products in these collections of the store: title, handle or id. On change: the whole new list'),
  everything: z.literal(true).optional().describe('change: on everything again. A new code without products and collections is on everything'),
  minimumSum: z.number().positive().max(1_000_000).nullable().optional().describe('only for an order from this sum on; null = none'),
  minimumPieces: z.number().int().min(1).max(1000).nullable().optional().describe('only from so many pieces on; null = none. Not together with minimumSum'),
  timesInTotal: z.number().int().min(1).max(1_000_000).nullable().optional().describe('all buyers together can use it so often; null = no limit'),
  oncePerBuyer: z.boolean().optional().describe('each buyer can use it once'),
  firstDay: time.optional().describe('YYYY-MM-DD, in the time of the store: it works from 00:00 there (or YYYY-MM-DD HH:MM). Left out on create: from the yes on'),
  lastDay: time.nullable().optional().describe('YYYY-MM-DD: it works until 23:59:59 there (or YYYY-MM-DD HH:MM); null = no last day. start-again needs it'),
  worksWith: z.array(z.enum(WORKS_WITH)).max(3).optional().describe('which other discounts may count in the same order: product-discounts, order-discounts, free-shipping. Default none: then a buyer gets only the best one. The other discount must allow it too'),
  countries: z.array(z.string().trim().regex(/^[A-Za-z]{2}$/)).min(1).max(60).nullable().optional().describe('free shipping only to these countries (IT, DE …); null = to every country'),
  restOfWorld: z.boolean().optional().describe('change, free shipping with countries: false takes “and the rest of the world” away, true puts it back. Left out it stays as it is'),
  englishMeaning: z.string().trim().min(1).max(300).optional().describe('create: what the name of the code means in English, for the person who approves it; needed when the store is not in English'),
  endIfUsed: z.boolean().optional().describe('delete: when somebody used the code already, end it and keep it'),
})
type Args = z.infer<typeof setInput>

/** How a code stands in the store, as a recorded change keeps it: enough to put it back. */
interface CodeState extends Partial<CodeSettings> { did: (typeof ACTIONS)[number]; accountId: string; discountId: string; exists: boolean; code?: string; kind?: DiscountKind; /** Nexus can make it again as it was. */ whole?: boolean; /** It is on more products than can be read, or on single sizes: `products` is not all of it. */ cut?: boolean }
const OURS: readonly DiscountKind[] = ['percent', 'amount', 'free-shipping']
const isCut = (d: ShopDiscount) => d.more || d.someSizes
const stateOf = (accountId: string, did: CodeState['did'], d: ShopDiscount): CodeState => ({
  did, accountId, discountId: d.id, exists: true, code: d.code!, kind: d.kind, ...d.settings,
  whole: OURS.includes(d.kind) && d.buyers === 'everyone' && !d.moreCodes && !isCut(d) && d.maxShipping === null && !d.settings.restOfWorld, cut: isCut(d),
})
const gone = (accountId: string, did: CodeState['did'], discountId: string): CodeState => ({ did, accountId, discountId, exists: false })

interface Work { accountId: string; preview: Record<string, unknown>; /** The discounts that count together with it, in words, by their ids. */ says?: Record<string, string>; run: () => Promise<{ outcome: Outcome; before: CodeState | ((id: string) => CodeState); did: CodeState['did'] }> }
/** One of the five; `plan` adds the store. */
type Planned = Omit<Work, 'accountId'> | No
type Change = { from?: unknown; to: unknown }

const EMPTY_CODE: CodeSettings = {
  percent: null, amountOff: null, onEachPiece: false, freeShipping: false, products: null, collections: null, minimumSum: null, minimumPieces: null, timesInTotal: null, oncePerBuyer: false, firstDay: null, lastDay: null, worksWith: [], countries: null, restOfWorld: false,
}
/** Money and percent have two digits after the point: rounded before anything is checked or said. */
const two = (value: number) => Math.round(value * 100) / 100

/** Names of the ask → Shopify products, with their titles in the store. */
async function productsAsked(shop: Shop, refs: readonly string[]): Promise<{ products: Named[]; notes: string[] } | No> {
  const isGid = (ref: string) => /^gid:\/\/shopify\/Product\/\d+$/.test(ref)
  const named = refs.filter((r) => !isGid(r))
  const { found, unknown, notThere } = await shopProductsOf(shop.accountId, named)
  if (unknown.length) return no(`This business has no product ${unknown.slice(0, 5).join(', ')}`)
  if (notThere.length) return no(`${notThere.slice(0, 5).join(', ')}: not in this store as far as Nexus knows. Publish it there first, or name it by its Shopify id (gid://shopify/Product/…)`)
  const ids = [...new Set([...found.flatMap((f) => f.gids), ...refs.filter(isGid)])]
  const products = await namesOf(shop, ids)
  const lost = ids.filter((id) => !products.some((p) => p.id === id))
  if (lost.length) return no(`The store has no product ${lost.slice(0, 5).map(shopNumber).join(', ')} any more`)
  const oneSize = named.filter((ref) => !found.some((f) => f.productId === ref || f.sku === ref))
  return { products, notes: oneSize.length ? [`${oneSize.slice(0, 5).join(', ')}: one size. The code is on the whole product, with all its sizes and colours.`] : [] }
}

/** The settings as they will stand: the ask over what is there. */
async function settingsAsked(shop: Shop, given: Args, had: ShopDiscount | null): Promise<{ s: CodeSettings; names: ReturnType<typeof namesOn>; productsNamed: Named[]; collectionsNamed: Named[]; notes: string[] } | No> {
  const s: CodeSettings = { ...(had?.settings ?? EMPTY_CODE) }
  const a = { ...given, ...(given.percent === undefined ? {} : { percent: two(given.percent) }), ...(given.amountOff === undefined ? {} : { amountOff: two(given.amountOff) }), ...(given.minimumSum == null ? {} : { minimumSum: two(given.minimumSum) }) }
  const gives = [a.percent !== undefined, a.amountOff !== undefined, a.freeShipping === true].filter(Boolean).length
  if (gives > 1 || (!had && gives !== 1)) return no('Say one thing that the code gives: percent, amountOff or freeShipping')
  if (had && (a.freeShipping ? had.kind !== 'free-shipping' : gives === 1 && had.kind === 'free-shipping')) return no('A code cannot turn from free shipping into money off, or back. Make a new code and end this one')
  if (a.percent !== undefined) Object.assign(s, { percent: a.percent, amountOff: null, onEachPiece: false })
  if (a.amountOff !== undefined) Object.assign(s, { percent: null, amountOff: a.amountOff })
  if (a.freeShipping) s.freeShipping = true
  if (a.percent !== undefined && a.percent >= 100) return no('100 % off is a free thing. That is a person’s own act: make this code in Shopify')
  if (a.percent !== undefined && a.percent < 0.1) return no('Give at least 0.1 percent')
  if (a.amountOff !== undefined && a.amountOff < 0.01) return no('Give at least one cent')

  if ([a.products, a.collections, a.everything].filter(Boolean).length > 1) return no('Name products, or collections, or everything: one of them')
  let [productsNamed, collectionsNamed] = [had?.productsNamed ?? [], had?.collectionsNamed ?? []]
  let more = !!had && isCut(had)
  const notes: string[] = []
  if (a.products || a.collections || a.everything) {
    if (s.freeShipping) return no('Free shipping is for the whole order: it cannot be for some products only. A smallest sum or number of pieces can be set')
    if (more && !a.everything) return no('This code is on more products than Nexus reads, or on single sizes. Change what it is on in Shopify')
    if ((a.products && s.collections) || (a.collections && s.products)) return no('A code cannot move from products to collections, or back. Make a new code and end this one')
    productsNamed = []; collectionsNamed = []; more = false; s.products = null; s.collections = null
    if (a.products) {
      const asked = await productsAsked(shop, a.products)
      if (isNo(asked)) return asked
      productsNamed = asked.products; notes.push(...asked.notes); s.products = asked.products.map((p) => p.id)
    }
    if (a.collections) {
      const { found, problems } = await findCollections(shop, a.collections)
      if (problems.length) return no(problems.slice(0, 3).join('. '))
      collectionsNamed = found; s.collections = found.map((c) => c.id)
    }
  }
  if (a.onEachPiece !== undefined) s.onEachPiece = a.onEachPiece
  if (s.onEachPiece && s.amountOff === null) return no('onEachPiece belongs to amountOff')
  if (s.onEachPiece && !s.products && !s.collections) return no('An amount off every piece is only for named products or collections')

  if (a.minimumSum !== undefined) { s.minimumSum = a.minimumSum; if (a.minimumSum && a.minimumPieces === undefined) s.minimumPieces = null }
  if (a.minimumPieces !== undefined) { s.minimumPieces = a.minimumPieces; if (a.minimumPieces && a.minimumSum === undefined) s.minimumSum = null }
  if (s.minimumSum && s.minimumPieces) return no('A smallest sum or a smallest number of pieces: Shopify takes only one of them')
  if (a.timesInTotal !== undefined) s.timesInTotal = a.timesInTotal
  if (a.oncePerBuyer !== undefined) s.oncePerBuyer = a.oncePerBuyer
  if (a.firstDay !== undefined) s.firstDay = a.firstDay
  if (a.lastDay !== undefined) s.lastDay = a.lastDay
  if (a.worksWith) s.worksWith = WORKS_WITH.filter((w) => a.worksWith!.includes(w))
  if (s.freeShipping && s.worksWith.includes('free-shipping')) return no('Free shipping cannot work together with free shipping. Leave free-shipping out of worksWith')
  if (a.countries !== undefined) {
    if (!s.freeShipping) return no('Countries can only be named for free shipping')
    if (!a.countries) s.restOfWorld = false
    s.countries = a.countries && [...new Set(a.countries.map((c) => (c.toUpperCase() === 'UK' ? 'GB' : c.toUpperCase())))].sort()
  }
  if (a.restOfWorld !== undefined) {
    if (!s.countries) return no('restOfWorld belongs to free shipping with countries')
    s.restOfWorld = a.restOfWorld
  }
  return { s, names: { products: productsNamed.map((p) => p.title), collections: collectionsNamed.map((c) => c.title), more }, productsNamed, collectionsNamed, notes }
}

function daysRefusal(s: CodeSettings, zone: string, now: Date): string | null {
  const last = s.lastDay ? momentOf(s.lastDay, zone, 'last') : null
  if (last && last <= now) return `The last day (${whenWords(s.lastDay!, now)}, time of the store) is over already`
  if (last && s.firstDay && momentOf(s.firstDay, zone, 'first') >= last) return 'The last day is before the first day'
  return null
}

// ── What the person who approves reads ────────────────────────────────────────────────────────────────────────

/** Only for who may see margins: how the prices stand with the code. */
export const DISCOUNT_MONEY = { leaves: FIELDS.financialsMarginsView } as const
function leavesOf(p: CodePrices, currency: string) {
  const already = p.underFloor.filter((u) => u.already).length
  const count = (n: number) => (n === 1 ? '1 product' : `${n} products`)
  const words = [
    ...(p.underFloor.length ? [`With this code ${count(p.underFloor.length)} of ${p.products} ${p.underFloor.length === 1 ? 'stands' : 'stand'} under ${p.underFloor.length === 1 ? 'its' : 'their'} floor price${already ? ` (${already} of them also without the code)` : ''}.`] : []),
    ...(p.atALoss ? [`${count(p.atALoss)} ${p.atALoss === 1 ? 'brings' : 'bring'} less than ${p.atALoss === 1 ? 'it costs' : 'they cost'}.`] : []),
    ...(p.withoutCost ? [`${count(p.withoutCost)} ${p.withoutCost === 1 ? 'has' : 'have'} no cost in Nexus: nobody can say what is left there.`] : []),
  ]
  return {
    underFloor: p.underFloor.length, atALoss: p.atALoss, withoutCost: p.withoutCost, words: words.length ? words : ['No product falls under its floor price.'],
    ...(p.underFloor.length ? { worst: [...p.underFloor].sort((a, b) => a.withCodeCents - a.floorCents - (b.withCodeCents - b.floorCents)).slice(0, 5).map((u) => ({ product: u.product, withCode: money(u.withCodeCents, currency), floor: money(u.floorCents, currency) })) } : {}),
  }
}

/** Everything about the money of a code: examples, what falls under its floor, what works together with it, what to be careful about. */
async function moneyOf(shop: Shop, s: CodeSettings, self: string | null, now: Date): Promise<{ refusal: string | null; fields: Record<string, unknown>; warnings: string[]; /** Each of `together` in words, by its id. */ says: Record<string, string> }> {
  const zone = shop.timezone, from = s.firstDay ? momentOf(s.firstDay, zone, 'first') : now, to = s.lastDay ? momentOf(s.lastDay, zone, 'last') : null
  const inCollections = s.collections ? await productsInCollections(shop, s.collections) : null
  const gids = s.products ?? inCollections?.ids ?? null
  const [prices, live] = await Promise.all([codeOnPrices(shop, gids, s, now), discountsThatCount(shop)])
  // Only what a buyer can use on a day of this code.
  const others = live.rows.filter((d) => d.id !== self && (!to || d.from <= to) && (!d.to || d.to >= from))
  const counting = others.filter((d) => worksTogether({ classes: [classOf(s)], worksWith: s.worksWith }, d))
  const together = await discountsNamed(shop, counting.slice(0, TOGETHER_MAX).map((d) => d.id))
  const instead = others.filter((d) => d.automatic && !counting.includes(d))
  const cheapest = [...prices.free].sort((a, b) => a.priceCents - b.priceCents)[0]
  const off = s.percent !== null ? `${s.percent} %` : amount(s.amountOff ?? 0, shop.currency)
  const refusal = !cheapest ? null
    : `With ${off} off, ${prices.free.length === 1 ? 'one product costs' : `${prices.free.length} products cost`} a buyer nothing (“${cheapest.product}” costs ${money(cheapest.priceCents, shop.currency)}). A free thing is a person’s own act in Shopify. Take a smaller ${s.percent !== null ? 'percent' : `amount${s.onEachPiece ? ' or other products' : `, or a smallest sum above ${off} (minimumSum)`}`}`
  const inSale = prices.examples.filter((e) => e.sale)
  return {
    refusal, says: Object.fromEntries(counting.map((c) => { const d = together.find((t) => t.id === c.id); return [c.id, d ? sentence(shop, d, onWords(d.settings, namesOn(d)), now) : `“${c.title}”.`] })),
    fields: {
      ...(s.freeShipping ? {} : {
        examples: prices.examples.map((e) => ({
          product: e.product, sku: e.sku, price: money(e.priceCents, shop.currency),
          ...(e.sale ? { inTheSale: `${money(e.sale.priceCents, shop.currency)}${e.sale.runs ? '' : ` from ${whenWords(e.sale.from, now)}`}${e.sale.until ? ` until ${whenWords(e.sale.until, now)}` : ''}` } : {}), withTheCode: money(e.withCodeCents, shop.currency),
        })),
        leaves: leavesOf(prices, shop.currency),
      }),
      totals: { productsWithAPrice: prices.products, worksTogetherWith: counting.length },
      worksTogetherWith: together.slice(0, 10).map((d) => sentence(shop, d, onWords(d.settings, namesOn(d)), now)),
      // Each of them with a mark of what it gives: a new one, or one that gives something else, stops the run (`moreTogether`).
      together: counting.map((c) => { const d = together.find((t) => t.id === c.id); return d ? `${c.id} ${basisOf({ ...d.settings, firstDay: null, lastDay: null, timesInTotal: null }).slice(0, 8)}` : c.id }),
    },
    warnings: [
      ...(counting.length ? [`It works together with ${counting.length === 1 ? 'another discount' : `${counting.length} other discounts`}: a buyer gets both in one order (${counting.slice(0, 5).map((d) => (d.automatic ? `“${d.title}”` : d.title)).join(', ')}${counting.length > 5 ? ', …' : ''}).`] : []),
      ...(live.all ? [] : ['Not all codes were looked at: the store has over 1,000 that work or are planned, and only the newest 1,000 were asked if they work together with this one.']),
      ...(instead.length ? [`${instead.length === 1 ? 'An automatic discount runs' : 'Automatic discounts run'} in these days (${instead.slice(0, 5).map((d) => `“${d.title}”`).join(', ')}) and ${instead.length === 1 ? 'does' : 'do'} not work together with it: a buyer gets only the better one.`] : []),
      ...(inSale.length && !s.freeShipping ? ['Some products are in a sale: the code comes off the sale price.'] : []),
      ...(s.freeShipping ? [] : ['A sale that still waits for a yes is not in these prices.']),
      ...(!prices.products && !s.freeShipping ? ['Nexus knows no price of these products in this store, so it cannot show an example.'] : []),
      ...(inCollections?.more ? ['A collection has more than 1,000 products: only the first 1,000 were looked at.'] : []),
    ],
  }
}

/** `starts`: the request sets when it begins. */
function careful(s: CodeSettings, { currency, timezone }: Shop, now: Date, starts = true): string[] {
  return [
    ...(s.percent !== null && s.percent > 50 ? [`${s.percent} % is more than half of the price.`] : []),
    ...(s.lastDay ? [] : ['It has no last day: it works until somebody ends it.']),
    ...(!s.timesInTotal && !s.oncePerBuyer ? ['Nothing limits how often it is used: everyone who knows it can use it again and again.'] : []),
    ...(starts && s.firstDay && momentOf(s.firstDay, timezone, 'first') <= now ? ['Its first day is today or over: it works as soon as this is approved.'] : []),
    ...(s.freeShipping && !s.countries ? ['It is free to every country: the business pays the far parcels too. countries can name the ones you want.'] : []),
    ...(s.minimumSum && s.amountOff !== null && s.amountOff > s.minimumSum / 2 ? [`${amount(s.amountOff, currency)} is more than half of the smallest order (${amount(s.minimumSum, currency)}).`] : []),
  ]
}
const NAMES_MAX = 20
const allNames = (names: readonly string[], more = false) => `${names.slice(0, NAMES_MAX).join(', ')}${names.length > NAMES_MAX ? ` and ${more ? 'over ' : ''}${names.length - NAMES_MAX} more` : more ? ' and more' : ''}`
/** What the code is on, every name of it: the sentence above names three. */
const onLines = (names: ReturnType<typeof namesOn>): Record<string, Change> => ({ ...(names.products.length ? { Products: { to: allNames(names.products, names.more) } } : {}), ...(names.collections.length ? { Collections: { to: allNames(names.collections, names.more) } } : {}) })
const worksWords = (s: CodeSettings) => (s.worksWith.length ? s.worksWith.map((w) => ({ 'product-discounts': 'discounts on products', 'order-discounts': 'discounts on the order', 'free-shipping': 'free shipping' })[w]).join(', ') : 'nothing else')
const daysField = (s: CodeSettings, zone: string) => ({ first: s.firstDay ?? 'from the yes on', last: s.lastDay ?? 'no last day', timeZone: zone })

/** What changes, one line for each thing. */
function changesOf(code: string, kind: DiscountKind, from: { s: CodeSettings; d: ShopDiscount }, to: { s: CodeSettings; kind: DiscountKind; names: ReturnType<typeof namesOn>; products: Named[]; collections: Named[] }, currency: string, now: Date): Record<string, Change> {
  const out: Record<string, Change> = {}
  const put = (label: string, was: string, is: string) => { if (was !== is) out[`${code}: ${label}`] = { from: was, to: is } }
  put('a buyer gets', givesWords(kind, from.s, currency, onWords(from.s, namesOn(from.d))), givesWords(to.kind, to.s, currency, onWords(to.s, to.names)))
  const had = [...from.d.productsNamed, ...from.d.collectionsNamed], will = [...to.products, ...to.collections]
  const [added, off] = [will.filter((w) => !had.some((h) => h.id === w.id)), had.filter((h) => !will.some((w) => w.id === h.id))]
  const listed = (names: Named[]) => allNames(names.map((n) => n.title))
  if (added.length && had.length) out[`${code}: now also on`] = { to: listed(added) }
  if (off.length && will.length) out[`${code}: no longer on`] = { to: listed(off) }
  const day = (text: string | null, none: string) => (text ? whenWords(text, now) : none)
  put('first day', day(from.s.firstDay, 'at once'), day(to.s.firstDay, 'at once'))
  put('last day', day(from.s.lastDay, 'none'), day(to.s.lastDay, 'none'))
  put('for an order from', from.s.minimumSum ? amount(from.s.minimumSum, currency) : 'any sum', to.s.minimumSum ? amount(to.s.minimumSum, currency) : 'any sum')
  put('from so many pieces on', String(from.s.minimumPieces ?? 'any number'), String(to.s.minimumPieces ?? 'any number'))
  put(from.d.moreCodes ? 'how often each code' : 'how often in total', String(from.s.timesInTotal ?? 'no limit'), String(to.s.timesInTotal ?? 'no limit'))
  put('once per buyer', from.s.oncePerBuyer ? 'yes' : 'no', to.s.oncePerBuyer ? 'yes' : 'no')
  put('works together with', worksWords(from.s), worksWords(to.s))
  return out
}

// ── The five things it can do ─────────────────────────────────────────────────────────────────────────────────

const CODE_NAME = /^[\p{L}\p{N}][\p{L}\p{N}_-]{1,49}$/u
async function planCreate(shop: Shop, a: Args, now: Date): Promise<Planned> {
  const code = a.code
  if (!code) return no('Give the new code (code)')
  if (!CODE_NAME.test(code)) return no('A code is 2 to 50 letters, digits, - or _, without a space')
  if (!/^en\b/i.test(shop.language) && !a.englishMeaning) return no(`The store is in “${shop.language}”: say what the name ${code} means in English (englishMeaning), for the person who approves it`)
  const asked = await settingsAsked(shop, a, null)
  if (isNo(asked)) return asked
  const { s, names, notes } = asked
  const wrong = daysRefusal(s, shop.timezone, now)
  if (wrong) return no(wrong)
  const there = await discountByCode(shop, code)
  if (there) return no(`The store has the code ${there.code ?? code} already (small and capital letters are the same). ${sentence(shop, there, onWords(there.settings, namesOn(there)), now)} It ${{ works: 'works now', planned: 'is planned', ended: 'has ended' }[there.state]}. Take another name, or change that one`)
  const cash = await moneyOf(shop, s, null, now)
  if (cash.refusal) return no(cash.refusal)
  const kind: DiscountKind = s.freeShipping ? 'free-shipping' : s.percent !== null ? 'percent' : 'amount'
  const gives = givesWords(kind, s, shop.currency, onWords(s, names)), limits = limitsWords(s, shop.currency)
  return {
    preview: {
      summary: sentence(shop, { code, title: code, kind, settings: s, buyers: 'everyone' }, onWords(s, names), now), code, gives, days: daysField(s, shop.timezone),
      changes: {
        'New discount code': { to: code }, 'A buyer gets': { to: gives }, ...onLines(names), Days: { to: `${daysWords(s, now)} (time of the store, ${shop.timezone})` }, 'For whom': { to: 'everyone who types it' },
        ...(limits.length ? { Limits: { to: limits.join(', ') } } : {}), 'Works together with': { to: worksWords(s) }, ...(a.englishMeaning ? { 'The name means': { to: a.englishMeaning } } : {}),
      },
      ...cash.fields, warnings: [...careful(s, shop, now), ...cash.warnings, ...notes], basis: basisOf({ code, ...s }),
    },
    says: cash.says,
    run: async () => ({ outcome: await createCode(shop, code, s, new Date()), before: (id) => gone(shop.accountId, 'create', id), did: 'create' }),
  }
}

/** The code that is meant, or why it cannot be. */
async function theCode(shop: Shop, a: Args): Promise<ShopDiscount | No> {
  if (!a.discount) return no('Name the code (discount)')
  const d = await findDiscount(shop, a.discount)
  if (!d) return no(`The store has no discount code “${a.discount}”. shop-discounts shows them`)
  if (d.automatic) return no(`“${d.title}” is an automatic discount. Nexus only reads those: a person changes it in Shopify`)
  return d
}

const CHANGES = ['percent', 'amountOff', 'onEachPiece', 'freeShipping', 'products', 'collections', 'everything', 'minimumSum', 'minimumPieces', 'timesInTotal', 'oncePerBuyer', 'firstDay', 'lastDay', 'worksWith', 'countries', 'restOfWorld'] as const
async function planChange(shop: Shop, a: Args, now: Date): Promise<Planned> {
  if (a.code) return no('A code keeps its name. Make a new code and end this one')
  if (!CHANGES.some((k) => a[k] !== undefined)) return no('Say what changes')
  const d = await theCode(shop, a)
  if (isNo(d)) return d
  if (!OURS.includes(d.kind)) return no(`${d.code} is ${d.kind === 'app' ? 'an offer of an app' : 'an offer “buy some, get some”'}: a person changes it in Shopify. It can be ended here`)
  if (d.state === 'ended') return no(`${d.code} has ended. start-again lets it work once more; what it gives can be changed then`)
  const asked = await settingsAsked(shop, a, d)
  if (isNo(asked)) return asked
  const { s, names, notes } = asked
  const wrong = daysRefusal(s, shop.timezone, now)
  if (wrong) return no(`${wrong}. To stop the code, use end`)
  const kind: DiscountKind = s.freeShipping ? 'free-shipping' : s.percent !== null ? 'percent' : 'amount'
  const changes = changesOf(d.code!, d.kind, { s: d.settings, d }, { s, kind, names, products: asked.productsNamed, collections: asked.collectionsNamed }, shop.currency, now)
  if (!Object.keys(changes).length) return no(`${d.code} is like this already`)
  const cash = await moneyOf(shop, s, d.id, now)
  // What a person made in Shopify may give something for nothing: its days can still be changed. Only this request may not make it so.
  const pricesMove = ['percent', 'amountOff', 'onEachPiece', 'products', 'collections', 'everything', 'minimumSum', 'minimumPieces'].some((k) => a[k as keyof Args] !== undefined)
  if (cash.refusal && pricesMove) return no(cash.refusal)
  const before = stateOf(shop.accountId, 'change', d)
  return {
    preview: {
      summary: `Change the code ${d.code}: ${Object.entries(changes).slice(0, 4).map(([k, v]) => `${k.replace(`${d.code}: `, '')} ${v.from === undefined ? '' : `${v.from} → `}${v.to}`).join('; ')}. Then: ${sentence(shop, { ...d, kind, settings: s }, onWords(s, names), now)}`,
      code: d.code, discountId: d.id, gives: givesWords(kind, s, shop.currency, onWords(s, names)), days: daysField(s, shop.timezone), changes, used: d.used, ...cash.fields,
      warnings: [...careful(s, shop, now, a.firstDay !== undefined), ...(isCut(d) && (a.products || a.collections || a.everything) ? ['It is on more products than Nexus can read, or on single sizes. That list is not kept: this change cannot be undone here.'] : []), ...(!d.moreCodes && s.timesInTotal && d.used >= s.timesInTotal ? [`It was used ${d.used} times already: with ${s.timesInTotal} times in total nobody can use it any more.`] : []), ...(d.buyers === 'everyone' ? [] : [`It is for ${d.buyers}: that stays.`]), ...allCodes(d, 'change'), ...cash.warnings, ...notes],
      basis: basisOf({ before, s }),
    },
    says: cash.says,
    run: async () => ({ outcome: await changeCode(shop, d, s, new Date()), before, did: 'change' }),
  }
}

const allCodes = (d: ShopDiscount, what: string) => (d.moreCodes ? [`${d.moreCodes + 1} codes belong to this discount: all of them ${what}.`] : [])
async function planEnd(shop: Shop, d: ShopDiscount, now: Date, why?: string): Promise<Planned> {
  if (d.state === 'ended') return no(`${d.code} has ended already`)
  const before = stateOf(shop.accountId, 'end', d)
  const says = sentence(shop, d, onWords(d.settings, namesOn(d)), now)
  return {
    preview: {
      summary: `${why ?? ''}End the code ${d.code}: from now on nobody can use it. (${says.replace(/\.$/, '')}.)`, does: 'end', code: d.code, discountId: d.id, used: d.used,
      changes: { [`${d.code}`]: { from: d.state === 'works' ? 'works' : 'planned', to: 'ended' } },
      warnings: ['Orders that were bought with it keep their discount.', ...(d.kind === 'app' ? ['It is an offer of an app: Nexus cannot start it again, a person can in Shopify.'] : []), ...allCodes(d, 'end')],
      // A brake: it ends the code also when somebody changed it since.
      basis: basisOf({ id: d.id }),
    },
    run: async () => ({ outcome: await endCode(shop, d), before, did: 'end' }),
  }
}

async function planStart(shop: Shop, a: Args, now: Date): Promise<Planned> {
  const other = CHANGES.find((k) => k !== 'firstDay' && k !== 'lastDay' && a[k] !== undefined)
  if (other) return no('start-again only sets the days. Change the rest after it')
  const d = await theCode(shop, a)
  if (isNo(d)) return d
  if (d.state !== 'ended') return no(`${d.code} ${d.state === 'works' ? 'works already' : 'is planned already'}. change moves its days`)
  if (d.kind === 'app') return no(`${d.code} is an offer of an app: a person starts it again in Shopify`)
  if (a.lastDay === undefined) return no('Say its new last day (lastDay), or null for no last day')
  const s = { ...d.settings, lastDay: a.lastDay, firstDay: a.firstDay ?? d.settings.firstDay }
  if (s.percent !== null && s.percent >= 100) return no('100 % off is a free thing. That is a person’s own act: start this code again in Shopify')
  const wrong = daysRefusal(s, shop.timezone, now)
  if (wrong) return no(wrong)
  const cash = OURS.includes(d.kind) ? await moneyOf(shop, s, d.id, now) : { refusal: null, fields: {}, warnings: [], says: {} }
  if (cash.refusal) return no(cash.refusal)
  const before = stateOf(shop.accountId, 'start-again', d)
  const says = sentence(shop, { ...d, settings: s }, onWords(s, namesOn(d)), now)
  return {
    preview: {
      summary: `Start the code ${d.code} again. ${says}`, code: d.code, discountId: d.id, gives: givesWords(d.kind, s, shop.currency, onWords(s, namesOn(d))), days: daysField(s, shop.timezone), used: d.used,
      changes: { [`${d.code}`]: { from: 'ended', to: `${daysWords(s, now)} (time of the store, ${shop.timezone})` }, ...onLines(namesOn(d)) }, ...cash.fields,
      warnings: [...careful(s, shop, now), ...(!d.moreCodes && s.timesInTotal && d.used >= s.timesInTotal ? [`It was used ${d.used} times already, and ${s.timesInTotal} is its limit: nobody can use it until the limit is higher.`] : d.used ? [`It was used ${d.used} times before: those count.`] : []), ...cash.warnings],
      basis: basisOf({ before, s }),
    },
    says: cash.says,
    run: async () => ({ outcome: await startAgain(shop, d, { firstDay: a.firstDay ?? null, lastDay: s.lastDay }, new Date()), before, did: 'start-again' }),
  }
}

async function planDelete(shop: Shop, a: Args, now: Date): Promise<Planned> {
  const d = await theCode(shop, a)
  if (isNo(d)) return d
  const times = d.used === 1 ? 'once' : `${d.used} times`
  if (a.endIfUsed && d.used) return d.state === 'ended' ? no(`${d.code} was used ${times}, so it is not deleted, and it has ended already`) : planEnd(shop, d, now, `The code was used ${times}, so it is not deleted. `)
  const before = stateOf(shop.accountId, 'delete', d)
  return {
    preview: {
      summary: `Delete the code ${d.code} for good. (${sentence(shop, d, onWords(d.settings, namesOn(d)), now).replace(/\.$/, '')}; used ${times === '0 times' ? 'by nobody' : times}.)`, does: 'delete', code: d.code, discountId: d.id, used: d.used,
      changes: { [`${d.code}`]: { from: { works: 'works', planned: 'planned', ended: 'ended' }[d.state], to: 'deleted' } },
      warnings: ['A deleted code does not come back. It can only be made again, and then it counts its uses from 0.', ...(d.used ? [`It was used ${times}. Orders keep their discount, but Shopify can no longer show what the code sold. To end it is enough.`] : []), ...allCodes(d, 'go'), ...(before.whole ? [] : ['Nexus cannot make it again as it is: it has something that only Shopify can set.'])],
      basis: basisOf(before),
    },
    run: async () => ({ outcome: await deleteCode(shop, d), before, did: 'delete' }),
  }
}

async function plan(a: Args): Promise<Work | No> {
  const shop = await openShop(a.accountId, 'write_discounts')
  if (isNo(shop)) return shop
  const now = new Date()
  // To end or to delete sets nothing: a wish that goes with it would be lost without a word.
  if ((a.action === 'end' || a.action === 'delete') && CHANGES.some((k) => a[k] !== undefined)) return no(`${a.action} changes nothing else. A new last day is a change`)
  const work: Planned = a.action === 'create' ? await planCreate(shop, a, now) : a.action === 'change' ? await planChange(shop, a, now) : a.action === 'start-again' ? await planStart(shop, a, now) : a.action === 'delete' ? await planDelete(shop, a, now) : await (async () => {
    const d = await theCode(shop, a)
    return isNo(d) ? d : planEnd(shop, d, now)
  })()
  if (isNo(work)) return work
  const held = shopHeld()
  return { ...work, accountId: shop.accountId, preview: { action: a.action, store: shop.name, currency: shop.currency, ...work.preview, order: Object.keys(work.preview.changes ?? {}), warnings: [...(held ? [`${held}.`] : []), ...((work.preview.warnings as string[] | undefined) ?? [])] } }
}

/** So many discounts that count together are read with all they give; of the others the name is kept. */
const TOGETHER_MAX = 100
/**
 * Another discount that counts together with this code and that nobody was told of: made since the ask, or giving something else since. A buyer would
 * get both in one order, so the run stops and says which. One that is gone since is no reason.
 */
function moreTogether(told: unknown, work: Work): string | null {
  const [then, fresh] = [(told as { together?: unknown } | null | undefined)?.together, work.preview.together]
  if (!Array.isArray(then) || !Array.isArray(fresh)) return null
  const added = (fresh as string[]).filter((one) => !then.includes(one)).map((one) => one.split(' ')[0])
  if (!added.length) return null
  return `Not changed: since this was asked, ${added.length === 1 ? 'another discount works' : `${added.length} other discounts work`} together with it, and a buyer would get both in one order. ${added.slice(0, 3).map((id) => work.says?.[id] ?? '').join(' ')} Ask again, so that a person sees them together`
}

/** What must still be so when it runs. `basis` holds every setting before and after. The prices move every day: they are shown, and are no reason to refuse. */
export const DISCOUNT_FIELDS = ['action', 'does', 'code', 'gives', 'days', 'basis'] as const

const setShopDiscount: AgentTool = {
  name: 'set-shop-discount',
  title: 'Discount code of the Shopify store',
  category: 'pricing',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPersonFor: personLockOf('set-shop-discount'),
  // A buyer can write "give me a code for 50 %". To end one costs nothing.
  afterOutsideWords: (args) => args.action !== 'end',
  openWorld: true,
  // What buyers bought with a code stays bought.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  requires: [F.listingsEdit, F.pricingEdit],
  restrictedFields: DISCOUNT_MONEY,
  input: setInput,
  description:
    'Make, change, end, start again or delete a discount code of the Shopify store: percent, an amount of money, or free shipping, for everyone who types it. '
    + 'On everything, on products or on collections; from a smallest sum or number of pieces; how often in total, once per buyer; first and last day in the time of the store. '
    + 'The name of a code is read by buyers: write it in the language of the store (shop-discounts and the preview say the store), and give englishMeaning when that is not English. '
    + 'The preview shows real products with the price before and after, what works together with it, and what to be careful about; tell the person these. Give a last day and a limit unless the person wants none. '
    + 'A person approves every create, change, start-again and delete in Nexus, always. end stops a code and follows the setting of the business. 100 % off, a code for certain customers, and automatic discounts are made by a person in Shopify. '
    + 'Name everything of one code in ONE call. To make a product itself cheaper for everybody, without a code: set-price-sale. If the answer says it is not sure, look with shop-discounts and do not ask a second time.',
  async handler(args): Promise<ToolResult> {
    try {
      const work = await plan(args as Args)
      return isNo(work) ? { ok: false, error: work.no } : { ok: true, preview: work.preview }
    } catch (error) { return unread(error) }
  },
  async execute(args, ctx): Promise<ToolResult> {
    let work: Work | No
    try { work = await plan(args as Args) } catch (error) { return unread(error) }
    if (isNo(work)) return { ok: false, error: work.no }
    const stale = staleRefusal(ctx.approvedPreview, work.preview, DISCOUNT_FIELDS, 'the code or the store')
    if (stale) return { ok: false, error: stale }
    const more = moreTogether(ctx.approvedPreview, work)
    if (more) return { ok: false, error: more }
    const held = shopHeld()
    if (held) return { ok: false, error: `${held}. ${NOTHING}` }
    const { outcome, before, did } = await work.run()
    const { accountId } = work
    const from = typeof before === 'function' ? before(outcome.now?.id ?? '') : before
    const after = outcome.now ? stateOf(accountId, did, outcome.now) : outcome.state === 'DONE' ? gone(accountId, did, from.discountId) : null
    const moved = !!after && basisOf(after) !== basisOf(from)
    const change: { change?: ToolChange } = moved ? { change: { before: from, after } } : {}
    if (outcome.state === 'REFUSED') return { ok: false, error: `${outcome.words}. ${NOTHING}` }
    // Not sure, or done otherwise than asked: with a change it is "partly run", and approval-status tells these words.
    if (outcome.state !== 'DONE' || outcome.not.length) return { ok: false, error: outcome.words, ...change }
    return { ok: true, data: { words: `${outcome.words}.`, code: outcome.now?.code ?? from.code, discountId: outcome.now?.id ?? from.discountId, state: outcome.now?.state ?? 'deleted' }, ...change }
  },
  undo: {
    async current(change) {
      const { accountId, discountId, did } = change.after as CodeState
      const shop = await openShop(accountId, 'read_discounts')
      if (isNo(shop)) throw new Error(shop.no)
      const d = await findDiscount(shop, shopGid('DiscountNode', discountId))
      return d ? stateOf(accountId, did, d) : gone(accountId, did, discountId)
    },
    request(change) {
      const [before, after] = [change.before as CodeState, change.after as CodeState]
      const ask = (args: Partial<Args>) => ({ tool: 'set-shop-discount', args: { accountId: after.accountId, ...args } as Record<string, unknown> })
      if (!before.exists) return ask({ action: 'delete', discount: after.discountId, endIfUsed: true })
      if (!after.exists) {
        return before.whole ? ask({ action: 'create', code: before.code, ...settingsArgs(before), englishMeaning: 'The code that was there before, made again.' }) : { refusal: 'The code is deleted, and it had something that only Shopify can set. A person makes it again in Shopify.' }
      }
      if (after.did === 'end') return before.kind === 'app' ? { refusal: 'This code is an offer of an app: a person starts it again in Shopify.' } : ask({ action: 'start-again', discount: after.discountId, firstDay: before.firstDay!, lastDay: before.lastDay ?? null })
      if (after.did === 'start-again') return ask({ action: 'end', discount: after.discountId })
      const back = settingsArgs(before, after)
      if (before.cut && (back.products || back.collections || back.everything)) return { refusal: 'This code was on more products than Nexus can read, or on single sizes, and that list was not kept. A person sets it in Shopify.' }
      return ask({ action: 'change', discount: after.discountId, ...back })
    },
  },
}

/** The settings as a request names them; with `now`, only what is otherwise there. */
function settingsArgs(s: CodeState, now?: CodeState): Partial<Args> {
  const moved = (...keys: Array<keyof CodeSettings>) => !now || keys.some((k) => basisOf(s[k] ?? null) !== basisOf(now[k] ?? null))
  return {
    ...(moved('percent', 'amountOff', 'onEachPiece') && !s.freeShipping ? (s.percent != null ? { percent: s.percent } : { amountOff: s.amountOff!, onEachPiece: !!s.onEachPiece }) : {}),
    ...(!now && s.freeShipping ? { freeShipping: true as const } : {}),
    ...(moved('products', 'collections') && !s.freeShipping ? (s.products ? { products: s.products } : s.collections ? { collections: s.collections } : now ? { everything: true as const } : {}) : {}),
    ...(moved('minimumSum', 'minimumPieces') ? { minimumSum: s.minimumSum ?? null, minimumPieces: s.minimumPieces ?? null } : {}),
    ...(moved('timesInTotal') ? { timesInTotal: s.timesInTotal ?? null } : {}), ...(moved('oncePerBuyer') ? { oncePerBuyer: !!s.oncePerBuyer } : {}),
    ...(moved('firstDay') && s.firstDay ? { firstDay: s.firstDay } : {}), ...(moved('lastDay') ? { lastDay: s.lastDay ?? null } : {}),
    ...(moved('worksWith') ? { worksWith: s.worksWith ?? [] } : {}), ...(s.freeShipping && moved('countries', 'restOfWorld') ? { countries: s.countries ?? null, ...(s.countries ? { restOfWorld: !!s.restOfWorld } : {}) } : {}),
  }
}

export const SHOP_DISCOUNT_TOOLS: AgentTool[] = [shopDiscounts, setShopDiscount]
