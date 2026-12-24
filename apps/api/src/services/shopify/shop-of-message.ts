/**
 * Which business a Shopify message belongs to. Called only after the signature was right.
 *
 * One app secret signs the messages of every shop, so a right signature says "from Shopify", not "from the shop we know". The shop
 * is the one the message names, and it must be a name that a connection keeps. Until 24 December 2026 a message of a shop that no
 * active connection had went to "the only connected shop": when a second business switched its shop off in Nexus, its orders were
 * written into the first one, and its "app uninstalled" cut the first one off from Shopify.
 *
 * Every read runs inside one business at a time (`withIngressWorkspace`): row-level security stays on, and nothing is written.
 */
import prisma from '../../db.js'
import { activeChannelRoutes, legacyIngress, verifiedChannelWorkspace, withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { shopifyShopDomain } from '../cx/connectors/shopify/auth.js'

export interface ShopRoute { workspaceId: string; connectionId: string }
/** `connected`: the shops that are connected now, for the one line in the log. `two`: more than one connection has this name. */
export interface NoShop { refused: 'shop_not_connected' | 'shop_connected_twice'; connected: string[] }
export type ShopOfMessage = (ShopRoute & { unnamed?: true }) | NoShop

const NAMES = { id: true, region: true, displayName: true, externalAccountId: true, identity: true } as const
interface Named { region: string | null; displayName: string | null; externalAccountId: string | null; identity: unknown }

/**
 * Every myshopify.com name a connection keeps from its sign-in: what Shopify proved, and the shop its calls go to. Empty: it was
 * never named. The name on the page (`displayName`) is not one of them: a person can type it.
 */
export function shopNamesOf(row: Omit<Named, 'displayName'>): string[] {
  const identity = (row.identity ?? {}) as { username?: unknown; extra?: { myshopifyDomain?: unknown } | null }
  const all = [row.region, row.externalAccountId, identity.username, identity.extra?.myshopifyDomain]
  return [...new Set(all.flatMap((name) => shopifyShopDomain(typeof name === 'string' ? name : null) ?? []))]
}
export const shopNamesOfConnection = async (connectionId: string): Promise<string[] | null> => {
  const row = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: NAMES })
  return row && shopNamesOf(row)
}

/** The active connection a message is for. Throws only when the database could not be read: then nobody knows, and Shopify must send it again. */
export async function shopOfMessage(header: string | undefined): Promise<ShopOfMessage> {
  const shop = shopifyShopDomain(header)
  if (shop) {
    try {
      const { workspaceId, connectionId } = await verifiedChannelWorkspace('SHOPIFY', shop)
      return { workspaceId, connectionId }
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'ingress_account_ambiguous') throw error
    }
  }
  // The index knows a shop by what its sign-in kept. A connection from before that is found by the name its calls go to.
  const active: Array<ShopRoute & { names: string[]; typed: string | null }> = []
  for (const { workspaceId, connectionId } of await activeChannelRoutes('SHOPIFY')) {
    const row = await withIngressWorkspace(workspaceId, () => prisma.channelConnection.findUnique({ where: { id: connectionId }, select: NAMES }))
    if (row) active.push({ workspaceId, connectionId, names: shopNamesOf(row), typed: shopifyShopDomain(row.displayName) })
  }
  const mine = shop ? active.filter((one) => one.names.includes(shop)) : []
  if (mine.length === 1) return { workspaceId: mine[0].workspaceId, connectionId: mine[0].connectionId }
  // One shop in all of Nexus, and nobody ever kept its name: its messages came in like this before, and they still do. A name that
  // a person typed can only speak against it.
  const [only] = active
  if (active.length === 1 && !only.names.length && (!only.typed || only.typed === shop)) return { workspaceId: only.workspaceId, connectionId: only.connectionId, unnamed: true }
  return { refused: mine.length > 1 ? 'shop_connected_twice' : 'shop_not_connected', connected: active.flatMap((one) => (one.names.length ? one.names : one.typed ?? [])) }
}

/**
 * The business that had this shop, also after it was switched off: "app uninstalled" and the requests to delete a buyer's data come
 * late (Shopify sends `shop/redact` two days after the app is gone). Null: nobody ever had it, or two businesses did.
 */
export async function businessThatHadShop(header: string | undefined): Promise<ShopRoute | null> {
  const shop = shopifyShopDomain(header)
  if (!shop) return null
  const found: ShopRoute[] = []
  for (let after: string | undefined; ;) {
    const page: Array<{ id: string }> = await legacyIngress(() => prisma.workspace.findMany({ where: { status: 'active', ...(after ? { id: { gt: after } } : {}) }, select: { id: true }, orderBy: { id: 'asc' }, take: 50 }))
    for (const { id: workspaceId } of page) {
      const rows = await withIngressWorkspace(workspaceId, () => prisma.channelConnection.findMany({ where: { channelType: 'SHOPIFY' }, select: NAMES, orderBy: { updatedAt: 'desc' } }))
      const row = rows.find((one) => shopNamesOf(one).includes(shop))
      if (row) found.push({ workspaceId, connectionId: row.id })
    }
    if (page.length < 50) return found.length === 1 ? found[0] : null
    after = page[page.length - 1].id
  }
}
