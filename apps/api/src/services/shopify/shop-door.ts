/**
 * The one door of Claude's Shopify tools: which store, what it is like, may Nexus do this there, which products it holds, and a change
 * that is sent once and says exactly what is known afterwards.
 *
 * Every call goes through `shopifyAdmin` (the channel gateway: account state, rate limits, the call ledger, and the switch
 * NEXUS_ENABLE_SHOPIFY_PUBLISH for everything a buyer sees in the store).
 */
import prisma from '../../db.js'
import { listActiveConnections, isOwnConnection, resolveConnection } from '../connection-resolver.service.js'
import { GatewayRefusal } from '../gateway/gateway.js'
import { getShopifyPublishMode } from '../shopify-publish-gate.service.js'
import { shopifyAdmin, type ShopifyGraphql, type ShopifyUserError } from './admin-client.js'
import { nobodyKnows } from './unclear-answer.js'

/** The Shopify store of this business: the one asked for, or its only one. A store another business shares is never taken. */
export async function theShop(accountId?: string | null): Promise<{ accountId: string; name: string } | { error: string }> {
  const own = (await listActiveConnections('SHOPIFY')).filter(isOwnConnection)
  const named = (row: (typeof own)[number]) => row.accountLabel || row.displayName || row.region || 'the Shopify store'
  if (accountId) {
    const row = own.find((c) => c.id === accountId)
    return row ? { accountId: row.id, name: named(row) } : { error: 'This business has no such Shopify store. channel-connections lists its accounts.' }
  }
  if (!own.length) return { error: 'This business has no connected Shopify store. A person connects one in Settings, Channels.' }
  if (own.length > 1) return { error: `This business has ${own.length} Shopify stores (${own.map((c) => `${named(c)}: ${c.id}`).join('; ')}): name one (accountId).` }
  return { accountId: own[0].id, name: named(own[0]) }
}

/** Why nothing would reach the store now, or null when a change is really sent. */
export function shopHeld(): string | null {
  const mode = getShopifyPublishMode()
  return mode === 'live' ? null : mode === 'gated' ? 'Shopify publishing is switched off on this server: nothing would be sent' : 'Shopify publishing is a dry run on this server: nothing would be sent'
}

/**
 * Does the store let Nexus do this (`write_discounts`)? An account that wrote no list of rights down is asked anyway; Shopify answers. A
 * write right holds its read right.
 */
export async function shopLacks(accountId: string, right: string): Promise<string | null> {
  const { grantedScopes } = await resolveConnection({ accountId })
  if (!grantedScopes?.length || grantedScopes.includes(right) || (right.startsWith('read_') && grantedScopes.includes(right.replace('read_', 'write_')))) return null
  return `Shopify has not given Nexus this right (${right}). A person connects the store again in Settings, Channels.`
}

export interface ShopFacts { accountId: string; domain: string; name: string; currency: string; /** IANA: "Europe/Rome". Days of a discount are days here. */ timezone: string; /** The store's own language. */ language: string; /** Every language buyers can read. */ languages: string[] }
export async function shopFacts(accountId: string): Promise<ShopFacts & { graphql: ShopifyGraphql }> {
  const { graphql, domain } = await shopifyAdmin(accountId)
  const { shop, shopLocales } = await graphql('query NexusShopFacts { shop { name currencyCode ianaTimezone } shopLocales { locale primary published } }')
  const locales = shopLocales as Array<{ locale: string; primary: boolean; published: boolean }>
  return { accountId, domain, name: shop.name, currency: shop.currencyCode, timezone: shop.ianaTimezone, language: locales.find((l) => l.primary)?.locale ?? 'en', languages: locales.filter((l) => l.primary || l.published).map((l) => l.locale), graphql }
}

export const shopNumber = (id: unknown): string => String(id ?? '').split('/').pop()!.split('?')[0]
export const shopGid = (kind: string, id: string): string => (id.startsWith('gid://') ? id : `gid://shopify/${kind}/${id}`)

export interface ShopProduct { productId: string; sku: string; /** The Shopify products of this Nexus product: one, or one for each colour. */ gids: string[] }
/**
 * The Shopify products behind Nexus products, named by id or SKU (a size names its family). A family that shows each colour as a product of
 * its own has several. From what Nexus knows; the store is not asked.
 */
export async function shopProductsOf(accountId: string, refs: readonly string[]): Promise<{ found: ShopProduct[]; unknown: string[]; /** Known in Nexus, not in this store. */ notThere: string[] }> {
  const wanted = [...new Set(refs.map((r) => r.trim()).filter(Boolean))]
  const products = wanted.length ? await prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: { in: wanted } }, { sku: { in: wanted } }] }, select: { id: true, sku: true, parentId: true } }) : []
  const unknown: string[] = [], families = new Map<string, string>()
  for (const ref of wanted) {
    const hit = products.find((p) => p.id === ref) ?? products.find((p) => p.sku === ref)
    if (hit) families.set(hit.parentId ?? hit.id, ref); else unknown.push(ref)
  }
  const ids = [...families.keys()]
  const [mains, listings, colours] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, sku: true } }),
    prisma.channelListing.findMany({
      where: { channel: 'SHOPIFY', channelConnectionId: accountId, externalListingId: { not: null }, product: { deletedAt: null, OR: [{ id: { in: ids } }, { parentId: { in: ids } }] } },
      select: { externalListingId: true, productId: true, product: { select: { parentId: true } } },
    }),
    prisma.shopifyColourProduct.findMany({ where: { channelConnectionId: accountId, familyId: { in: ids }, state: 'LINKED', shopifyProductId: { not: null } }, select: { familyId: true, shopifyProductId: true } }),
  ])
  const found: ShopProduct[] = [], notThere: string[] = []
  for (const id of ids) {
    const main = mains.find((m) => m.id === id)
    if (!main) { unknown.push(families.get(id)!); continue }
    const own = colours.filter((c) => c.familyId === id).map((c) => shopGid('Product', c.shopifyProductId!))
    const listed = listings.filter((l) => (l.product?.parentId ?? l.productId) === id && /^(gid:\/\/shopify\/Product\/)?\d+$/.test(l.externalListingId!)).map((l) => shopGid('Product', l.externalListingId!))
    const gids = [...new Set([...own, ...listed])]
    if (gids.length) found.push({ productId: id, sku: main.sku, gids }); else notThere.push(main.sku)
  }
  return { found, unknown, notThere }
}

/** What is known after a change was sent: done; surely not done; or nobody knows (then read the store, never send it a second time). */
export type ShopAnswer<T> = { state: 'DONE'; payload: T } | { state: 'REFUSED'; words: string; errors: ShopifyUserError[] } | { state: 'NOT_SURE'; words: string }
export const SHOP_NOT_SURE = 'Not sure: Shopify gave no clear answer. It may have been done'
/** Sends one change ONCE. `field`: the name of the mutation ("discountCodeBasicCreate"). Never throws, never tries again. */
export async function sendToShop<T = any>(graphql: ShopifyGraphql, field: string, query: string, variables: Record<string, unknown>): Promise<ShopAnswer<T>> {
  const plain = (words: string) => words.replace(/[.\s]+$/, '')
  try {
    const payload = (await graphql(query, variables))[field] as (T & { userErrors?: ShopifyUserError[]; mediaUserErrors?: ShopifyUserError[] }) | null | undefined
    const errors = [...(payload?.userErrors ?? []), ...(payload?.mediaUserErrors ?? [])]
    if (errors.length) return { state: 'REFUSED', words: `Shopify refused it: ${plain(errors.map((e) => String(e.message ?? '').trim()).filter(Boolean).join('; ')) || 'no reason given'}`, errors }
    return payload ? { state: 'DONE', payload } : { state: 'NOT_SURE', words: SHOP_NOT_SURE }
  } catch (error) {
    const words = plain(error instanceof Error ? error.message : String(error))
    // A refusal of our own gateway never left the house.
    if (error instanceof GatewayRefusal || !nobodyKnows(error)) return { state: 'REFUSED', words: /access denied|access scope/i.test(words) ? `Shopify has not given Nexus this right: ${words}` : words, errors: [] }
    return { state: 'NOT_SURE', words: SHOP_NOT_SURE }
  }
}
