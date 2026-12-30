/**
 * Round 37 — the discounts of a Shopify store, live (Admin GraphQL 2026-07): read all of them; make, change, end, start again and delete a CODE.
 * An automatic discount is read, never written.
 *
 *   - A code of ours takes a percent or an amount off, or makes the shipping free. The other kinds ("buy some, get some", an offer of an app)
 *     are read; such a code can be ended.
 *   - Days are days of the store: the first from 00:00:00, the last until 23:59:59 there. `firstDay` and `lastDay` are texts in the store's
 *     time ("2027-01-15", or "2027-01-15 18:30:00" when a person set an hour in Shopify), so what stood there can be put back to the second.
 *   - One change is sent ONCE (`sendToShop`). When no clear answer comes, the store is read and that is what is said. Nothing is sent again.
 *   - The change is compared with what the store then says (`differences`): a buyer sees that, not what we asked for.
 *
 * NEVER RUN AGAINST A REAL SHOP YET. Certain from Shopify's own description: every operation, field and value. Not in there, so look at these
 * first in a test shop:
 *   1. `discountCodeDeactivate` puts the last day to now (EXPIRED) and keeps the first; `discountCodeActivate` takes the last day away. That is
 *      why "start again" sets the days first and presses Activate only when the store still says EXPIRED;
 *   2. a minimum goes away with `null` in both of its parts;
 *   3. a discount has the same number as DiscountNode and as DiscountCodeNode.
 */
import { addDays, isDay, startOf } from '../numbers/period.js'
import { dayWords } from '../pricing/days-words.js'
import { money } from '../pricing/money-words.js'
import { sendToShop, shopGid, shopNumber, type ShopFacts, type ShopAnswer } from './shop-door.js'
import type { ShopifyGraphql } from './admin-client.js'

export type Shop = ShopFacts & { graphql: ShopifyGraphql }
export type DiscountKind = 'percent' | 'amount' | 'free-shipping' | 'buy-get' | 'app'
export const WORKS_WITH = ['product-discounts', 'order-discounts', 'free-shipping'] as const
export type WorksWith = (typeof WORKS_WITH)[number]
export interface Named { id: string; title: string }

/** What can be set, as an undo keeps it. `products` and `collections`: ids of Shopify; both null = everything. */
export interface CodeSettings {
  percent: number | null
  /** In the store's money. */
  amountOff: number | null
  onEachPiece: boolean
  freeShipping: boolean
  products: string[] | null
  collections: string[] | null
  minimumSum: number | null
  minimumPieces: number | null
  timesInTotal: number | null
  oncePerBuyer: boolean
  /** Null: from the moment it is made. */
  firstDay: string | null
  /** Null: no last day. */
  lastDay: string | null
  worksWith: WorksWith[]
  /** Free shipping only to these countries; null = everywhere. */
  countries: string[] | null
  /** With `countries`: also to those that stand in no shipping zone of the store. An old setting of Shopify: kept, never set by us anew. */
  restOfWorld: boolean
}
export interface ShopDiscount {
  id: string
  automatic: boolean
  /** Null: an automatic one. */
  code: string | null
  /** A discount can have many codes. */
  moreCodes: number
  title: string
  kind: DiscountKind
  state: 'works' | 'planned' | 'ended'
  settings: CodeSettings
  productsNamed: Named[]
  collectionsNamed: Named[]
  /** The lists above are cut. */
  more: boolean
  /** It is on single sizes of a product, not on whole products. */
  someSizes: boolean
  /** "everyone", or who. */
  buyers: string
  maxShipping: number | null
  classes: string[]
  used: number
  sales: number | null
  createdAt: string
}

// ── What is asked of Shopify ──────────────────────────────────────────────────────────────────────────────────

const SAME = 'title status startsAt endsAt createdAt asyncUsageCount discountClasses context { __typename } combinesWith { orderDiscounts productDiscounts shippingDiscounts }'
const MINIMUM = 'minimumRequirement { __typename ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity } ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount } } }'
const VALUE = 'value { __typename ... on DiscountPercentage { percentage } ... on DiscountAmount { appliesOnEachItem amount { amount } } }'
const FEW = 'items { __typename ... on DiscountProducts { products(first: 5) { nodes { id title } pageInfo { hasNextPage } } productVariants(first: 1) { nodes { id } } } ... on DiscountCollections { collections(first: 5) { nodes { id title } pageInfo { hasNextPage } } } }'
const MANY = 'items { __typename ... on DiscountProducts { products(first: 250) { nodes { id title } pageInfo { hasNextPage } } productVariants(first: 1) { nodes { id } } } ... on DiscountCollections { collections(first: 100) { nodes { id title } pageInfo { hasNextPage } } } }'
const SHIPPING = 'maximumShippingPrice { amount } destinationSelection { __typename ... on DiscountCountries { countries includeRestOfWorld } }'
const OF_A_CODE = 'appliesOncePerCustomer usageLimit codes(first: 1) { nodes { code } } codesCount { count } totalSales { amount }'
const CODES_SHORT = `... on DiscountCodeBasic { ${SAME} ${OF_A_CODE} ${MINIMUM} customerGets { ${VALUE} ${FEW} } } ... on DiscountCodeFreeShipping { ${SAME} ${OF_A_CODE} ${MINIMUM} ${SHIPPING} } ... on DiscountCodeBxgy { ${SAME} ${OF_A_CODE} } ... on DiscountCodeApp { ${SAME} ${OF_A_CODE} }`
const CODES_FULL = `... on DiscountCodeBasic { ${SAME} ${OF_A_CODE} ${MINIMUM} customerGets { ${VALUE} ${MANY} } } ... on DiscountCodeFreeShipping { ${SAME} ${OF_A_CODE} ${MINIMUM} ${SHIPPING} } ... on DiscountCodeBxgy { ${SAME} ${OF_A_CODE} } ... on DiscountCodeApp { ${SAME} ${OF_A_CODE} }`
const AUTO_SHORT = `... on DiscountAutomaticBasic { ${SAME} ${MINIMUM} customerGets { ${VALUE} ${FEW} } } ... on DiscountAutomaticFreeShipping { ${SAME} ${MINIMUM} ${SHIPPING} } ... on DiscountAutomaticBxgy { ${SAME} } ... on DiscountAutomaticApp { ${SAME} }`
const AUTO_FULL = `... on DiscountAutomaticBasic { ${SAME} ${MINIMUM} customerGets { ${VALUE} ${MANY} } } ... on DiscountAutomaticFreeShipping { ${SAME} ${MINIMUM} ${SHIPPING} } ... on DiscountAutomaticBxgy { ${SAME} } ... on DiscountAutomaticApp { ${SAME} }`
const LIST = `query NexusShopDiscounts($first: Int!, $after: String, $query: String) { discountNodes(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) { nodes { id discount { __typename ${CODES_SHORT} ${AUTO_SHORT} } } pageInfo { hasNextPage endCursor } } discountNodesCount(query: $query) { count } }`
// Everything that could count together with a code: only what the rule asks for, so that 100 fit in one question.
const COUNTS = 'title status startsAt endsAt discountClasses combinesWith { orderDiscounts productDiscounts shippingDiscounts }'
const THAT_COUNT = `query NexusDiscountsThatCount($after: String, $query: String) { discountNodes(first: 100, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) { nodes { id discount { __typename ... on DiscountCodeBasic { ${COUNTS} } ... on DiscountCodeFreeShipping { ${COUNTS} } ... on DiscountCodeBxgy { ${COUNTS} } ... on DiscountCodeApp { ${COUNTS} } ... on DiscountAutomaticBasic { ${COUNTS} } ... on DiscountAutomaticFreeShipping { ${COUNTS} } ... on DiscountAutomaticBxgy { ${COUNTS} } ... on DiscountAutomaticApp { ${COUNTS} } } } pageInfo { hasNextPage endCursor } } }`
const NAMED = `query NexusDiscountsNamed($ids: [ID!]!) { nodes(ids: $ids) { ... on DiscountNode { id discount { __typename ${CODES_SHORT} ${AUTO_SHORT} } } } }`
const BY_CODE = `query NexusShopDiscountByCode($code: String!) { codeDiscountNodeByCode(code: $code) { id codeDiscount { __typename ${CODES_FULL} } } }`
const BY_ID = `query NexusShopDiscount($id: ID!) { discountNode(id: $id) { id discount { __typename ${CODES_FULL} ${AUTO_FULL} } } }`
const DONE = `codeDiscountNode { id codeDiscount { __typename ${CODES_FULL} } } userErrors { field message code }`
const CREATE_BASIC = `mutation NexusCodeCreate($input: DiscountCodeBasicInput!) { discountCodeBasicCreate(basicCodeDiscount: $input) { ${DONE} } }`
const CREATE_SHIPPING = `mutation NexusShippingCodeCreate($input: DiscountCodeFreeShippingInput!) { discountCodeFreeShippingCreate(freeShippingCodeDiscount: $input) { ${DONE} } }`
const UPDATE_BASIC = `mutation NexusCodeUpdate($id: ID!, $input: DiscountCodeBasicInput!) { discountCodeBasicUpdate(id: $id, basicCodeDiscount: $input) { ${DONE} } }`
const UPDATE_SHIPPING = `mutation NexusShippingCodeUpdate($id: ID!, $input: DiscountCodeFreeShippingInput!) { discountCodeFreeShippingUpdate(id: $id, freeShippingCodeDiscount: $input) { ${DONE} } }`
const UPDATE_BUY_GET = `mutation NexusBuyGetCodeDays($id: ID!, $input: DiscountCodeBxgyInput!) { discountCodeBxgyUpdate(id: $id, bxgyCodeDiscount: $input) { ${DONE} } }`
const ACTIVATE = `mutation NexusCodeActivate($id: ID!) { discountCodeActivate(id: $id) { ${DONE} } }`
const DEACTIVATE = `mutation NexusCodeDeactivate($id: ID!) { discountCodeDeactivate(id: $id) { ${DONE} } }`
const DELETE = 'mutation NexusCodeDelete($id: ID!) { discountCodeDelete(id: $id) { deletedCodeDiscountId userErrors { field message code } } }'
const COLLECTIONS = 'query NexusCollectionsNamed($query: String!) { collections(first: 20, query: $query) { nodes { id title handle } } }'
const COLLECTION_PRODUCTS = 'query NexusCollectionProducts($id: ID!, $after: String) { collection(id: $id) { products(first: 250, after: $after) { nodes { id } pageInfo { hasNextPage endCursor } } } }'
const NODES = 'query NexusNamedNodes($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on Product { id title } ... on Collection { id title } } }'

// ── Days, in the store's own time ─────────────────────────────────────────────────────────────────────────────

const TIME = /^(\d{4}-\d{2}-\d{2})(?: ([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?$/
export const isShopTime = (text: string): boolean => isDay(TIME.exec(text)?.[1])
const clocks = new Map<string, Intl.DateTimeFormat>()
function inZone(at: Date, zone: string): string {
  let clock = clocks.get(zone)
  if (!clock) clocks.set(zone, (clock = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })))
  const p = Object.fromEntries(clock.formatToParts(at).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}
/** "2027-01-15" as a first day is 00:00:00 there, as a last day 23:59:59. With an hour: that moment. */
export function momentOf(text: string, zone: string, edge: 'first' | 'last'): Date {
  const [, day, hour, minute, second] = TIME.exec(text)!
  if (hour === undefined) return edge === 'first' ? startOf(day, zone) : new Date(startOf(addDays(day, 1), zone).getTime() - 1000)
  const wanted = Date.parse(`${day}T${hour}:${minute}:${second ?? '00'}Z`)
  let at = wanted
  for (let i = 0; i < 3; i++) at += wanted - Date.parse(`${inZone(new Date(at), zone).replace(' ', 'T')}Z`)
  return new Date(at)
}
export function textOf(at: string | Date, zone: string, edge: 'first' | 'last'): string {
  const second = Math.floor(new Date(at).getTime() / 1000) * 1000, text = inZone(new Date(second), zone), day = text.slice(0, 10)
  // Worked out backwards, not read from the clock: in the night of the clock change midnight can be missing, or come twice.
  return [day, addDays(day, -1)].find((d) => momentOf(d, zone, edge).getTime() === second) ?? text
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────────────

const number = (value: unknown): number | null => { const n = Number(value); return value == null || value === '' || !Number.isFinite(n) ? null : n }
const BUYERS: Record<string, string> = { DiscountBuyerSelectionAll: 'everyone', DiscountCustomers: 'only some named customers', DiscountCustomerSegments: 'only a group of customers', DiscountMarkets: 'only some markets' }
const KINDS: Record<string, DiscountKind> = { FreeShipping: 'free-shipping', Bxgy: 'buy-get', App: 'app' }
const worksWithOf = (c: any): WorksWith[] => WORKS_WITH.filter((_, i) => [c?.productDiscounts, c?.orderDiscounts, c?.shippingDiscounts][i])
const STATES: Record<string, ShopDiscount['state']> = { ACTIVE: 'works', SCHEDULED: 'planned', EXPIRED: 'ended' }

/** 0.1225 → 12.25: at most four digits, what Shopify can hold beside ours. */
const percentOf = (share: number) => Math.round(share * 1e6) / 1e4
function readDiscount(shop: Shop, node: { id: string; discount?: any; codeDiscount?: any }): ShopDiscount {
  const d = node.codeDiscount ?? node.discount
  const automatic = String(d.__typename).startsWith('DiscountAutomatic')
  const value = d.customerGets?.value, items = d.customerGets?.items
  const kind = KINDS[String(d.__typename).replace(/^Discount(Code|Automatic)/, '')] ?? (value?.__typename === 'DiscountAmount' ? 'amount' : 'percent')
  const products = items?.__typename === 'DiscountProducts' ? items.products : null
  const collections = items?.__typename === 'DiscountCollections' ? items.collections : null
  return {
    id: shopNumber(node.id), automatic, code: automatic ? null : d.codes?.nodes?.[0]?.code ?? d.title, moreCodes: automatic ? 0 : Math.max(0, (d.codesCount?.count ?? 1) - 1), title: d.title, kind, state: STATES[d.status] ?? 'ended',
    settings: {
      percent: kind === 'percent' && value?.percentage != null ? percentOf(value.percentage) : null,
      amountOff: kind === 'amount' ? number(value?.amount?.amount) : null, onEachPiece: kind === 'amount' && !!value?.appliesOnEachItem, freeShipping: kind === 'free-shipping',
      products: products ? products.nodes.map((n: Named) => n.id).sort() : null, collections: collections ? collections.nodes.map((n: Named) => n.id).sort() : null,
      minimumSum: number(d.minimumRequirement?.greaterThanOrEqualToSubtotal?.amount), minimumPieces: number(d.minimumRequirement?.greaterThanOrEqualToQuantity),
      timesInTotal: d.usageLimit ?? null, oncePerBuyer: !!d.appliesOncePerCustomer,
      firstDay: textOf(d.startsAt, shop.timezone, 'first'), lastDay: d.endsAt ? textOf(d.endsAt, shop.timezone, 'last') : null,
      worksWith: worksWithOf(d.combinesWith),
      countries: d.destinationSelection?.__typename === 'DiscountCountries' ? [...d.destinationSelection.countries].sort() : null, restOfWorld: !!d.destinationSelection?.includeRestOfWorld,
    },
    productsNamed: products?.nodes ?? [], collectionsNamed: collections?.nodes ?? [], more: !!(products ?? collections)?.pageInfo?.hasNextPage, someSizes: !!items?.productVariants?.nodes?.length,
    buyers: BUYERS[d.context?.__typename] ?? 'only some buyers', maxShipping: number(d.maximumShippingPrice?.amount), classes: d.discountClasses ?? [], used: d.asyncUsageCount ?? 0, sales: number(d.totalSales?.amount), createdAt: d.createdAt,
  }
}

export interface ListAsk { words?: string; show?: 'works' | 'planned' | 'ended' | 'works-or-planned' | 'all'; type?: 'code' | 'automatic'; limit: number; cursor?: string }
const SHOW = { works: 'status:active', planned: 'status:scheduled', ended: 'status:expired', 'works-or-planned': 'status:active,scheduled', all: '' }
/** The newest first. Shopify is asked for 20 at a time: with everything that is read of each, more would cost too much in one question. */
export async function listDiscounts(shop: Shop, ask: ListAsk): Promise<{ rows: ShopDiscount[]; total: number | null; nextCursor: string | null }> {
  // Only letters, digits and the signs of a code: nothing of the search language gets through.
  const words = (ask.words ?? '').split(/[^\p{L}\p{N}_-]+/u).map((w) => w.replace(/^-+/, '')).filter(Boolean)
  const query = [words.length === 1 ? `(${words[0]}* OR code:${words[0]}*)` : words.map((w) => `${w}*`).join(' '), SHOW[ask.show ?? 'all'], ask.type ? `method:${ask.type}` : ''].filter(Boolean).join(' AND ')
  const rows: ShopDiscount[] = []
  let after = ask.cursor ?? null, total: number | null = null, next = false
  do {
    const { discountNodes, discountNodesCount } = await shop.graphql(LIST, { first: Math.min(20, ask.limit - rows.length), after, query: query || null })
    rows.push(...discountNodes.nodes.map((n: any) => readDiscount(shop, n)))
    total ??= discountNodesCount?.count ?? null
    after = discountNodes.pageInfo.endCursor; next = discountNodes.pageInfo.hasNextPage
  } while (next && after && rows.length < ask.limit)
  return { rows, total, nextCursor: next ? after : null }
}

/** One discount that a buyer can use now or later, as far as the question "do both count in one order" needs it. */
export interface CountingDiscount { id: string; title: string; automatic: boolean; classes: string[]; worksWith: WorksWith[]; from: Date; to: Date | null }
/** The most that is looked at: 300 automatic ones (Shopify lets 25 run at a time) and 1,000 codes, the newest first. `all`: these were all. */
const PAGES = { automatic: 3, code: 10 } as const
export async function discountsThatCount(shop: Shop): Promise<{ rows: CountingDiscount[]; all: boolean }> {
  const rows: CountingDiscount[] = []
  let all = true
  for (const method of ['automatic', 'code'] as const) {
    let after: string | null = null
    for (let page = 0; page < PAGES[method]; page++) {
      const { discountNodes } = await shop.graphql(THAT_COUNT, { after, query: `status:active,scheduled AND method:${method}` }) as { discountNodes: { nodes: Array<{ id: string; discount: any }>; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }
      for (const { id, discount: d } of discountNodes.nodes) rows.push({ id: shopNumber(id), title: d.title, automatic: method === 'automatic', classes: d.discountClasses ?? [], worksWith: worksWithOf(d.combinesWith), from: new Date(d.startsAt), to: d.endsAt ? new Date(d.endsAt) : null })
      after = discountNodes.pageInfo.hasNextPage ? discountNodes.pageInfo.endCursor : null
      if (!after) break
      if (page === PAGES[method] - 1) all = false
    }
  }
  return { rows, all }
}
/** These discounts with what each gives, by their ids. */
export async function discountsNamed(shop: Shop, ids: readonly string[]): Promise<ShopDiscount[]> {
  const out: ShopDiscount[] = []
  for (let i = 0; i < ids.length; i += 20) out.push(...((await shop.graphql(NAMED, { ids: ids.slice(i, i + 20).map((id) => shopGid('DiscountNode', id)) })).nodes as Array<{ id: string; discount: any } | null>).flatMap((n) => (n?.discount ? [readDiscount(shop, n)] : [])))
  return out
}

export async function discountByCode(shop: Shop, code: string): Promise<ShopDiscount | null> {
  const { codeDiscountNodeByCode: node } = await shop.graphql(BY_CODE, { code })
  return node ? readDiscount(shop, node) : null
}
/** By the id that `listDiscounts` gave, or by the code (small and capital letters are the same). */
export async function findDiscount(shop: Shop, ref: string): Promise<ShopDiscount | null> {
  if (/^(gid:\/\/shopify\/\w+\/)?\d+$/.test(ref)) {
    const { discountNode } = await shop.graphql(BY_ID, { id: shopGid('DiscountNode', shopNumber(ref)) })
    if (discountNode) return readDiscount(shop, discountNode)
  }
  return ref.startsWith('gid://') ? null : discountByCode(shop, ref)
}

const plainName = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')
/** Collections named by their title, their handle or their id. */
export async function collectionsNamed(shop: Shop, refs: readonly string[]): Promise<{ found: Named[]; problems: string[] }> {
  const found: Named[] = [], problems: string[] = []
  for (const ref of [...new Set(refs.map((r) => r.trim()))]) {
    if (/^(gid:\/\/shopify\/Collection\/)?\d+$/.test(ref)) {
      const [node] = await namesOf(shop, [shopGid('Collection', shopNumber(ref))])
      if (node) found.push(node); else problems.push(`There is no collection ${ref} in the store`)
      continue
    }
    const { collections } = await shop.graphql(COLLECTIONS, { query: `title:${JSON.stringify(ref)} OR handle:${JSON.stringify(ref)}` })
    const nodes = collections.nodes as Array<Named & { handle: string }>
    const hits = nodes.filter((n) => plainName(n.title) === plainName(ref) || n.handle === ref)
    if (hits.length === 1) found.push({ id: hits[0].id, title: hits[0].title })
    else problems.push(hits.length ? `The store has ${hits.length} collections “${ref}”: name one by its id (${hits.map((h) => shopNumber(h.id)).join(', ')})` : `The store has no collection “${ref}”${nodes.length ? ` (near: ${nodes.slice(0, 5).map((n) => n.title).join(', ')})` : ''}`)
  }
  return { found: found.filter((f, i) => found.findIndex((x) => x.id === f.id) === i), problems }
}
/** The names of products and collections as the store has them; one that is gone is left out. */
export async function namesOf(shop: Shop, ids: readonly string[]): Promise<Named[]> {
  const out: Named[] = []
  for (let i = 0; i < ids.length; i += 200) out.push(...((await shop.graphql(NODES, { ids: ids.slice(i, i + 200) })).nodes as Array<Named | null>).flatMap((n) => (n?.id ? [{ id: n.id, title: n.title }] : [])))
  return out
}
/** Every product in these collections; `more`: a collection has over 1,000, the rest was not read. */
export async function productsInCollections(shop: Shop, ids: readonly string[]): Promise<{ ids: string[]; more: boolean }> {
  const out = new Set<string>()
  let more = false
  for (const id of ids) {
    let after: string | null = null
    for (let page = 0; page < 4; page++) {
      const { collection } = await shop.graphql(COLLECTION_PRODUCTS, { id, after }) as { collection: { products: { nodes: Named[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } | null }
      if (!collection) break
      for (const n of collection.products.nodes) out.add(n.id)
      after = collection.products.pageInfo.hasNextPage ? collection.products.pageInfo.endCursor : null
      if (!after) break
      if (page === 3) more = true
    }
  }
  return { ids: [...out], more }
}

const ALLOWS: Record<string, WorksWith> = { PRODUCT: 'product-discounts', ORDER: 'order-discounts', SHIPPING: 'free-shipping' }
/** The kind a code of ours has at Shopify. */
export const classOf = (s: Pick<CodeSettings, 'freeShipping' | 'products' | 'collections'>): string => (s.freeShipping ? 'SHIPPING' : s.products || s.collections ? 'PRODUCT' : 'ORDER')
/** Do two discounts work in one order? Shopify asks both: each must allow the kind of the other. */
type Allows = { classes: readonly string[]; worksWith: readonly WorksWith[] }
export const worksTogether = (one: Allows, other: Allows): boolean => one.classes.some((c) => other.worksWith.includes(ALLOWS[c])) && other.classes.some((c) => one.worksWith.includes(ALLOWS[c]))

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────

const list = (names: readonly string[], max = 3) => (names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', '))
/** An amount in the store's money: "€10.00". */
export const amount = (value: number, currency: string) => money(Math.round(value * 100), currency)
export function onWords(s: Pick<CodeSettings, 'products' | 'collections'>, names: { products: readonly string[]; collections: readonly string[]; more?: boolean }): string {
  if (s.products) return names.products.length === 1 && !names.more ? names.products[0] : `${names.more ? 'over ' : ''}${names.products.length} products (${list(names.products)})`
  if (s.collections) return `${names.collections.length === 1 && !names.more ? 'the collection' : `${names.more ? 'over ' : ''}${names.collections.length} collections`} ${list(names.collections.map((n) => `“${n}”`))}`
  return 'everything'
}
/** "10 % off everything", "€5.00 off each piece of …", "free shipping to IT, DE". */
export function givesWords(kind: DiscountKind, s: CodeSettings, currency: string, on: string): string {
  if (kind === 'free-shipping') return `free shipping${s.countries ? ` to ${list(s.countries, 40)}${s.restOfWorld ? ' and the rest of the world' : ''}` : ' to every country'}`
  if (kind === 'buy-get') return 'an offer “buy some, get some”'
  if (kind === 'app') return 'an offer of an app'
  if (kind === 'percent') return `${s.percent} % off ${on}`
  return s.onEachPiece ? `${amount(s.amountOff!, currency)} off each piece of ${on}` : `${amount(s.amountOff!, currency)} off ${on === 'everything' ? 'the order' : on}, once in an order`
}
export function whenWords(text: string, now: Date): string {
  const [day, time] = text.split(' ')
  return time ? `${dayWords(day, now)}, ${time.slice(0, 5)}` : dayWords(day, now)
}
export function daysWords(s: Pick<CodeSettings, 'firstDay' | 'lastDay'>, now: Date): string {
  const from = s.firstDay ? whenWords(s.firstDay, now) : null
  return s.lastDay ? `${from ?? 'from the yes on'} to ${whenWords(s.lastDay, now)}` : `${from ? `from ${from} on` : 'from the yes on'}, with no last day`
}
/** What must be so before a buyer gets it: "for an order from €50.00, once per buyer, 100 times in total". */
export const limitsWords = (s: CodeSettings, currency: string, moreCodes = 0): string[] => [
  ...(s.minimumSum ? [`for an order from ${amount(s.minimumSum, currency)}`] : []), ...(s.minimumPieces ? [`from ${s.minimumPieces} pieces on`] : []),
  ...(s.oncePerBuyer ? ['once per buyer'] : []), // The limit of Shopify is one for each code.
  ...(s.timesInTotal ? [`${moreCodes ? `each of its ${moreCodes + 1} codes ` : ''}${s.timesInTotal === 1 ? 'once' : `${s.timesInTotal} times`}${moreCodes ? '' : ' in total'}`] : []),
]
export function namesOn(d: Pick<ShopDiscount, 'productsNamed' | 'collectionsNamed' | 'more' | 'someSizes'>) {
  return { products: d.productsNamed.map((p) => p.title), collections: d.collectionsNamed.map((c) => c.title), more: d.more || d.someSizes }
}
/** One sentence of what a buyer gets: "Code ESTATE10: 10 % off everything, 1 Jan to 15 Jan, once per buyer." */
export function sentence(shop: Pick<ShopFacts, 'currency'>, d: Pick<ShopDiscount, 'code' | 'title' | 'kind' | 'settings' | 'buyers'> & { moreCodes?: number }, on: string, now: Date): string {
  const s = d.settings
  return `${d.code ? `Code ${d.code}` : `“${d.title}” (by itself, no code)`}: ${[givesWords(d.kind, s, shop.currency, on), daysWords(s, now), ...limitsWords(s, shop.currency, d.moreCodes), ...(d.buyers === 'everyone' ? [] : [d.buyers])].join(', ')}.`
}

// ── Changing ──────────────────────────────────────────────────────────────────────────────────────────────────

/** `now`: how it stands in the store afterwards, as far as Shopify said it. `not`: what stands there otherwise than asked. */
/** PARTLY: one part of it is done, and the next one was refused. */
export interface Outcome { state: 'DONE' | 'PARTLY' | 'REFUSED' | 'NOT_SURE'; words: string; now: ShopDiscount | null; not: string[] }
/** The waits before each look at the store after an answer that never came. A test sets them to nothing. */
export const looks = { waits: [500, 2000, 4000] }

const same = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a ?? null) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b ?? null)
const LABELS: Record<keyof CodeSettings, string> = {
  percent: 'the percent', amountOff: 'the amount', onEachPiece: 'on each piece', freeShipping: 'free shipping', products: 'the products', collections: 'the collections', minimumSum: 'the smallest sum', minimumPieces: 'the smallest number of pieces',
  timesInTotal: 'how often in total', oncePerBuyer: 'once per buyer', firstDay: 'the first day', lastDay: 'the last day', worksWith: 'what it works with', countries: 'the countries', restOfWorld: 'the rest of the world',
}
/** What the store has otherwise than asked. A code without a first day starts when it is made: nothing to compare. */
export const differences = (want: CodeSettings, now: ShopDiscount): string[] => (Object.keys(LABELS) as Array<keyof CodeSettings>).filter((k) => {
  if (k === 'firstDay' && !want.firstDay) return false
  // A list that Shopify gave cut proves nothing.
  if ((k === 'products' || k === 'collections') && now.more && want[k]) return false
  return !same(want[k], now.settings[k])
}).map((k) => LABELS[k])

const lists = (want: readonly string[] | null, had: readonly string[] | null) => ({ add: (want ?? []).filter((id) => !had?.includes(id)), remove: (had ?? []).filter((id) => !want?.includes(id)) })
/** Only what changes goes to Shopify; what is left out stays as it is. `had` null: a new code. */
export function inputOf(want: CodeSettings, had: CodeSettings | null, zone: string, now: Date): Record<string, unknown> {
  const moved = (...keys: Array<keyof CodeSettings>) => !had || keys.some((k) => !same(want[k], had[k]))
  const input: Record<string, unknown> = {}
  if (!had || (want.firstDay && moved('firstDay'))) input.startsAt = (want.firstDay ? momentOf(want.firstDay, zone, 'first') : now).toISOString()
  if (moved('lastDay')) input.endsAt = want.lastDay ? momentOf(want.lastDay, zone, 'last').toISOString() : null
  if (moved('oncePerBuyer')) input.appliesOncePerCustomer = want.oncePerBuyer
  if (moved('timesInTotal')) input.usageLimit = want.timesInTotal
  if (moved('worksWith')) input.combinesWith = { productDiscounts: want.worksWith.includes('product-discounts'), orderDiscounts: want.worksWith.includes('order-discounts'), shippingDiscounts: want.worksWith.includes('free-shipping') }
  if (had ? moved('minimumSum', 'minimumPieces') : want.minimumSum || want.minimumPieces) {
    const sum = { subtotal: { greaterThanOrEqualToSubtotal: want.minimumSum?.toFixed(2) ?? null } }, pieces = { quantity: { greaterThanOrEqualToQuantity: want.minimumPieces ? String(want.minimumPieces) : null } }
    input.minimumRequirement = had ? { ...sum, ...pieces } : want.minimumSum ? sum : pieces
  }
  if (want.freeShipping) {
    const { add, remove } = lists(want.countries, had?.countries ?? null)
    // Left out, Shopify takes the rest of the world away: it is named whenever it stays.
    if (moved('countries', 'restOfWorld')) input.destination = want.countries ? { countries: { add, ...(remove.length ? { remove } : {}), ...(want.restOfWorld ? { includeRestOfWorld: true } : {}) } } : { all: true }
    return input
  }
  const value = () => (want.percent !== null ? { percentage: Math.round(want.percent * 1e4) / 1e6 } : { discountAmount: { amount: want.amountOff!.toFixed(2), appliesOnEachItem: want.onEachPiece } })
  const [products, collections] = [lists(want.products, had?.products ?? null), lists(want.collections, had?.collections ?? null)]
  const items = want.products ? { products: { productsToAdd: products.add, ...(products.remove.length ? { productsToRemove: products.remove } : {}) } }
    : want.collections ? { collections: { add: collections.add, ...(collections.remove.length ? { remove: collections.remove } : {}) } } : { all: true }
  const [newValue, newItems] = [moved('percent', 'amountOff', 'onEachPiece'), moved('products', 'collections')]
  if (newValue || newItems) input.customerGets = { ...(newValue ? { value: value() } : {}), ...(newItems ? { items } : {}) }
  return input
}

const readable = (shop: Shop, node: { id: string; codeDiscount: any } | null | undefined): ShopDiscount | null => { try { return node?.codeDiscount ? readDiscount(shop, node) : null } catch { return null } }
type NodeAnswer = ShopAnswer<{ codeDiscountNode: { id: string; codeDiscount: any } | null }>
const trouble = (words: string): Outcome => ({ state: 'REFUSED', words, now: null, not: [] })
const LOOK = 'Look with shop-discounts in a few minutes, before anybody asks again'
/** After an answer that never came: looks at the code in the store until `right` says so, then says what stands there. */
async function lookAt(shop: Shop, code: string, right: (now: ShopDiscount | null) => boolean): Promise<{ read: boolean; now: ShopDiscount | null }> {
  let last: { read: boolean; now: ShopDiscount | null } = { read: false, now: null }
  for (const wait of looks.waits) {
    if (wait) await new Promise((done) => setTimeout(done, wait))
    try { last = { read: true, now: await discountByCode(shop, code) } } catch { continue }
    if (right(last.now)) break
  }
  return last
}
/** One change: sent once, compared with what the store says; without an answer the store is read. `asked`: is it as asked? `said`: what is known when it is not. */
async function settle(shop: Shop, code: string, answer: NodeAnswer, want: { not: (now: ShopDiscount) => string[]; done: string; unmoved: string; isUnmoved: (now: ShopDiscount | null) => boolean }): Promise<Outcome> {
  if (answer.state === 'REFUSED') return trouble(answer.words)
  // An answer that says "done" and cannot be read is no answer: the store is asked.
  const told = answer.state === 'DONE' ? readable(shop, answer.payload.codeDiscountNode) : null
  if (told) {
    const not = want.not(told)
    return { state: 'DONE', words: not.length ? `Shopify took it, but in the store it is not as asked: ${not.join(', ')}` : want.done, now: told, not }
  }
  const { read, now } = await lookAt(shop, code, (d) => !!d && !want.not(d).length)
  if (now && !want.not(now).length) return { state: 'DONE', words: `${want.done}. Shopify's answer got lost; the store itself says so`, now, not: [] }
  if (!read) return { state: 'NOT_SURE', words: `Not sure: Shopify gave no clear answer, and the store could not be read. It may have been done. ${LOOK}`, now: null, not: [] }
  if (want.isUnmoved(now)) return { state: 'NOT_SURE', words: `Shopify gave no clear answer. ${want.unmoved} It can still come: ${LOOK.replace('Look', 'look')}`, now, not: [] }
  return { state: 'NOT_SURE', words: `Shopify gave no clear answer. In the store “${code}” is not as asked: ${now ? want.not(now).join(', ') : 'it is not there'}. ${LOOK}`, now, not: now ? want.not(now) : [] }
}

/** Makes a code for everyone. The caller has looked that no such code exists. */
export async function createCode(shop: Shop, code: string, want: CodeSettings, now = new Date()): Promise<Outcome> {
  const input = { title: code, code, context: { all: 'ALL' }, ...inputOf(want, null, shop.timezone, now) }
  const [field, text] = want.freeShipping ? ['discountCodeFreeShippingCreate', CREATE_SHIPPING] : ['discountCodeBasicCreate', CREATE_BASIC]
  const answer: NodeAnswer = await sendToShop(shop.graphql, field, text, { input })
  // Refused because it is there already: somebody else made it in the same moment.
  if (answer.state === 'REFUSED' && answer.errors.some((e) => e.code === 'TAKEN')) return trouble(`The code ${code} exists already in the store`)
  return settle(shop, code, answer, { not: (d) => differences(want, d), done: `The code ${code} is in the store`, unmoved: `The code ${code} is not in the store now.`, isUnmoved: (d) => !d })
}

const UPDATES: Partial<Record<DiscountKind, [string, string]>> = { percent: ['discountCodeBasicUpdate', UPDATE_BASIC], amount: ['discountCodeBasicUpdate', UPDATE_BASIC], 'free-shipping': ['discountCodeFreeShippingUpdate', UPDATE_SHIPPING], 'buy-get': ['discountCodeBxgyUpdate', UPDATE_BUY_GET] }
const codeGid = (d: ShopDiscount) => shopGid('DiscountCodeNode', d.id)
const update = (shop: Shop, d: ShopDiscount, input: Record<string, unknown>): Promise<NodeAnswer> => sendToShop(shop.graphql, UPDATES[d.kind]![0], UPDATES[d.kind]![1], { id: codeGid(d), input })
export async function changeCode(shop: Shop, had: ShopDiscount, want: CodeSettings, now = new Date()): Promise<Outcome> {
  const answer = await update(shop, had, inputOf(want, had.settings, shop.timezone, now))
  return settle(shop, had.code!, answer, { not: (d) => differences(want, d), done: `The code ${had.code} is changed`, unmoved: `The code ${had.code} is as it was.`, isUnmoved: (d) => !!d && !differences(had.settings, d).length })
}
const ended = (d: ShopDiscount) => (d.state === 'ended' ? [] : ['it still works'])
export async function endCode(shop: Shop, had: ShopDiscount): Promise<Outcome> {
  const answer: NodeAnswer = await sendToShop(shop.graphql, 'discountCodeDeactivate', DEACTIVATE, { id: codeGid(had) })
  return settle(shop, had.code!, answer, { not: ended, done: `The code ${had.code} has ended: nobody can use it any more`, unmoved: `The code ${had.code} still works.`, isUnmoved: (d) => !!d && d.state === had.state })
}

/**
 * Puts the days back, so that the code works again. The days go first: a code that is only pressed on ("Activate") has no last day. When the
 * store still says it is over, it is pressed on, and the days are set once more, because pressing takes the last day away.
 */
export async function startAgain(shop: Shop, had: ShopDiscount, days: Pick<CodeSettings, 'firstDay' | 'lastDay'>, now = new Date()): Promise<Outcome> {
  const want = { ...had.settings, lastDay: days.lastDay, firstDay: days.firstDay ?? had.settings.firstDay }
  const input = inputOf(want, had.settings, shop.timezone, now)
  const not = (d: ShopDiscount) => [...differences(want, d), ...(d.state === 'ended' ? ['it does not work yet'] : [])]
  const say = { not, done: `The code ${had.code} works again`, unmoved: `The code ${had.code} has still ended.`, isUnmoved: (d: ShopDiscount | null) => d?.state === 'ended' }
  const first = await settle(shop, had.code!, await update(shop, had, input), say)
  if (first.state !== 'DONE' || first.now?.state !== 'ended') return first
  const on = await settle(shop, had.code!, await sendToShop(shop.graphql, 'discountCodeActivate', ACTIVATE, { id: codeGid(had) }), { ...say, not: (d) => (d.state === 'ended' ? ['it does not work yet'] : []) })
  // The days are new already, whatever became of the press.
  if (on.state === 'REFUSED') return { state: 'PARTLY', words: `The new days of ${had.code} are set (last day ${want.lastDay ? whenWords(want.lastDay, now) : 'none'}), but it does not work yet: ${on.words}. A person presses “Activate” in Shopify, or asks for start-again once more`, now: first.now, not: [] }
  if (on.state === 'NOT_SURE') return { ...on, now: on.now ?? first.now }
  if (!on.now || on.now.state === 'ended' || !not(on.now).length) return on
  const again = await settle(shop, had.code!, await update(shop, had, inputOf(want, on.now.settings, shop.timezone, now)), say)
  return again.state === 'DONE' ? again : { ...again, state: 'NOT_SURE', words: `The code ${had.code} works again, but its days are not set: ${again.words}`, now: again.now ?? on.now }
}

export async function deleteCode(shop: Shop, had: ShopDiscount): Promise<Outcome> {
  const answer = await sendToShop(shop.graphql, 'discountCodeDelete', DELETE, { id: codeGid(had) })
  const gone: Outcome = { state: 'DONE', words: `The code ${had.code} is deleted`, now: null, not: [] }
  if (answer.state === 'REFUSED') return trouble(answer.words)
  if (answer.state === 'DONE') return gone
  const { read, now } = await lookAt(shop, had.code!, (d) => !d)
  if (read && !now) return { ...gone, words: `${gone.words}. Shopify's answer got lost; the store itself says so` }
  return { state: 'NOT_SURE', words: read ? `Shopify gave no clear answer, and the code ${had.code} is still in the store. ${LOOK}` : `Not sure: Shopify gave no clear answer, and the store could not be read. It may have been done. ${LOOK}`, now, not: [] }
}
