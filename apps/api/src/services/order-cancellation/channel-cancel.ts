/**
 * O.50 — is the channel told about a cancel, and the one door to ask it. Each channel has its own switch, all off by default:
 *
 *   NEXUS_ENABLE_AMAZON_ORDER_CANCEL · NEXUS_ENABLE_EBAY_ORDER_CANCEL · NEXUS_ENABLE_SHOPIFY_ORDER_CANCEL   = "true" opens it
 *
 * Off: nothing leaves this server, Nexus cancels the order only here, and the window says so before the press.
 * On (2026-12-24, for all three): the channel is asked FIRST and its answer decides (cancel-ask.ts); Nexus cancels the order,
 * and puts the goods back, only when the channel has cancelled it.
 */
import prisma from '../../db.js'
import { resolveConnection } from '../connection-resolver.service.js'
import { shopifyOrderAccount } from '../shopify/order-actions.service.js'
import { amazonDoor } from './amazon-cancel.js'
import { askChannel, refusedAnswer, type CancelDoor } from './cancel-ask.js'
import { mapReasonToAmazon, mapReasonToShopify } from './cancel-reasons.js'
import type { CancelAnswer, CancelChannel, CancelState } from './cancel-tries.js'
import { ebayDoor } from './ebay-cancel.js'
import { mapReasonToEbay } from './ebay-cancel-reason.js'
import { shopifyDoor } from './shopify-cancel.js'

const SWITCH: Record<CancelChannel, string> = { AMAZON: 'NEXUS_ENABLE_AMAZON_ORDER_CANCEL', EBAY: 'NEXUS_ENABLE_EBAY_ORDER_CANCEL', SHOPIFY: 'NEXUS_ENABLE_SHOPIFY_ORDER_CANCEL' }
export const isCancelChannel = (channel: string): channel is CancelChannel => channel in SWITCH
export const cancelSwitchOf = (channel: CancelChannel): string => SWITCH[channel]
/** Is this channel asked when an order is cancelled in Nexus? */
export const cancelIsOn = (channel: string): boolean => isCancelChannel(channel) && process.env[SWITCH[channel]] === 'true'

export interface ChannelCancelResult {
  ok: boolean
  channel: CancelChannel
  channelOrderId: string
  /** The channel's number: eBay's cancel id, Amazon's file, Shopify's job. */
  ackRef: string | null
  /** The switch is off: the channel was not told. */
  dryRun: boolean
  /** What is known for sure; not there in a dry run. */
  state?: CancelState
  /** What a person reads when it is not cancelled. */
  error?: string
}

export interface OrderAtChannel { id: string; channel: CancelChannel; channelOrderId: string; marketplace: string | null }

/** The channel's door for one order. Throws, in words for people, when Nexus cannot tell where to ask. */
export async function doorOf(order: OrderAtChannel, reason: string): Promise<CancelDoor> {
  if (order.channel === 'SHOPIFY') return shopifyDoor({ shopifyOrderId: order.channelOrderId, accountId: await shopifyOrderAccount({ orderId: order.id }), reason: mapReasonToShopify(reason), note: reason })
  const account = await resolveConnection({ orderId: order.id }).catch(() => null)
  if (!account?.id) throw new Error(`Nexus does not know the ${order.channel === 'EBAY' ? 'eBay' : 'Amazon'} account of this order`)
  if (order.channel === 'EBAY') return ebayDoor({ orderId: order.id, ebayOrderId: order.channelOrderId, reason: mapReasonToEbay(reason), connectionId: account.id })
  const { amazonMarketplaceIdFor } = await import('../reviews/amazon-solicitations.service.js')
  const marketplaceId = amazonMarketplaceIdFor(order.marketplace)
  if (!marketplaceId) throw new Error(`Nexus does not know the Amazon marketplace id of market "${order.marketplace ?? 'none'}"`)
  const items = await prisma.orderItem.findMany({ where: { orderId: order.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { externalLineItemId: true } })
  // A line Amazon's number is missing for: then not one line is named, and the door refuses. Half an order is never cancelled.
  const itemIds = items.every((item) => item.externalLineItemId) ? items.map((item) => item.externalLineItemId!) : []
  return amazonDoor({ orderId: order.id, amazonOrderId: order.channelOrderId, marketplaceId, itemIds, reason: mapReasonToAmazon(reason), accountId: account.id })
}

/** Asks the channel to cancel the order; with its switch off, nothing leaves this server. Never throws. */
export async function cancelAtChannel(order: OrderAtChannel, reason: string, actor: string | null): Promise<ChannelCancelResult> {
  const about = { channel: order.channel, channelOrderId: order.channelOrderId }
  if (!cancelIsOn(order.channel)) return { ok: true, ...about, ackRef: null, dryRun: true }
  let answer: CancelAnswer
  try {
    answer = await askChannel(await doorOf(order, reason), { orderId: order.id, reason, actor })
  } catch (error) {
    // Only `doorOf` throws: the channel was never reached.
    answer = refusedAnswer(error instanceof Error ? error.message : String(error))
  }
  return { ok: answer.state === 'CANCELLED', ...about, ackRef: answer.ref, dryRun: false, state: answer.state, ...(answer.words ? { error: answer.words } : {}) }
}
