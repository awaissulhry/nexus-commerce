/**
 * P1.4b (docs/channel-connections/FINAL-PLAN.md) — Shopify order actions (refund, cancel, tracking) on
 * the 2026-07 GraphQL client with the ORDER's own account. They replace the env-credential
 * `ShopifyEnhancedService` paths, which wrote with a token of no named account and sent operations the
 * API no longer has: `orderCancel(input:)`, `fulfillmentCreate(input: { orderId, lineItemsToFulfill })`,
 * and refund transactions without their `gateway`.
 *
 * Each caller keeps its own switch (P0.1: an order action is not a listing write, so the listing
 * publish mode does not apply). A refusal or a Shopify error throws one plain sentence.
 *
 * `orderCancel`, read in Shopify's own docs (shopify.dev, December 2026): orderId, reason, restock, refundMethod,
 * notifyCustomer (false unless asked), staffNote (255 signs at most); the answer is a job plus `orderCancelUserErrors`; the
 * old `refund` switch is on its way out. NOT confirmed there: every choice inside `OrderCancelRefundMethodInput`
 * (`originalPaymentMethodsRefund` is the one used here), and since which version `refundMethod` may not be left out: it is
 * declared as "must be there", which fits both. Never run against a real shop yet.
 */
import prisma from '../../db.js'
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import { idempotencyKeyFor } from '../gateway/gateway.js'
import { shopifyAdmin, assertShopifyResult as checked } from './admin-client.js'

export const shopifyOrderGid = (id: string) => (id.startsWith('gid://') ? id : `gid://shopify/Order/${id}`)

/**
 * The Shopify account of an order: the one recorded on it; for an order from before accounts were
 * recorded, the only connected Shopify account. With two or more and none recorded: refused — never
 * "the primary".
 */
export async function shopifyOrderAccount(scope: { orderId: string } | { channelOrderId: string }): Promise<string> {
  const order = 'orderId' in scope
    ? await prisma.order.findUnique({ where: { id: scope.orderId }, select: { channel: true, channelConnectionId: true } })
    : await prisma.order.findFirst({ where: { channel: 'SHOPIFY', channelOrderId: scope.channelOrderId }, select: { channel: true, channelConnectionId: true } })
  if (!order) throw new Error('This Shopify order is not in Nexus. Nothing was sent.')
  if (String(order.channel) !== 'SHOPIFY') throw new Error('This order is not a Shopify order. Nothing was sent.')
  if (order.channelConnectionId) return order.channelConnectionId
  // The business's own shops: an order is never of a lent one.
  const active = (await listActiveConnections('SHOPIFY')).filter(isOwnConnection)
  if (active.length === 1) return active[0].id
  throw new Error(active.length === 0
    ? 'No Shopify account is connected. Nothing was sent.'
    : 'This order does not record its Shopify account, and more than one Shopify account is connected. Nothing was sent.')
}

const TRANSACTIONS = `query NexusOrderTransactions($id: ID!) { order(id: $id) { id currencyCode transactions(first: 20) { id kind status gateway amountSet { shopMoney { amount currencyCode } } } } }`

/**
 * Refund `amount` against the order's captured payments, in proportion. `refundCreate` carries
 * `@idempotent(key)` (required since 2026-04): the same return and amount give the same key, so a retry
 * returns the first refund instead of paying twice.
 */
export async function refundShopifyOrder(input: { accountId: string; channelOrderId: string; returnId: string; amount: string; note: string }): Promise<{ refundId: string | null }> {
  const { graphql } = await shopifyAdmin(input.accountId)
  const orderId = shopifyOrderGid(input.channelOrderId)
  const order = (await graphql(TRANSACTIONS, { id: orderId })).order
  if (!order) throw new Error('Shopify does not know this order on the connected account. Nothing was refunded.')
  const refundable = (order.transactions ?? []).filter((tx: any) => (tx.kind === 'CAPTURE' || tx.kind === 'SALE') && tx.status === 'SUCCESS')
  if (!refundable.length) throw new Error('Shopify order has no refundable capture or sale transaction.')
  const captured = refundable.reduce((sum: number, tx: any) => sum + Number(tx.amountSet.shopMoney.amount), 0)
  if (!(captured > 0)) throw new Error('Shopify captured total is zero; nothing to refund against.')
  const total = Number(input.amount)
  if (!(total > 0) || total > captured) throw new Error(`The refund of ${input.amount} is not between 0 and the captured ${captured.toFixed(2)}.`)
  // Proportional shares in cents; the last transaction takes the rounding rest, so the parts add up.
  const cents = Math.round(total * 100)
  let given = 0
  const transactions = refundable.map((tx: any, i: number) => {
    const share = i === refundable.length - 1 ? cents - given : Math.floor((cents * Number(tx.amountSet.shopMoney.amount)) / captured)
    given += share
    return { orderId, parentId: tx.id, gateway: tx.gateway, kind: 'REFUND', amount: (share / 100).toFixed(2) }
  })
  const result = checked((await graphql(`mutation NexusRefundCreate($input: RefundInput!, $key: String!) { refundCreate(input: $input) @idempotent(key: $key) { refund { id legacyResourceId } userErrors { field message } } }`, {
    key: idempotencyKeyFor('shopify-refund', input.returnId, orderId, cents),
    input: { orderId, note: input.note.slice(0, 500), notify: true, transactions },
  })).refundCreate, 'Shopify refund')
  return { refundId: result.refund?.id ?? null }
}

const CANCEL_REASONS = ['CUSTOMER', 'DECLINED', 'FRAUD', 'INVENTORY', 'STAFF', 'OTHER'] as const
export type ShopifyCancelReason = typeof CANCEL_REASONS[number]

/** Shopify said no to a cancel, in its own words: nothing was cancelled. */
export class ShopifyCancelRefused extends Error {}

/**
 * Cancel the order on Shopify WITH the refund: everything the buyer paid goes back the way they paid, the goods go back into
 * Shopify's own stock number (Nexus sends its absolute number afterwards, as always), and Shopify writes to the buyer.
 * Shopify works on it in a job: no mistake here means it took it (order-cancellation/shopify-cancel.ts reads what came of
 * it). Never call it twice for one order without `readShopifyCancel` before.
 */
export async function cancelShopifyOrder(input: { accountId: string; channelOrderId: string; reason: ShopifyCancelReason; staffNote: string }): Promise<{ jobId: string | null }> {
  const { graphql } = await shopifyAdmin(input.accountId)
  const result = await graphql(`mutation NexusOrderCancel($orderId: ID!, $reason: OrderCancelReason!, $restock: Boolean!, $notifyCustomer: Boolean!, $staffNote: String, $refundMethod: OrderCancelRefundMethodInput!) { orderCancel(orderId: $orderId, reason: $reason, restock: $restock, notifyCustomer: $notifyCustomer, staffNote: $staffNote, refundMethod: $refundMethod) { job { id done } orderCancelUserErrors { field message code } } }`, {
    orderId: shopifyOrderGid(input.channelOrderId),
    reason: CANCEL_REASONS.includes(input.reason) ? input.reason : 'OTHER',
    restock: true,
    notifyCustomer: true,
    staffNote: input.staffNote.slice(0, 255),
    refundMethod: { originalPaymentMethodsRefund: true },
  })
  const errors = result.orderCancel?.orderCancelUserErrors ?? []
  if (!result.orderCancel) throw new Error('Shopify cancel returned no result.')
  if (errors.length) throw new ShopifyCancelRefused(errors.map((e: any) => String(e.message ?? '').trim()).filter(Boolean).join('; ') || 'no reason given')
  return { jobId: result.orderCancel.job?.id ?? null }
}

const CANCEL_STATE = 'order(id: $id) { id cancelledAt displayFulfillmentStatus }'
/** The order on Shopify now: cancelled, or left already; and whether Shopify's cancel job is over (`jobId`). Reads only. */
export async function readShopifyCancel(input: { accountId: string; channelOrderId: string; jobId?: string | null }): Promise<{ cancelled: boolean; shipped: boolean; jobDone: boolean }> {
  const { graphql } = await shopifyAdmin(input.accountId)
  const job = input.jobId?.startsWith('gid://') ? input.jobId : null
  const id = shopifyOrderGid(input.channelOrderId)
  const answer = job
    ? await graphql(`query NexusOrderCancelState($id: ID!, $job: ID!) { ${CANCEL_STATE} job(id: $job) { id done } }`, { id, job })
    : await graphql(`query NexusOrderCancelState($id: ID!) { ${CANCEL_STATE} }`, { id })
  if (!answer.order) throw new Error('Shopify does not know this order on the connected account.')
  return { cancelled: !!answer.order.cancelledAt, shipped: ['FULFILLED', 'PARTIALLY_FULFILLED'].includes(String(answer.order.displayFulfillmentStatus)), jobDone: answer.job?.done === true }
}

const FULFILLMENT_ORDERS = `query NexusFulfillmentOrders($id: ID!) { order(id: $id) { id fulfillmentOrders(first: 20) { nodes { id status supportedActions { action } lineItems(first: 100) { nodes { id remainingQuantity lineItem { id } } } } } fulfillments(first: 50) { id trackingInfo(first: 10) { number } } } }`

/** The numeric id of a Shopify gid (`gid://shopify/LineItem/123` → `123`); a plain id unchanged. */
const shopifyNumericId = (id: unknown) => String(id ?? '').split('/').pop() ?? ''

/**
 * Part shipments — the fulfillment-order line items for a parcel's lines (Shopify order line item id + quantity),
 * taken from the open fulfillment orders' remaining quantities. Refused when a line has no units left to fulfil.
 */
function parcelFulfillmentLines(open: any[], lines: Array<{ lineItemId: string; quantity: number }>) {
  const byFo = new Map<string, Array<{ id: string; quantity: number }>>()
  for (const line of lines) {
    let left = line.quantity
    for (const fo of open) {
      for (const foLine of fo.lineItems?.nodes ?? []) {
        if (left <= 0) break
        if (shopifyNumericId(foLine.lineItem?.id) !== shopifyNumericId(line.lineItemId)) continue
        const take = Math.min(left, Number(foLine.remainingQuantity ?? 0))
        if (!(take > 0)) continue
        byFo.set(fo.id, [...(byFo.get(fo.id) ?? []), { id: foLine.id, quantity: take }])
        left -= take
      }
    }
    if (left > 0) throw new Error(`This Shopify order has ${line.quantity - left} of ${line.quantity} units of line ${shopifyNumericId(line.lineItemId)} left to fulfil, and its fulfilments do not carry this tracking number. Nothing was sent.`)
  }
  return [...byFo].map(([fulfillmentOrderId, fulfillmentOrderLineItems]) => ({ fulfillmentOrderId, fulfillmentOrderLineItems }))
}

/**
 * Mark the order shipped with its tracking: one fulfilment for every fulfilment order Shopify can still
 * fulfil. A retry after a lost answer finds the tracking number already on the order and reports it,
 * instead of failing or fulfilling twice.
 *
 * Part shipments — `lines` (Shopify order line item id + quantity): only those units are fulfilled, so a parcel of a
 * part shipment confirms its own lines and the next parcel still finds its own lines open. Absent: the whole order, as
 * before.
 */
export async function fulfilShopifyOrder(input: { accountId: string; channelOrderId: string; tracking: { number: string; company?: string | null; url?: string | null }; lines?: Array<{ lineItemId: string; quantity: number }> }): Promise<{ fulfillmentId: string | null; alreadyThere: boolean }> {
  const { graphql } = await shopifyAdmin(input.accountId)
  const order = (await graphql(FULFILLMENT_ORDERS, { id: shopifyOrderGid(input.channelOrderId) })).order
  if (!order) throw new Error('Shopify does not know this order on the connected account. Nothing was sent.')
  const existing = (order.fulfillments ?? []).find((f: any) => (f.trackingInfo ?? []).some((t: any) => t.number === input.tracking.number))
  if (existing) return { fulfillmentId: existing.id, alreadyThere: true }
  const open = (order.fulfillmentOrders?.nodes ?? []).filter((fo: any) => (fo.supportedActions ?? []).some((a: any) => a.action === 'CREATE_FULFILLMENT'))
  if (!open.length) throw new Error('This Shopify order has nothing left to fulfil, and its fulfilments do not carry this tracking number.')
  const lineItemsByFulfillmentOrder = input.lines?.length
    ? parcelFulfillmentLines(open, input.lines)
    : open.map((fo: any) => ({ fulfillmentOrderId: fo.id }))
  const trackingInfo: Record<string, string> = { number: input.tracking.number }
  if (input.tracking.company) trackingInfo.company = input.tracking.company
  if (input.tracking.url) trackingInfo.url = input.tracking.url
  const result = checked((await graphql(`mutation NexusFulfillmentCreate($fulfillment: FulfillmentInput!) { fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id status trackingInfo(first: 10) { number company url } } userErrors { field message } } }`, {
    fulfillment: { notifyCustomer: true, trackingInfo, lineItemsByFulfillmentOrder },
  })).fulfillmentCreate, 'Shopify fulfilment')
  return { fulfillmentId: result.fulfillment?.id ?? null, alreadyThere: false }
}
