/**
 * Shopify returns → Nexus returns. Until 24 December 2026 a Shopify return came in only with its refund, as "refunded": a buyer's
 * request, and goods on the way, were not seen at all. This reads the orders that have a return, and writes or updates one Nexus
 * return per Shopify return. READS ONLY. Behind NEXUS_ENABLE_SHOPIFY_RETURNS_READ (off): the account needs the right read_returns.
 *
 *   REQUESTED → asked      OPEN → agreed      DECLINED → refused      CANCELED, CLOSED → closed, when no money went
 *
 * A step a person made here stays: Shopify's word only moves a return forward. A return that came in with its refund (webhook
 * refunds/create) is not written again: the order's money rows are the webhook's.
 *
 * Checked on 24 December 2026 with a web search on shopify.dev: the filter `return_status` of the orders query (return_requested,
 * in_progress, …), the statuses of a Return, and that the old reason words are on their way out (a reason now has a handle and a
 * name). NOT confirmed by a page: the exact field names inside `Order.returns` in 2026-07 (requestedAt, customerNote,
 * returnReasonDefinition). A field Shopify does not know makes the read fail with its words in the job log, and nothing is written.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import { lineBySku } from '../orders/change-size/changes.js'
import { generateRmaNumber } from '../returns/return-actions.service.js'
import { handMadeReturn, joinHandMade } from '../returns/join-hand-made.js'
import { MONEY_JOB, moneyWhere } from '../returns/return-facts.js'
import { shopifyAdminReader, type ShopifyReadGraphql } from '../shopify/admin-client.js'

export const SHOPIFY_RETURNS_READ = 'NEXUS_ENABLE_SHOPIFY_RETURNS_READ'
export const shopifyReturnsReadOn = (): boolean => process.env[SHOPIFY_RETURNS_READ] === '1'

const DOCUMENT = `query NexusReturns($query: String!, $after: String) {
  orders(first: 25, after: $after, query: $query, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { id legacyResourceId returns(first: 10) { nodes { id name status createdAt returnLineItems(first: 50) { nodes { ... on ReturnLineItem { id quantity customerNote returnReasonNote returnReasonDefinition { handle name } fulfillmentLineItem { lineItem { id sku } } } } } } } }
  }
}`
export interface ShopifyReturnLine { id: string; quantity: number; customerNote?: string | null; returnReasonNote?: string | null; returnReasonDefinition?: { handle?: string | null; name?: string | null } | null; fulfillmentLineItem?: { lineItem?: { id: string; sku?: string | null } | null } | null }
export interface ShopifyReturn { id: string; name?: string | null; status: string; createdAt?: string | null; returnLineItems: { nodes: ShopifyReturnLine[] } }
interface Page { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{ id: string; legacyResourceId: string; returns: { nodes: ShopifyReturn[] } }> } }

const bare = (id: string) => id.split('/').pop()!
const STEP: Record<string, 'REQUESTED' | 'AUTHORIZED' | 'REJECTED' | 'CLOSED'> = { REQUESTED: 'REQUESTED', OPEN: 'AUTHORIZED', DECLINED: 'REJECTED', CANCELED: 'CLOSED', CLOSED: 'CLOSED' }
const RANK: Record<string, number> = { REQUESTED: 0, AUTHORIZED: 1 }

export async function ingestShopifyReturn(raw: ShopifyReturn, shopifyOrderId: string, accountId: string): Promise<'created' | 'updated' | 'same' | 'no_order' | 'no_lines'> {
  const channelReturnId = bare(raw.id)
  const state = STEP[raw.status?.toUpperCase()] ?? 'REQUESTED'
  const order = await prisma.order.findFirst({ where: { channel: 'SHOPIFY', channelOrderId: { in: [bare(shopifyOrderId), shopifyOrderId] } }, select: { id: true, marketplace: true, currencyCode: true, items: { select: { id: true, sku: true, orderedSku: true, productId: true, externalLineItemId: true } } } })
  const known = await prisma.return.findFirst({ where: { channel: 'SHOPIFY', channelReturnId: { in: [channelReturnId, raw.id] } }, select: { id: true, version: true, status: true, channelState: true, receivedAt: true, refundStatus: true, refunds: { select: { channelStatus: true } } } })
  if (known) {
    const data: Record<string, unknown> = {}
    if (known.channelState !== raw.status) data.channelState = raw.status
    if (state === 'AUTHORIZED' && known.status === 'REQUESTED') Object.assign(data, { status: 'AUTHORIZED', authorizedAt: new Date() })
    if (state === 'REJECTED' && known.status === 'REQUESTED') data.status = 'REJECTED'
    // Shopify closed it, no money went, and nothing came: the buyer gave up. Goods that are here stay a job of ours.
    if (state === 'CLOSED' && known.status in RANK && !known.receivedAt && known.refundStatus === 'PENDING' && !known.refunds.length) data.status = 'REJECTED'
    if (!Object.keys(data).length) return 'same'
    const { count } = await prisma.return.updateMany({ where: { id: known.id, version: known.version }, data: { ...data, version: { increment: 1 } } })
    if (count && data.status) await prisma.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: known.id, action: 'channel-update', metadata: { source: 'shopify-returns-read', from: known.status, to: String(data.status), shopifyState: raw.status } } })
    return count ? 'updated' : 'same'
  }
  if (state === 'CLOSED' || state === 'REJECTED') return 'same'
  if (!order) return 'no_order'
  const lines = raw.returnLineItems.nodes.flatMap((line) => {
    const item = line.fulfillmentLineItem?.lineItem
    const own = item && (order.items.find((l) => l.externalLineItemId === bare(item.id)) ?? lineBySku(order.items, item.sku, 'CHANNEL'))
    const sku = own?.sku ?? item?.sku?.trim()
    return sku ? [{ sku, quantity: Math.max(1, line.quantity), productId: own?.productId ?? null, orderItemId: own?.id ?? null }] : []
  })
  if (!lines.length) return 'no_lines'
  const first = raw.returnLineItems.nodes[0]
  const askedAt = raw.createdAt ? new Date(raw.createdAt) : new Date()
  const reason = first?.returnReasonDefinition?.handle ?? first?.returnReasonDefinition?.name ?? null
  const buyerComment = raw.returnLineItems.nodes.map((l) => l.customerNote?.trim() || l.returnReasonNote?.trim()).filter(Boolean).join(' ') || null
  // A person made it by hand already: it is this one.
  const byHand = await handMadeReturn({ channel: 'SHOPIFY', orderId: order.id, pieces: lines })
  if (byHand) return await joinHandMade(byHand, channelReturnId, { channelState: raw.status, ...(reason ? { reason } : {}), ...(buyerComment ? { buyerComment } : {}), requestedAt: askedAt }, { source: 'shopify-returns-read', channel: 'SHOPIFY', asks: state === 'REQUESTED' }) ? 'updated' : 'same'
  const row = await prisma.return.create({
    data: {
      orderId: order.id, channel: 'SHOPIFY', marketplace: order.marketplace, channelReturnId, rmaNumber: generateRmaNumber(), status: state, channelState: raw.status, currencyCode: order.currencyCode ?? 'EUR', createdAt: askedAt, requestedAt: askedAt, ...(state === 'AUTHORIZED' ? { authorizedAt: askedAt } : {}),
      reason, buyerComment, items: { create: lines },
    },
    select: { id: true },
  })
  await prisma.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: row.id, action: 'create', metadata: { source: 'shopify-returns-read', shopifyReturn: raw.name ?? channelReturnId, account: accountId, itemCount: lines.length } } })
  return 'created'
}

/** Every shop this business owns (a lent one is read by its owner), the orders with an open return, page by page. One shop that fails does not stop the others. */
export async function readShopifyReturns(options: { read?: (accountId: string) => Promise<ShopifyReadGraphql>; pages?: number } = {}): Promise<{ shops: number; read: number; created: number; updated: number; noOrder: number; failed: number }> {
  const sum = { shops: 0, read: 0, created: 0, updated: 0, noOrder: 0, failed: 0 }
  const reader = options.read ?? (async (accountId: string) => (await shopifyAdminReader(accountId)).read)
  for (const shop of (await listActiveConnections('SHOPIFY')).filter(isOwnConnection)) {
    sum.shops++
    try {
      const read = await reader(shop.id)
      for (let page = 0, after: string | null = null; page < (options.pages ?? 20); page++) {
        const { data, errors } = await read<Page>(DOCUMENT, { query: 'return_status:return_requested OR return_status:in_progress OR return_status:inspection_complete OR return_status:returned', after })
        if (errors.length || !data) throw new Error(errors[0]?.message ?? 'Shopify answered nothing')
        for (const order of data.orders.nodes) for (const one of order.returns.nodes) {
          sum.read++
          try {
            const outcome = await ingestShopifyReturn(one, order.legacyResourceId ?? order.id, shop.id)
            if (outcome === 'created') sum.created++; else if (outcome === 'updated') sum.updated++; else if (outcome === 'no_order') sum.noOrder++
          } catch (error) { sum.failed++; logger.warn('shopify returns: one return could not be written', { shop: shop.id, error: error instanceof Error ? error.message : String(error) }) }
        }
        if (!data.orders.pageInfo.hasNextPage) break
        after = data.orders.pageInfo.endCursor
      }
    } catch (error) { sum.failed++; logger.warn('shopify returns: a shop could not be read', { shop: shop.id, error: error instanceof Error ? error.message : String(error) }) }
  }
  return sum
}

/**
 * The one open return of this order that holds these pieces and whose buyer has no money yet; two that fit, or none: null. One whose
 * other size is kept or sent counts too: the money that somebody pays on Shopify's page is written on it, and stops the swap.
 */
export async function openReturnOf(orderId: string, skus: string[]): Promise<string | null> {
  const open = await prisma.return.findMany({ where: { AND: [{ orderId }, moneyWhere(...MONEY_JOB, 'swapped')] }, select: { id: true, items: { select: { sku: true } } } })
  const fits = open.filter((r) => skus.every((sku) => r.items.some((i) => i.sku === sku)))
  return fits.length === 1 ? fits[0].id : null
}
