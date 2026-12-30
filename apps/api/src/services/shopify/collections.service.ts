/**
 * The collections of a Shopify store: read live, made, changed, put on sales channels, deleted. Nexus keeps nothing of them.
 *
 * Admin GraphQL 2026-07. A collection takes its products from SOURCES (the old rule set, collectionAddProducts, collectionRemoveProducts
 * and collectionPublish are on their way out and are not used): a source holds products chosen by hand, or conditions, or both, or takes
 * them from other collections or an app. Nexus makes only the two plain kinds, by hand OR by rules: a mixed one does not exist for apps
 * that speak an older version of Shopify, and they would lose the collection from their view. What Nexus cannot write back it only reads.
 *
 * How a change is made:
 *   - `Parts` names what a collection is, or shall be: only the parts that a change touches. `readParts` reads them, `writeParts` writes them,
 *     `differences` compares them. So the preview, the run, the proof afterwards and the undo speak of the same thing.
 *   - every call goes out ONCE (`sendToShop`). Without a clear answer the store is read; nothing is sent a second time.
 *   - Shopify changes the products and their order in a job of its own: `jobEnds` waits for it, with an end.
 *   - a sales channel comes last, so no buyer sees half a collection.
 *   - from the first call on that went out, nothing throws any more: `Written` says what was sent, what nobody knows, and why it stopped. So a run that
 *     breaks at any place leaves a true sentence and a record for the undo.
 */
import { languageName } from '@nexus/shared/message-language'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import type { ShopifyGraphql } from './admin-client.js'
import { collectShopifyPages } from './linked-products-gateway.js'
import { SHOP_NOT_SURE, sendToShop, shopGid, shopNumber, shopProductsOf, type ShopAnswer } from './shop-door.js'

export interface Store { accountId: string; graphql: ShopifyGraphql; currency: string }

/** Shopify could not be read, in words for a person. */
export class ShopNotRead extends Error {}
const plain = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')
export const notRead = (error: unknown): ShopNotRead => new ShopNotRead(/access denied|access scope/i.test(plain(error)) ? `Shopify has not given Nexus this right: ${plain(error)}` : `Shopify could not be asked: ${plain(error)}`)
async function ask<T = any>(graphql: ShopifyGraphql, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  try { return await graphql<T>(query, variables) } catch (error) { throw notRead(error) }
}
/** Every page of a list; a list that breaks off, or has no end, was not read. */
async function allPages<T>(fetchPage: Parameters<typeof collectShopifyPages<T>>[0]): Promise<T[]> {
  try { return await collectShopifyPages<T>(fetchPage) } catch (error) { throw error instanceof WorkspaceScopeError ? notRead(error) : error }
}

// ── What a collection is ────────────────────────────────────────────────────────────────────────────────────────

/** How buyers see the products sorted: our name, Shopify's, and the words. */
export const SORTS = {
  'by-hand': ['MANUAL', 'the order set by hand'], 'best-selling': ['BEST_SELLING', 'best selling first'], 'title-az': ['ALPHA_ASC', 'title, A to Z'], 'title-za': ['ALPHA_DESC', 'title, Z to A'],
  'price-up': ['PRICE_ASC', 'lowest price first'], 'price-down': ['PRICE_DESC', 'highest price first'], newest: ['CREATED_DESC', 'newest first'], oldest: ['CREATED', 'oldest first'], 'most-relevant': ['MOST_RELEVANT', 'most relevant first'],
} as const
export type SortName = keyof typeof SORTS
export const SORT_NAMES = Object.keys(SORTS) as SortName[]
export const sortName = (shopify: string): SortName | null => SORT_NAMES.find((name) => SORTS[name][0] === shopify) ?? null
export const sortWords = (shopify: string): string => { const name = sortName(shopify); return name ? SORTS[name][1] : shopify.toLowerCase() }

const TEXT_IS = { is: 'EQUALS', 'is-not': 'NOT_EQUALS', contains: 'CONTAINS', 'contains-not': 'DOES_NOT_CONTAIN', 'starts-with': 'STARTS_WITH', 'ends-with': 'ENDS_WITH' }
/** What a rule can look at, and how: our words → Shopify's. A tag and a price know fewer ways than a text. */
export const RULE_IS: Record<RuleField, Readonly<Record<string, string>>> = {
  tag: { is: 'TAGGED_WITH', 'is-not': 'NOT_TAGGED_WITH' }, type: TEXT_IS, vendor: TEXT_IS, title: TEXT_IS,
  price: { is: 'EQUALS', 'is-not': 'NOT_EQUALS', 'more-than': 'GREATER_THAN', 'less-than': 'LESS_THAN' },
}
export const RULE_FIELDS = ['tag', 'type', 'vendor', 'title', 'price'] as const
export type RuleField = (typeof RULE_FIELDS)[number]
/** `value` of a price: plain money in the store's currency ("49.90"). */
export interface Rule { field: RuleField; is: string; value: string }
export interface Rules { match: 'all' | 'any'; list: Rule[] }

/** The words of a collection that another language can have. */
export const WORD_KEYS = { title: 'title', text: 'body_html', seoTitle: 'meta_title', seoText: 'meta_description' } as const
export type WordKey = keyof typeof WORD_KEYS
export type Words = Partial<Record<WordKey, string | null>>

interface Condition { id: string; rules: Rule[] | null; each: 'ALL' | 'ANY'; kind: string }
interface Source {
  id: string
  /** own = products by hand or conditions that Nexus may change; collections = the products of other collections; app = an app holds it. */
  kind: 'own' | 'collections' | 'app'
  match: 'ALL' | 'ANY'; conditions: Condition[]; byHand: boolean; leavesOut: boolean; from: string[]
}
export interface ShopCollection {
  id: string; title: string; handle: string; html: string; seoTitle: string | null; seoText: string | null; sort: string; updatedAt: string
  /** null = Shopify did not say. `atLeast`: it counted only up to here. */
  products: number | null; atLeast: boolean
  picture: { url: string; alt: string | null } | null
  sources: Source[]
  /** The sales channels it is on; `from` = planned for later. By their id: `salesChannels` knows the names. */
  channels: Array<{ id: string; from: string | null }>
}

const COLLECTIONS = `query NexusShopCollections($ids: [ID!]!) { nodes(ids: $ids) { ... on Collection {
  id title handle descriptionHtml updatedAt sortOrder seo { title description } image { url altText } productsCount { count precision }
  sources { __typename id title app { title }
    ... on CollectionConditionsSource { shareable targetType
      inclusion { matchType selections(first: 1) { nodes { product { id } } } conditions { __typename id
        ... on CollectionSourceInclusionConditionProductTag { tagIs: relation each: matchType values }
        ... on CollectionSourceInclusionConditionProductType { typeIs: relation each: matchType values }
        ... on CollectionSourceInclusionConditionProductVendor { vendorIs: relation each: matchType values }
        ... on CollectionSourceInclusionConditionProductTitle { titleIs: relation each: matchType values }
        ... on CollectionSourceInclusionConditionVariantPrice { priceIs: relation price: value { amount currencyCode } } } }
      exclusion { conditions { __typename } selections(first: 1) { nodes { __typename } } } }
    ... on CollectionSubCollectionsSource { collections { title } } }
  resourcePublicationsV2(first: 25, onlyPublished: false) { nodes { isPublished publishDate publication { id } } } } } }`
const LIST = `query NexusShopCollectionList($first: Int!, $after: String, $query: String, $sortKey: CollectionSortKeys!, $reverse: Boolean!) {
  collections(first: $first, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) { nodes { id title handle } pageInfo { hasNextPage endCursor } } }`
const BY_HANDLE = `query NexusShopCollectionAt($handle: String!) { collectionByIdentifier(identifier: { handle: $handle }) { id } }`

const CONDITION_FIELD: Record<string, [RuleField, string]> = {
  CollectionSourceInclusionConditionProductTag: ['tag', 'tagIs'], CollectionSourceInclusionConditionProductType: ['type', 'typeIs'], CollectionSourceInclusionConditionProductVendor: ['vendor', 'vendorIs'],
  CollectionSourceInclusionConditionProductTitle: ['title', 'titleIs'], CollectionSourceInclusionConditionVariantPrice: ['price', 'priceIs'],
}
function conditionOf(raw: any): Condition {
  // "CollectionSourceInclusionConditionVariantInventory" → "variant inventory"
  const kind = String(raw.__typename).replace('CollectionSourceInclusionCondition', '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  const known = CONDITION_FIELD[raw.__typename]
  const is = known && Object.entries(RULE_IS[known[0]]).find(([, shopify]) => shopify === raw[known[1]])?.[0]
  const values: string[] = known?.[0] === 'price' ? [money(raw.price?.amount)] : raw.values ?? []
  return { id: raw.id, kind, each: raw.each ?? 'ALL', rules: known && is && values.length ? values.map((value) => ({ field: known[0], is, value })) : null }
}
/** "50.0" and 50 → "50.00": one spelling of a price, so that two of them can be compared. */
export const money = (amount: unknown): string => Number(amount ?? 0).toFixed(2)
const filled = (value: string | null | undefined): string | null => value?.trim() || null

function collectionOf(raw: any): ShopCollection {
  const sources = (raw.sources ?? []).map((s: any): Source => {
    const plainKind = s.__typename === 'CollectionConditionsSource' && !s.shareable && s.targetType === 'PRODUCTS'
    return {
      id: s.id, kind: s.__typename === 'CollectionSubCollectionsSource' ? 'collections' : plainKind ? 'own' : 'app',
      match: s.inclusion?.matchType ?? 'ALL', conditions: (s.inclusion?.conditions ?? []).map(conditionOf), byHand: !!s.inclusion?.selections?.nodes?.length,
      leavesOut: !!(s.exclusion?.conditions?.length || s.exclusion?.selections?.nodes?.length), from: s.collections?.map((c: any) => c.title) ?? [s.app?.title ?? s.title].filter(Boolean),
    }
  })
  return {
    id: raw.id, title: raw.title, handle: raw.handle, html: raw.descriptionHtml ?? '', seoTitle: filled(raw.seo?.title), seoText: filled(raw.seo?.description), sort: raw.sortOrder, updatedAt: raw.updatedAt,
    products: raw.productsCount?.count ?? null, atLeast: raw.productsCount?.precision === 'AT_LEAST', picture: raw.image ? { url: raw.image.url, alt: raw.image.altText ?? null } : null, sources,
    channels: (raw.resourcePublicationsV2?.nodes ?? []).filter((p: any) => p.isPublished || p.publishDate).map((p: any) => ({ id: p.publication.id, from: p.isPublished ? null : new Date(p.publishDate).toISOString() })),
  }
}

/** Collections by their ids, in that order; one that is gone is left out. Ten at once: Shopify counts what a question could bring. */
export async function readCollections(store: Pick<Store, 'graphql'>, ids: readonly string[]): Promise<ShopCollection[]> {
  const out: ShopCollection[] = []
  for (let at = 0; at < ids.length; at += 10) out.push(...(await ask(store.graphql, COLLECTIONS, { ids: ids.slice(at, at + 10) })).nodes.filter((n: any) => n?.id).map(collectionOf))
  return out
}
export const readCollection = async (store: Pick<Store, 'graphql'>, id: string): Promise<ShopCollection | null> => (await readCollections(store, [shopGid('Collection', id)]))[0] ?? null

export interface CollectionName { id: string; title: string; handle: string }
interface Page<T> { rows: T[]; next: string | null }
const page = <T>(connection: any): Page<T> => ({ rows: connection.nodes, next: connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null })
/** Words that somebody typed, without the signs that Shopify's search reads as orders. */
const searchWords = (typed: string) => typed.replace(/["\\():*<>]/g, ' ').replace(/\s+/g, ' ').trim()
export async function listCollections(store: Pick<Store, 'graphql'>, look: { search?: string; first: number; after?: string | null }): Promise<Page<CollectionName>> {
  const query = look.search ? searchWords(look.search) || null : null
  return page((await ask(store.graphql, LIST, { first: look.first, after: look.after ?? null, query, sortKey: query ? 'RELEVANCE' : 'TITLE', reverse: false })).collections)
}
/** The newest ones, by number: Shopify's search needs a moment to learn of a new collection, this list does not. */
const newestCollections = async (store: Pick<Store, 'graphql'>): Promise<CollectionName[]> =>
  page<CollectionName>((await ask(store.graphql, LIST, { first: 25, after: null, query: null, sortKey: 'ID', reverse: true })).collections).rows
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Collections with exactly this title (no matter how it is written, ESTATE = Estate). */
export async function collectionsTitled(store: Pick<Store, 'graphql'>, title: string): Promise<CollectionName[]> {
  const found = page<CollectionName>((await ask(store.graphql, LIST, { first: 100, after: null, query: `title:"${searchWords(title)}"`, sortKey: 'TITLE', reverse: false })).collections).rows
  const all = new Map([...found, ...(await newestCollections(store))].map((c) => [c.id, c]))
  return [...all.values()].filter((c) => sameText(c.title, title))
}
/** One collection by its number, its address (handle) or its exact title. */
export async function findCollection(store: Pick<Store, 'graphql'>, ref: string): Promise<{ collection: ShopCollection } | { error: string }> {
  const named = ref.trim()
  if (/^(gid:\/\/shopify\/Collection\/)?\d+$/.test(named)) {
    const byId = await readCollection(store, named)
    if (byId) return { collection: byId }
  }
  const handle = named.replace(/^.*\/collections\//, '').replace(/[/?#].*$/, '').toLowerCase()
  const at = /^[\p{L}\d_-]+$/u.test(handle) ? (await ask(store.graphql, BY_HANDLE, { handle })).collectionByIdentifier?.id : null
  // The address of one can be the title of another ("summer" and "Summer"): then nobody guesses.
  const ids = [...new Set([...(at ? [at as string] : []), ...(await collectionsTitled(store, named)).map((c) => c.id)])]
  if (ids.length > 1) return { error: `“${named}” fits ${ids.length} collections of the store: name one by its collectionId (${ids.map(shopNumber).join(', ')})` }
  const collection = ids.length ? await readCollection(store, ids[0]) : null
  return collection ? { collection } : { error: `The store has no collection “${named}”. shop-collections lists and searches them` }
}

/** Where the products come from, as a person says it. */
export type Made = 'by hand' | 'by rules' | 'by hand and by rules' | 'in another way'
export function madeOf(c: ShopCollection): Made {
  // Products and no source: Shopify did not say where they come from, so nothing is taken for "by hand".
  if (c.sources.some((s) => s.kind !== 'own' || s.leavesOut) || (!c.sources.length && c.products !== 0)) return 'in another way'
  const [hand, rules] = [c.sources.some((s) => s.byHand), c.sources.some((s) => s.conditions.length > 0)]
  return rules ? (hand ? 'by hand and by rules' : 'by rules') : 'by hand'
}
/** The rules of a collection that is made by plain rules only, so that Nexus can write the very same ones again; null = it is not. */
export function plainRules(c: ShopCollection): Rules | null {
  const [source] = c.sources
  if (c.sources.length !== 1 || madeOf(c) !== 'by rules' || source.conditions.some((one) => !one.rules)) return null
  const match = source.conditions.length === 1 ? source.conditions[0].each : source.match
  if (source.conditions.some((one) => one.rules!.length > 1 && one.each !== match)) return null
  return { match: match === 'ANY' ? 'any' : 'all', list: source.conditions.flatMap((one) => one.rules!) }
}
/** The source that takes products by hand; undefined = none yet, null = this collection takes none (its products come from rules or an app). */
function handSource(c: ShopCollection): Source | null | undefined {
  const own = c.sources.filter((s) => s.kind === 'own')
  return own.find((s) => !s.conditions.length) ?? own.find((s) => s.byHand) ?? (c.sources.length || c.products !== 0 ? null : undefined)
}
export const takesByHand = (c: ShopCollection): boolean => handSource(c) !== null

// ── Its products ────────────────────────────────────────────────────────────────────────────────────────────────

const PRODUCTS = `query NexusShopCollectionProducts($id: ID!, $first: Int!, $after: String) { collection(id: $id) {
  products(first: $first, after: $after, sortKey: COLLECTION_DEFAULT) { nodes { id title status } pageInfo { hasNextPage endCursor } } } }`
const BY_HAND = `query NexusShopCollectionByHand($id: ID!, $after: String) { node(id: $id) { ... on CollectionConditionsSource {
  inclusion { selections(first: 250, after: $after) { nodes { product { id } } pageInfo { hasNextPage endCursor } } } } } }`
const NAMES = `query NexusShopProductNames($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title status } } }`

export interface StoreProduct { id: string; title: string; status: string }
/** The products of a collection as buyers see them sorted. */
export async function collectionProducts(store: Pick<Store, 'graphql'>, id: string, first: number, after?: string | null): Promise<Page<StoreProduct>> {
  const { collection } = await ask(store.graphql, PRODUCTS, { id, first, after: after ?? null })
  if (!collection) throw new ShopNotRead('The store did not show the products of this collection')
  return page(collection.products)
}
/** An order that Nexus reads whole, keeps for an undo and can put back. */
export const MAX_ARRANGED = 1000
/** All products in their order, or null when there are more than Nexus reads. */
export async function productOrder(store: Pick<Store, 'graphql'>, id: string): Promise<StoreProduct[] | null> {
  const all: StoreProduct[] = []
  for (let after: string | null = null; ;) {
    const { rows, next } = await collectionProducts(store, id, 250, after)
    all.push(...rows)
    if (!next) return all
    if (all.length >= MAX_ARRANGED) return null
    after = next
  }
}
/** The products that somebody chose by hand (not those that only a rule brings in). */
export async function productsByHand(store: Pick<Store, 'graphql'>, c: ShopCollection): Promise<Set<string>> {
  const source = handSource(c)
  if (!source) return new Set()
  const rows = await allPages<{ product: { id: string } }>(async (after) => {
    const { node } = await ask(store.graphql, BY_HAND, { id: source.id, after })
    if (!node?.inclusion) throw new ShopNotRead('Shopify did not say which products were chosen by hand')
    return node.inclusion.selections
  })
  return new Set(rows.map((r) => r.product.id))
}

export interface NamedProduct extends StoreProduct { /** The SKU in Nexus, when Nexus knows it. */ sku: string | null }
export interface NamedProducts { list: NamedProduct[]; /** No such product in this business. */ unknown: string[]; /** In Nexus, not in this store. */ notThere: string[] }
const PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/
/** Products by SKU, Nexus id or Shopify id, each looked up in the store, in the order they were named. A family with a product for each colour gives all of them. */
export async function namedProducts(store: Store, refs: readonly string[]): Promise<NamedProducts> {
  const own = refs.map((r) => r.trim()).filter(Boolean)
  const gids: Array<{ id: string; sku: string | null; ref: string }> = [], unknown: string[] = [], notThere: string[] = []
  const known = own.filter((r) => !PRODUCT_GID.test(r))
  // One question for all of them, except where both kinds of name stand mixed: then one by one, so that the order stays.
  for (const group of known.length === own.length ? [own] : own.map((r) => [r])) {
    if (PRODUCT_GID.test(group[0] ?? '')) { gids.push({ id: group[0], sku: null, ref: group[0] }); continue }
    const some = await shopProductsOf(store.accountId, group)
    unknown.push(...some.unknown); notThere.push(...some.notThere)
    gids.push(...some.found.flatMap((p) => p.gids.map((id) => ({ id, sku: p.sku, ref: p.sku }))))
  }
  const once = [...new Map(gids.map((g) => [g.id, g])).values()]
  const live = new Map<string, StoreProduct>()
  for (let at = 0; at < once.length; at += 250) for (const node of (await ask(store.graphql, NAMES, { ids: once.slice(at, at + 250).map((g) => g.id) })).nodes) if (node?.id) live.set(node.id, node)
  const skus = await skusOf(store.accountId, once.filter((g) => !g.sku && live.has(g.id)).map((g) => g.id))
  notThere.push(...new Set(once.filter((g) => !live.has(g.id)).map((g) => g.ref)))
  return { list: once.flatMap((g) => (live.has(g.id) ? [{ ...live.get(g.id)!, sku: g.sku ?? skus.get(g.id)?.sku ?? null }] : [])), unknown, notThere: [...new Set(notThere)] }
}
/** Shopify product → the product (family) of Nexus behind it. */
export async function skusOf(accountId: string, gids: readonly string[]): Promise<Map<string, { productId: string; sku: string }>> {
  const ids = gids.flatMap((g) => [g, shopNumber(g)])
  const out = new Map<string, { productId: string; sku: string }>()
  if (!ids.length) return out
  const family = { select: { id: true, sku: true } }
  const [listings, colours] = await Promise.all([
    prisma.channelListing.findMany({ where: { channel: 'SHOPIFY', channelConnectionId: accountId, externalListingId: { in: ids }, product: { deletedAt: null } }, select: { externalListingId: true, product: { select: { id: true, sku: true, parent: family } } } }),
    prisma.shopifyColourProduct.findMany({ where: { channelConnectionId: accountId, state: 'LINKED', shopifyProductId: { in: ids }, family: { deletedAt: null } }, select: { shopifyProductId: true, family } }),
  ])
  for (const { externalListingId, product } of listings) if (product) { const main = product.parent ?? product; out.set(shopGid('Product', externalListingId!), { productId: main.id, sku: main.sku }) }
  for (const { shopifyProductId, family: main } of colours) out.set(shopGid('Product', shopifyProductId!), { productId: main.id, sku: main.sku })
  return out
}

const FOR_RULES = `query NexusProductsForRules($after: String) { products(first: 100, after: $after) {
  nodes { id title vendor productType tags status priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } } } pageInfo { hasNextPage endCursor } } }`
const MAX_COUNTED = 1000
const textFits = (is: string, value: string, wanted: string) => ({
  is: value === wanted, 'is-not': value !== wanted, contains: value.includes(wanted), 'contains-not': !value.includes(wanted), 'starts-with': value.startsWith(wanted), 'ends-with': value.endsWith(wanted),
}[is] ?? false)
/** PURE. Does this product of the store fit one rule? A price fits when one of its sizes does, as in Shopify. */
export function fitsRule(rule: Rule, p: { title: string; vendor: string; productType: string; tags: string[]; priceRangeV2: { minVariantPrice: { amount: string }; maxVariantPrice: { amount: string } } }): boolean {
  const wanted = rule.value.trim().toLowerCase()
  if (rule.field === 'tag') return p.tags.some((t) => t.trim().toLowerCase() === wanted) === (rule.is === 'is')
  if (rule.field === 'price') {
    const [low, high, limit] = [Number(p.priceRangeV2.minVariantPrice.amount), Number(p.priceRangeV2.maxVariantPrice.amount), Number(rule.value)]
    return { 'more-than': high > limit, 'less-than': low < limit, is: low <= limit && high >= limit, 'is-not': !(low === limit && high === limit) }[rule.is] ?? false
  }
  return textFits(rule.is, { type: p.productType, vendor: p.vendor, title: p.title }[rule.field].trim().toLowerCase(), wanted)
}
/** The products that these rules bring in now, as Nexus counts them; `whole` = false: the store has more products than Nexus looked at. */
export async function countForRules(store: Pick<Store, 'graphql'>, rules: Rules): Promise<{ count: number; examples: string[]; whole: boolean }> {
  const titles: string[] = []
  let looked = 0, count = 0
  for (let after: string | null = null; ;) {
    const { rows, next } = page<any>((await ask(store.graphql, FOR_RULES, { after })).products)
    for (const p of rows) if (rules.match === 'all' ? rules.list.every((r) => fitsRule(r, p)) : rules.list.some((r) => fitsRule(r, p))) { count += 1; if (titles.length < 5) titles.push(p.title) }
    looked += rows.length
    if (!next || looked >= MAX_COUNTED) return { count, examples: titles, whole: !next }
    after = next
  }
}

// ── Sales channels, other languages, where it is used ───────────────────────────────────────────────────────────

const CHANNELS = `query NexusShopSalesChannels($after: String) { publications(first: 40, after: $after) {
  nodes { id catalog { __typename title } channels(first: 3) { nodes { name app { title } } } } pageInfo { hasNextPage endCursor } } }`
export interface SalesChannel { id: string; name: string; also: string[] }
/**
 * The sales channels of the store by the name a person sees in Shopify ("Online Store"). A publication's own name field is on its way out, and
 * the title of its catalog is often only "Channel Catalog 123": the channel says it. A price list for a market or a company is no sales channel.
 */
export async function salesChannels(store: Pick<Store, 'graphql'>): Promise<SalesChannel[]> {
  const rows = await allPages<any>(async (after) => (await ask(store.graphql, CHANNELS, { after })).publications)
  return rows.filter((p) => p.channels?.nodes?.length || !p.catalog || p.catalog.__typename === 'AppCatalog').map((p) => {
    const names: string[] = [...(p.channels?.nodes ?? []).flatMap((c: any) => [c.name, c.app?.title]), p.catalog?.title].filter(Boolean)
    return { id: p.id, name: names[0] ?? `Sales channel ${shopNumber(p.id)}`, also: [...new Set(names.slice(1))] }
  })
}
const channelKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ').replace(/ and /g, ' & ')
/** The sales channels somebody named, by name or id. A name that fits none, or several, is never guessed. */
export function channelsNamed(all: readonly SalesChannel[], names: readonly string[]): { channels: SalesChannel[] } | { error: string } {
  const channels: SalesChannel[] = []
  for (const name of names) {
    const fits = (list: (c: SalesChannel) => string[]) => all.filter((c) => c.id === name.trim() || list(c).some((n) => channelKey(n) === channelKey(name)))
    const hits = fits((c) => [c.name]).length ? fits((c) => [c.name]) : fits((c) => c.also)
    if (hits.length !== 1) return { error: `${hits.length ? `The store has ${hits.length} sales channels called “${name}”: name one by its id (${hits.map((h) => h.id).join(', ')})` : `The store has no sales channel “${name}”. It has: ${all.map((c) => c.name).join(', ') || 'none'}`}` }
    if (!channels.includes(hits[0])) channels.push(hits[0])
  }
  return { channels }
}

const IN_LANGUAGE = `query NexusShopCollectionWords($id: ID!, $locale: String!) { translatableResource(resourceId: $id) {
  translatableContent { key digest } translations(locale: $locale) { key value outdated market { id } } } }`
/** The words of a collection in another language of the store; `old` = the store's own words changed since. */
export async function wordsIn(store: Pick<Store, 'graphql'>, id: string, language: string): Promise<{ words: Words; old: WordKey[]; digests: Map<string, string> }> {
  const { translatableResource: it } = await ask(store.graphql, IN_LANGUAGE, { id, locale: language })
  // No answer is not "no words": an undo would lose them.
  if (!it) throw new ShopNotRead(`Shopify did not say the words in ${languageName(language)}`)
  const rows = (it.translations ?? []).filter((t: any) => !t.market)
  const keys = Object.keys(WORD_KEYS) as WordKey[]
  const row = (key: WordKey) => rows.find((t: any) => t.key === WORD_KEYS[key])
  return { words: Object.fromEntries(keys.map((key) => [key, row(key)?.value ?? null])), old: keys.filter((key) => row(key)?.outdated), digests: new Map((it.translatableContent ?? []).filter((c: any) => c.digest).map((c: any) => [c.key, c.digest])) }
}

const MENUS = `query NexusShopMenus { menus(first: 20) { nodes { title items { title resourceId items { title resourceId items { title resourceId } } } } pageInfo { hasNextPage } } }`
const DISCOUNTS = `query NexusDiscountsOnCollections($after: String, $query: String!) { discountNodes(first: 10, after: $after, query: $query) { nodes { discount { __typename
  ... on DiscountCodeBasic { title customerGets { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } }
  ... on DiscountAutomaticBasic { title customerGets { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } }
  ... on DiscountCodeBxgy { title customerGets { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } customerBuys { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } }
  ... on DiscountAutomaticBxgy { title customerGets { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } customerBuys { items { ... on DiscountCollections { collections(first: 25) { nodes { id } } } } } }
} } pageInfo { hasNextPage endCursor } } }`
/** The menus and discounts that point at a collection. null = Shopify did not say. The home page and other parts of the theme: Shopify never says. */
export interface UsedIn { menus: string[] | null; discounts: string[] | null }
export async function usedIn(store: Pick<Store, 'graphql'>, id: string): Promise<UsedIn> {
  const orNull = async <T>(work: () => Promise<T | null>) => { try { return await work() } catch { return null } }
  const holds = (items: any[] | undefined): boolean => (items ?? []).some((i) => (i.resourceId && shopNumber(i.resourceId) === shopNumber(id) && /Collection/.test(i.resourceId)) || holds(i.items))
  return {
    menus: await orNull(async () => (await ask(store.graphql, MENUS)).menus.nodes.filter((m: any) => holds(m.items)).map((m: any) => m.title)),
    discounts: await orNull(async () => {
      const hits: string[] = []
      for (let after: string | null = null, pages = 0; pages < 5; pages += 1) {
        const { rows, next } = page<any>((await ask(store.graphql, DISCOUNTS, { after, query: 'status:active OR status:scheduled' })).discountNodes)
        hits.push(...rows.filter(({ discount: d }) => [d.customerGets, d.customerBuys].some((side) => side?.items?.collections?.nodes?.some((c: any) => c.id === id))).map(({ discount: d }) => d.title))
        if (!next) return hits
        after = next
      }
      return hits.length ? hits : null
    }),
  }
}

// ── The parts of a collection that a change touches ─────────────────────────────────────────────────────────────

export interface Parts {
  title?: string; html?: string; seoTitle?: string | null; seoText?: string | null
  /** Shopify's word for it: MANUAL … */
  sort?: string
  rules?: Rules | null
  /** Shopify product → is it chosen by hand? Only the products that the change names. */
  hand?: Record<string, boolean>
  /** The order that buyers see (only with sort MANUAL). To write: these first, in this order; the others follow as they stand. */
  sequence?: string[]
  channels?: Record<string, { name: string; on: boolean; from?: string }>
  /** Other languages: only the words that the change names. */
  words?: Record<string, Words>
}
/** The named ones first, the others behind them as they stand. A named one that is not there is left out. */
export const wantedOrder = (now: readonly string[], first: readonly string[]): string[] => { const front = first.filter((id) => now.includes(id)); return [...front, ...now.filter((id) => !front.includes(id))] }

/** What stands in the store now, of exactly the parts that `like` names. */
export async function readParts(store: Pick<Store, 'graphql'>, c: ShopCollection, like: Parts): Promise<Parts> {
  const now: Parts = {}
  if (like.title !== undefined) now.title = c.title
  if (like.html !== undefined) now.html = c.html
  if (like.seoTitle !== undefined) now.seoTitle = c.seoTitle
  if (like.seoText !== undefined) now.seoText = c.seoText
  if (like.sort !== undefined) now.sort = c.sort
  if (like.rules !== undefined) now.rules = plainRules(c)
  if (like.hand) { const hand = await productsByHand(store, c); now.hand = Object.fromEntries(Object.keys(like.hand).map((id) => [id, hand.has(id)])) }
  if (like.sequence) now.sequence = (await productOrder(store, c.id))?.map((p) => p.id) ?? []
  if (like.channels) now.channels = Object.fromEntries(Object.entries(like.channels).map(([id, { name }]) => { const at = c.channels.find((p) => p.id === id); return [id, { name, on: !!at, ...(at?.from ? { from: at.from } : {}) }] }))
  if (like.words) {
    now.words = {}
    for (const [language, words] of Object.entries(like.words)) { const there = (await wordsIn(store, c.id, language)).words; now.words[language] = Object.fromEntries(Object.keys(words).map((key) => [key, there[key as WordKey] ?? null])) }
  }
  return now
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decoded = (text: string) => text.replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,6})|#x([\da-f]{1,5}));/gi, (all, name, ten, hex) => (name ? ENTITY[name.toLowerCase()] : codeSign(ten ? Number(ten) : parseInt(hex, 16)) ?? all))
const codeSign = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null)
/** The words of a text without its HTML: a new line for each paragraph, one space between words. */
export const wordsOf = (html: string | null | undefined): string => decoded((html ?? '').replace(/<br\s*\/?>|<\/(p|li|h\d|div|ul|ol)>/gi, '\n').replace(/<[^>]*>/g, ''))
  .replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim()
/** The links of a text: the words a buyer presses, and the address behind them. */
export const linksOf = (html: string | null | undefined): Array<{ words: string; to: string }> =>
  [...(html ?? '').matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)(?:<\/a>|$)/gi)].map(([, a, b, c, inside]) => ({ words: wordsOf(inside) || '(a picture)', to: decoded(a ?? b ?? c ?? '').trim() }))
/** What a buyer reads and where the links lead: two texts that are the same in this may still look different. */
const readsAs = (html: string | null | undefined) => JSON.stringify([wordsOf(html), linksOf(html).map((l) => l.to)])
const spelled = (html: string | null | undefined) => (html ?? '').replace(/\s+/g, ' ').replace(/<br ?\/>/gi, '<br>').replace(/> </g, '><').trim()
/**
 * Does this text stand there? Shopify may write a tag in another way, so the words and the links decide. Where only the look was to change they say
 * nothing: a text that still stands exactly as `before` did not take it.
 */
const textStands = (now: string | null | undefined, wanted: string | null | undefined, before: string | null | undefined) =>
  readsAs(now) === readsAs(wanted) && (spelled(now) === spelled(wanted) || before === undefined || spelled(now) !== spelled(before))
/** An address a link may have: secure, or on the store's own pages. As plain text, so that the person who reads it reads what the browser opens. */
function linkFits(rest: string): boolean {
  const to = /^\s+href="([^"]*)"\s*$/i.exec(rest)?.[1].replace(/&amp;/g, '&')
  return to !== undefined && /^(https:\/\/[^/]|\/(?![/\\])|#)/.test(to) && !/[\s\\<>]|&#|&[a-z]+;/i.test(to)
}
const TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'a', 'h2', 'h3', 'h4'])
/** PURE. A text as the store takes it: plain words become paragraphs; HTML may hold only words, lists, headings and links. */
export function htmlOf(text: string): { html: string } | { error: string } {
  if (!/<\/?[a-z!]/i.test(text)) {
    const safe = text.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    return { html: safe ? safe.split(/\n\s*\n/).map((part) => `<p>${part.trim().replace(/\s*\n\s*/g, '<br>')}</p>`).join('') : '' }
  }
  for (const [tag] of text.matchAll(/<[^>]*>?/g)) {
    const [, name = '', rest = ''] = /^<\/?([a-z][a-z0-9]*)(\s[^>]*?)?\s*\/?>$/i.exec(tag) ?? []
    const link = name.toLowerCase() === 'a' && linkFits(rest)
    if (!TAGS.has(name.toLowerCase()) || (rest.trim() && !link)) return { error: `The text holds “${tag.slice(0, 60)}”. Use plain words, or only these: ${[...TAGS].join(', ')}, with links like <a href="https://…"> or <a href="/…">` }
  }
  return { html: text.trim() }
}
const ruleKey = (rules: Rules | null | undefined) => JSON.stringify(rules ? [rules.list.length > 1 ? rules.match : '', rules.list.map((r) => `${r.field} ${r.is} ${r.field === 'price' ? money(r.value) : r.value.trim().toLowerCase()}`).sort()] : null)
/** The day a sales channel is planned for; a day that has passed means: buyers see it. */
export const plannedFor = (channel: { from?: string }): string | null => (channel.from && Date.parse(channel.from) > Date.now() ? channel.from : null)
/** PURE. The parts that do not stand there as they shall, by their names. `before`: how it was, to see whether a text that only looks another way was taken. */
export function differences(now: Parts, wanted: Parts, before?: Parts): Array<keyof Parts> {
  const same: Record<keyof Parts, () => boolean> = {
    title: () => now.title?.trim() === wanted.title?.trim(), html: () => textStands(now.html, wanted.html, before?.html),
    seoTitle: () => filled(now.seoTitle) === filled(wanted.seoTitle), seoText: () => filled(now.seoText) === filled(wanted.seoText),
    sort: () => now.sort === wanted.sort, rules: () => ruleKey(now.rules) === ruleKey(wanted.rules),
    hand: () => Object.entries(wanted.hand!).every(([id, on]) => now.hand?.[id] === on),
    sequence: () => JSON.stringify(now.sequence) === JSON.stringify(wantedOrder(now.sequence ?? [], wanted.sequence!)),
    channels: () => Object.entries(wanted.channels!).every(([id, want]) => { const is = now.channels?.[id]; return !!is && is.on === want.on && (!want.on || plannedFor(is) === plannedFor(want)) }),
    words: () => Object.entries(wanted.words!).every(([language, words]) => (Object.entries(words) as Array<[WordKey, string | null]>).every(([key, value]) => (key === 'text' ? textStands(now.words?.[language]?.text, value, before?.words?.[language]?.text) : filled(now.words?.[language]?.[key]) === filled(value)))),
  }
  return (Object.keys(wanted) as Array<keyof Parts>).filter((key) => wanted[key] !== undefined && !same[key]())
}

// ── Changes ─────────────────────────────────────────────────────────────────────────────────────────────────────

const CREATE = `mutation NexusCollectionCreate($collection: CollectionCreateInput!) { collectionCreate(collection: $collection) { collection { id handle } userErrors { field message } } }`
const UPDATE = `mutation NexusCollectionUpdate($collection: CollectionUpdateInput!) { collectionUpdate(collection: $collection) { collection { id } job { id done } userErrors { field message } } }`
const DELETE = `mutation NexusCollectionDelete($input: CollectionDeleteInput!) { collectionDelete(input: $input) { deletedCollectionId userErrors { field message } } }`
const REORDER = `mutation NexusCollectionReorder($id: ID!, $moves: [MoveInput!]!) { collectionReorderProducts(id: $id, moves: $moves) { job { id done } userErrors { field message } } }`
const PUBLISH = `mutation NexusCollectionPublish($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { field message } } }`
const UNPUBLISH = `mutation NexusCollectionUnpublish($id: ID!, $input: [PublicationInput!]!) { publishableUnpublish(id: $id, input: $input) { userErrors { field message } } }`
const TRANSLATE = `mutation NexusCollectionTranslate($id: ID!, $translations: [TranslationInput!]!) { translationsRegister(resourceId: $id, translations: $translations) { userErrors { field message } } }`
const UNTRANSLATE = `mutation NexusCollectionUntranslate($id: ID!, $keys: [String!]!, $locales: [String!]!) { translationsRemove(resourceId: $id, translationKeys: $keys, locales: $locales) { userErrors { field message } } }`
const JOB = `query NexusShopJob($id: ID!) { job(id: $id) { id done } }`

/** How often a job of Shopify is looked at, and when Nexus stops waiting. */
export const jobPace = { firstMs: 700, everyMs: 2500, endMs: 60_000 }
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** Waits until Shopify's own work is over; null = it is. Else why Nexus stopped waiting. */
async function jobEnds(graphql: ShopifyGraphql, job: { id: string; done: boolean } | null | undefined): Promise<string | null> {
  if (!job?.id || job.done) return null
  let told = false
  for (let ms = jobPace.firstMs, left = jobPace.endMs; left > 0; left -= ms, ms = Math.min(ms * 2, jobPace.everyMs)) {
    await wait(ms)
    // A question that fails is asked again: it changes nothing. A job that Shopify does not know any more is over.
    const answer = await graphql(JOB, { id: job.id }).catch(() => undefined)
    if (answer && (answer.job === null || answer.job?.done)) return null
    told ||= !!answer?.job
  }
  return told ? STILL_WORKS : NO_WORD
}

/** Shopify takes a list of at most 250. */
const LIST_MAX = 250
const picks = (ids: readonly string[]) => ids.map((productId) => ({ productId }))
const conditionInput = (rule: Rule, currency: string) => {
  const relation = RULE_IS[rule.field][rule.is]
  if (rule.field === 'price') return { variantPrice: { relation, value: { amount: money(rule.value), currencyCode: currency } } }
  // One value in each condition: this is a plain rule in every version of Shopify.
  return { [{ tag: 'productTag', type: 'productType', vendor: 'productVendor', title: 'productTitle' }[rule.field]]: { relation, matchType: 'ANY', values: [rule.value.trim()] } }
}
const rulesInput = (rules: Rules, currency: string) => ({ matchType: rules.match === 'any' ? 'ANY' : 'ALL', conditions: rules.list.map((r) => conditionInput(r, currency)) })
// The title of a source is read by nobody but the people who work in Shopify.
const byHandInput = (ids: readonly string[]) => ({ source: { title: 'Products chosen by hand', targetType: 'PRODUCTS', inclusion: { selections: picks(ids) } } })
const byRulesInput = (rules: Rules, currency: string) => ({ source: { title: 'Products by rules', targetType: 'PRODUCTS', inclusion: rulesInput(rules, currency) } })

/**
 * What a run came to. `stopped`: why it did not go to its end; what was asked after that was not sent. `sent`: the parts that went out and were not
 * refused; `unsure`: those of them of which nobody knows whether they stand in the store.
 */
export interface Written { stopped: string | null; sent: Parts; unsure?: Parts }
type Step = { stopped: string | null; unsure?: true }
const ENDED: Step = { stopped: null }
const NOT_SEEN = 'Shopify gave no clear answer, and the store does not show the change. Nexus did not send it again: read the collection in a minute, then ask again if it is still missing'
const STILL_WORKS = 'Shopify took it and still works on it. Read the collection in a minute'
const NO_WORD = 'Shopify took it and did not say whether its work is over. Read the collection in a minute'
/** Parts on top of parts: single products, languages and sales channels are added to those that stand there. */
export function together(base: Parts, more: Parts): Parts {
  const out = { ...base, ...Object.fromEntries(Object.entries(more).filter(([, value]) => value !== undefined)) } as Parts
  if (base.hand && more.hand) out.hand = { ...base.hand, ...more.hand }
  if (base.channels && more.channels) out.channels = { ...base.channels, ...more.channels }
  if (base.words && more.words) { out.words = { ...base.words }; for (const [language, words] of Object.entries(more.words)) out.words[language] = { ...base.words[language], ...words } }
  return out
}
/** PURE. `parts` one by one: a single product, a single word of a language, a single sales channel; everything else whole. */
export function pieces(parts: Parts): Parts[] {
  return Object.entries(parts).filter(([, value]) => value !== undefined).flatMap(([key, value]) => {
    if (key === 'hand' || key === 'channels') return Object.entries(value as object).map(([id, one]) => ({ [key]: { [id]: one } }))
    if (key === 'words') return Object.entries(value as NonNullable<Parts['words']>).flatMap(([language, words]) => Object.entries(words).map(([word, one]) => ({ words: { [language]: { [word]: one } } })))
    return [{ [key]: value }]
  }) as Parts[]
}
/** Why a run could not go on, in words. A fault that is not Shopify's is written down: from here on it stops nothing that already went out. */
function stopWords(error: unknown, id: string | null): string {
  if (error instanceof ShopNotRead) return error.message
  logger.error('[shop-collections] a run broke after something was sent', { collection: id, error: error instanceof Error ? error.message : String(error) })
  return 'Nexus could not go on: it did not understand what the store answered'
}

/** One change, sent once. Without a clear answer the store says whether it stands there. Never throws: it may be there. */
async function send(store: Store, id: string, wanted: Parts, before: Parts, field: string, query: string, variables: Record<string, unknown>): Promise<Step & { refused?: true }> {
  const answer: ShopAnswer<any> = await sendToShop(store.graphql, field, query, variables)
  if (answer.state === 'REFUSED') return { stopped: answer.words, refused: true }
  if (answer.state === 'DONE') { const works = await jobEnds(store.graphql, answer.payload.job); return works ? { stopped: works, unsure: true } : ENDED }
  await wait(jobPace.everyMs)
  try {
    const now = await readCollection(store, id)
    return now && !differences(await readParts(store, now, wanted), wanted, before).length ? ENDED : { stopped: NOT_SEEN, unsure: true }
  } catch (error) { return { stopped: `${SHOP_NOT_SURE}. ${stopWords(error, id)}`, unsure: true } }
}

interface Move { id: string; /** From 0, in the list as it is when this move is made. */ newPosition: string }
/** PURE. The list after these moves, one after the other, as Shopify makes them. */
export const moved = (list: readonly string[], moves: readonly Move[]): string[] => moves.reduce((now, { id, newPosition }) => {
  const others = now.filter((other) => other !== id)
  return [...others.slice(0, Number(newPosition)), id, ...others.slice(Number(newPosition))]
}, [...list])
/** PURE. The fewest moves that bring one order into another (both hold the same products): the longest run that is right already stays. */
export function movesFor(now: readonly string[], wanted: readonly string[]): Move[] {
  const at = new Map(now.map((id, i) => [id, i]))
  // Longest rising run (patience): tails[k] = where a run of k + 1 ends, before[i] = who stands before i in it.
  const tails: number[] = [], before: number[] = []
  wanted.forEach((id, i) => {
    let low = 0, high = tails.length
    while (low < high) { const mid = (low + high) >> 1; if (at.get(wanted[tails[mid]])! < at.get(id)!) low = mid + 1; else high = mid }
    before[i] = low ? tails[low - 1] : -1
    tails[low] = i
  })
  const stays = new Set<number>()
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]) stays.add(i)
  const moves: Move[] = []
  let list = now
  wanted.forEach((id, i) => {
    if (stays.has(i)) return
    const others = list.filter((other) => other !== id)
    moves.push({ id, newPosition: String(i ? others.indexOf(wanted[i - 1]) + 1 : 0) })
    list = moved(list, moves.slice(-1))
  })
  return moves
}

/**
 * Writes the named parts of a collection that is there. Products and order first, then the other languages, the sales channels last. It stops at the
 * first thing that does not go, and says why. A read that fails on the way is such a thing: what went out before it stays said (`sent`).
 */
export async function writeParts(store: Store, id: string, wanted: Parts): Promise<Written> {
  const out: Written = { stopped: null, sent: {} }
  /** One call, and what it was to change. A refused one changed nothing. */
  const go: Go = async (part, before, field, query, variables) => {
    const step = await send(store, id, part, before, field, query, variables)
    if (!step.refused) out.sent = together(out.sent, part)
    if (step.unsure) out.unsure = together({}, part)
    return step
  }
  try { out.stopped = (await writeInTurn(store, id, wanted, go)).stopped } catch (error) { out.stopped = stopWords(error, id) }
  return out
}
type Go = (part: Parts, before: Parts, field: string, query: string, variables: Record<string, unknown>) => Promise<Step>
async function writeInTurn(store: Store, id: string, wanted: Parts, go: Go): Promise<Step> {
  let it = await readCollection(store, id)
  if (!it) return { stopped: 'The store does not show this collection (any more)' }
  const { title, html, seoTitle, seoText, sort, rules, hand, sequence, words, channels } = wanted
  const change: Record<string, unknown> = {
    ...(title !== undefined ? { title } : {}), ...(html !== undefined ? { descriptionHtml: html } : {}), ...(sort !== undefined ? { sortOrder: sort } : {}),
    // Both together: Shopify does not say what a missing one of the two means.
    ...(seoTitle !== undefined || seoText !== undefined ? { seo: { title: (seoTitle === undefined ? it.seoTitle : seoTitle) ?? '', description: (seoText === undefined ? it.seoText : seoText) ?? '' } } : {}),
  }
  const stood: Parts = { html: it.html }
  const update = (more: Record<string, unknown>, standsFor: Parts) => go(standsFor, stood, 'collectionUpdate', UPDATE, { collection: { id, ...more } })
  if (rules) {
    if (!plainRules(it)) return { stopped: 'This collection does not take its products by plain rules any more' }
    const [source] = it.sources, { conditions, matchType } = rulesInput(rules, store.currency)
    change.sourcesToUpdate = [{ condition: { id: source.id, inclusion: { matchType, conditionsToCreate: conditions, conditionsToDelete: source.conditions.map((c) => c.id) } } }]
  }
  const named = Object.entries(hand ?? {}), have = named.length ? await productsByHand(store, it) : new Set<string>()
  const comeIn = named.filter(([pid, on]) => on && !have.has(pid)).map(([pid]) => pid), goOut = named.filter(([pid, on]) => !on && have.has(pid)).map(([pid]) => pid)
  for (let at = 0; at === 0 || at < Math.max(comeIn.length, goOut.length); at += LIST_MAX) {
    const [add, remove] = [comeIn.slice(at, at + LIST_MAX), goOut.slice(at, at + LIST_MAX)]
    const part: Record<string, unknown> = at === 0 ? change : {}
    if (add.length || remove.length) {
      if (at > 0) it = (await readCollection(store, id)) ?? it
      const source = handSource(it)
      if (source === null) return { stopped: 'This collection does not take products by hand' }
      if (source) part.sourcesToUpdate = [{ condition: { id: source.id, inclusion: { ...(add.length ? { selectionsToAdd: picks(add) } : {}), ...(remove.length ? { selectionsToRemove: picks(remove) } : {}) } } }]
      else part.sourcesToCreate = [byHandInput(add)]
    }
    if (!Object.keys(part).length) break
    const done = await update(part, { ...(at === 0 ? { title, html, seoTitle, seoText, sort, rules: rules ?? undefined } : {}), ...(add.length || remove.length ? { hand: Object.fromEntries([...add.map((p) => [p, true]), ...remove.map((p) => [p, false])]) } : {}) })
    if (done.stopped) return done
  }
  if (sequence && (sort ?? it.sort) === SORTS['by-hand'][0]) {
    let now = (await productOrder(store, id))?.map((p) => p.id)
    if (!now) return { stopped: `This collection has more than ${MAX_ARRANGED} products: arrange it in Shopify` }
    const moves = movesFor(now, wantedOrder(now, sequence))
    for (let at = 0; at < moves.length; at += LIST_MAX) {
      const some = moves.slice(at, at + LIST_MAX)
      now = moved(now, some)
      const done = await go({ sequence: now }, {}, 'collectionReorderProducts', REORDER, { id, moves: some })
      if (done.stopped) return done
    }
  }
  for (const [language, texts] of Object.entries(words ?? {})) {
    const { digests, words: stand } = await wordsIn(store, id, language)
    const entries = Object.entries(texts) as Array<[WordKey, string | null]>
    const give = entries.filter(([, value]) => value), take = entries.filter(([, value]) => !value)
    const without = give.filter(([key]) => !digests.has(WORD_KEYS[key]))
    if (without.length) return { stopped: `The words in ${languageName(language)} were not saved: the store's own language has no ${without.map(([key]) => ({ title: 'title', text: 'text', seoTitle: 'title for search engines', seoText: 'text for search engines' })[key]).join(' and no ')} that they could stand for` }
    const translations = give.map(([key, value]) => ({ key: WORD_KEYS[key], locale: language, value, translatableContentDigest: digests.get(WORD_KEYS[key]) }))
    for (const [list, field, query, variables] of [
      [give, 'translationsRegister', TRANSLATE, { id, translations }], [take, 'translationsRemove', UNTRANSLATE, { id, keys: take.map(([key]) => WORD_KEYS[key]), locales: [language] }],
    ] as const) {
      const done = list.length ? await go({ words: { [language]: Object.fromEntries(list) } }, { words: { [language]: stand } }, field, query, variables) : ENDED
      if (done.stopped) return done
    }
  }
  const places = Object.entries(channels ?? {})
  const input = (on: boolean) => places.filter(([, c]) => c.on === on).map(([publicationId, c]) => ({ publicationId, ...(on && plannedFor(c) ? { publishDate: plannedFor(c) } : {}) }))
  for (const [on, field, query] of [[false, 'publishableUnpublish', UNPUBLISH], [true, 'publishablePublish', PUBLISH]] as const) {
    const done = input(on).length ? await go({ channels: Object.fromEntries(places.filter(([, c]) => c.on === on)) }, {}, field, query, { id, input: input(on) }) : ENDED
    if (done.stopped) return done
  }
  return ENDED
}

/** A new collection: its words, where its products come from, their sorting. Everything else (order, languages, channels) goes through `writeParts`. */
export interface NewCollection { title: string; html?: string; seoTitle?: string | null; seoText?: string | null; /** The last part of its address; without it Shopify makes one from the title. */ handle?: string; sort: string; rules?: Rules | null; products?: string[] }
/** Makes a collection once. Nobody sees it before it is put on a sales channel. */
export async function makeCollection(store: Store, made: NewCollection): Promise<{ id: string; stopped: null } | { id: null; stopped: string; unsure?: true }> {
  // Who was there before: after an answer that nobody can read, the new one is the one that was not.
  const before = new Set((await newestCollections(store)).map((c) => c.id))
  const collection = {
    title: made.title, sortOrder: made.sort, ...(made.html ? { descriptionHtml: made.html } : {}), ...(made.handle ? { handle: made.handle } : {}),
    ...(made.seoTitle || made.seoText ? { seo: { title: made.seoTitle ?? '', description: made.seoText ?? '' } } : {}),
    sources: made.rules ? [byRulesInput(made.rules, store.currency)] : made.products?.length ? [byHandInput(made.products.slice(0, LIST_MAX))] : [],
  }
  const answer = await sendToShop<{ collection?: { id: string } }>(store.graphql, 'collectionCreate', CREATE, { collection })
  if (answer.state === 'REFUSED') return { id: null, stopped: answer.words }
  if (answer.state === 'DONE' && answer.payload.collection?.id) return { id: answer.payload.collection.id, stopped: null }
  let read = false
  for (let look = 0; look < 2; look += 1) {
    await wait(jobPace.everyMs)
    const found = await newestCollections(store).catch(() => null)
    read ||= !!found
    const mine = (found ?? []).filter((c) => !before.has(c.id) && sameText(c.title, made.title))
    if (mine.length === 1) return { id: mine[0].id, stopped: null }
    if (mine.length > 1) return { id: null, stopped: `${SHOP_NOT_SURE}: the store now has ${mine.length} new collections called “${made.title}”. Look at them in Shopify`, unsure: true }
  }
  return { id: null, stopped: `${SHOP_NOT_SURE}. The store ${read ? `does not show a new collection “${made.title}” yet` : 'could not be read afterwards'}. Look with shop-collections in a minute before you ask again`, unsure: true }
}

/** Deletes a collection. Its products stay in the store. */
export async function deleteCollection(store: Store, id: string): Promise<Step> {
  const answer = await sendToShop(store.graphql, 'collectionDelete', DELETE, { input: { id } })
  if (answer.state === 'DONE') return ENDED
  if (answer.state === 'REFUSED') return { stopped: answer.words }
  await wait(jobPace.everyMs)
  try { return (await readCollection(store, id)) ? { stopped: NOT_SEEN, unsure: true } : ENDED } catch (error) { return { stopped: `${SHOP_NOT_SURE}. ${stopWords(error, id)}`, unsure: true } }
}
