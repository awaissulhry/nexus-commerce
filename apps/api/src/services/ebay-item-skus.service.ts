/**
 * "Change SKUs there": every SKU of one eBay item as Nexus wants it, in one go. THIS WRITES TO EBAY, so only a verb that asked
 * first may call it: the sizes without a SKU get one, the sizes with another SKU get theirs, and the item itself gets the
 * parent's SKU as its custom label. Until 24 December 2026 the first and the last ran under "Reconcile", which said it only reads.
 */
import prisma from '../db.js'
import { itemSkuOf, sendItemLabel, type ReconcileResult } from './ebay-membership-reconcile.service.js'
import { callTradingApi, escapeXml, siteIdForMarket } from './ebay-trading-api.service.js'
import { adoptSkulessVariations, relabelListingToPoolSkus, type RelabelResult, type SkulessAdoptionResult } from './ebay-variation-relabel.service.js'

/** The product that is the item's main row: its SKU groups the sizes (an extra listing keeps its own parent). */
export async function itemParentSku(itemId: string): Promise<string | undefined> {
  const owner = await prisma.channelListing.findFirst({ where: { channel: 'EBAY', externalListingId: itemId, product: { deletedAt: null, parentId: null } }, select: { product: { select: { sku: true } } } })
  return owner?.product?.sku && !/^\d+$/.test(owner.product.sku) ? owner.product.sku : undefined
}
export async function sendItemSkus(itemId: string, marketplace: string, ctx: { oauthToken: string; connectionId: string }): Promise<RelabelResult & { skulessAdoption?: SkulessAdoptionResult; customLabel?: ReconcileResult['customLabel'] }> {
  const market = marketplace.toUpperCase(), preferred = await itemParentSku(itemId)
  const adoption = await adoptSkulessVariations(itemId, market, ctx, preferred)
  const result = await relabelListingToPoolSkus(itemId, market, ctx)
  const [member, live] = await Promise.all([
    prisma.sharedListingMembership.findFirst({ where: { marketplace: market, itemId }, select: { parentSku: true } }),
    callTradingApi('GetItem', `<?xml version="1.0" encoding="utf-8"?><GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${escapeXml(itemId)}</ItemID><OutputSelector>Item.SKU</OutputSelector></GetItemRequest>`, { oauthToken: ctx.oauthToken, siteId: siteIdForMarket(market), connectionId: ctx.connectionId, market }),
  ])
  // Without an answer of eBay nobody knows the label that stands there: it is left alone.
  const customLabel = /<Item>/.test(live.raw) ? await sendItemLabel(itemId, market, ctx, member?.parentSku ?? preferred ?? itemId, itemSkuOf(live.raw)) : undefined
  return { ...result, ...(adoption.skuless ? { skulessAdoption: adoption } : {}), ...(customLabel ? { customLabel } : {}) }
}
