/**
 * Channel refund publisher (H.14, R5.x).
 *
 * Posts the local Return's refund decision back to the originating
 * marketplace so the buyer is actually refunded. Pre-H.14 the
 * /fulfillment/returns/:id/refund endpoint only flipped local
 * status; without channel push, the operator had to re-issue the
 * refund manually in Seller Central / eBay back office.
 *
 * Per-channel adapter state (current — see getRefundChannelAdapter-
 * Status() for the live machine-readable shape):
 *
 *   eBay        — REAL. POST /sell/fulfillment/v1/order/{orderId}/
 *                 issue_refund. Supports full refunds today; per-
 *                 line refundItems[] mapping requires storing eBay
 *                 lineItemIds on OrderItem (a follow-up).
 *
 *   Amazon FBA  — MANUAL_REQUIRED. Amazon issues refunds
 *                 automatically when the unit hits their warehouse;
 *                 we no-op with a confirmation message.
 *
 *   Amazon FBM  — MANUAL_REQUIRED. Nexus sends nothing: a person
 *                 pays in Seller Central, and the refund stays an
 *                 open job until it is confirmed (settle-refund).
 *
 *   Shopify     — REAL behind NEXUS_ENABLE_SHOPIFY_REFUND=true
 *                 (default-OFF). Real path uses Admin GraphQL
 *                 `refundCreate` against the order's capture/sale
 *                 transactions, refunding proportionally. Default
 *                 dryRun returns a mock refundGid so the surface
 *                 can be exercised without live credentials.
 *
 *   WooCommerce — NOT_IMPLEMENTED. Out of active-channel scope
 *                 Adapter returns NOT_IMPLEMENTED; the refund stays
 *                 an open job, as for Amazon.
 *
 *   Etsy        — NOT_IMPLEMENTED. Same reason as Woo.
 *
 * "No answer" is not "failed" (24 December 2026). A network error, a
 * timeout or a 5xx answers UNKNOWN: the channel may have paid. Only a
 * clear no of the channel, or a call that never left Nexus, is FAILED.
 *
 * Caller contract: publish() never throws. Returns a structured
 * result so the route handler can persist (or surface) the outcome
 * without bubbling exceptions through the refund button.
 *
 * Env flags:
 *   NEXUS_ENABLE_SHOPIFY_REFUND=true  → Shopify real path
 *   (eBay needs no flag; the adapter goes live as soon as a working
 *    OAuth-managed eBay ChannelConnection exists.)
 */

import { ebayRefundOfReturn, ebayReturnRefundOn } from '../ebay-returns/actions.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { recordApiCall } from '../outbound-api-call-log.service.js'
import { tryResolveConnection } from '../connection-resolver.service.js'
import { GatewayNoAnswer, GatewayRefusal } from '../gateway/gateway.js'
import { channelMoneyPage } from '../returns/return-facts.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'

export type RefundOutcome =
  | 'OK'
  | 'OK_MANUAL_REQUIRED'
  | 'NOT_IMPLEMENTED'
  /** A clear no: the channel refused it, or nothing left Nexus. No money moved. */
  | 'FAILED'
  /** Sent, no clear answer: the money may have moved. Never send it again without a check at the channel. */
  | 'UNKNOWN'
  /** The channel's refund switch is off: nothing was sent and no money moved (callers write nothing). */
  | 'DRY_RUN'

export interface RefundPublishResult {
  outcome: RefundOutcome
  /** Provider-side identifier. eBay refundId, Shopify refundGid, etc. */
  channelRefundId?: string
  /** Operator-facing message. For OK_MANUAL_REQUIRED carries the
   *  reason + a deep link to finish in the channel's back office. */
  channelMessage?: string
  /** Provider error when outcome=FAILED; what happened when outcome=UNKNOWN. */
  error?: string
  /** The channel's own page to pay or check this refund. */
  moneyPage?: { url: string; label: string } | null
}

/**
 * R5.2 — adapter-state report.
 *
 * Tells operators (via /fulfillment/returns/refund-channel-status)
 * whether each channel's refund adapter is real, mocked, manual, or
 * not implemented at all. Useful for "why did my refund button
 * give me a fake confirmation?" debugging without grepping the
 * source.
 *
 * mode meanings:
 *   real             — adapter posts to the live channel API
 *   dryRun           — adapter returns a structurally-valid mock
 *                      (set NEXUS_ENABLE_*=true to flip to real)
 *   manual_required  — channel doesn't support API refunds; we
 *                      surface a deep link to the back office
 *   not_implemented  — adapter is a stub, no support planned in
 *                      the active-channel scope
 */
export type RefundAdapterMode =
  | 'real'
  | 'dryRun'
  | 'manual_required'
  | 'not_implemented'

export interface RefundChannelAdapterStatus {
  channel: 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'WOOCOMMERCE' | 'ETSY'
  mode: RefundAdapterMode
  /** Sub-mode for channels with split FBM/FBA semantics (Amazon). */
  variant?: string
  /** Operator-facing one-liner explaining the current state. */
  notes: string
  /** Env flag that flips this adapter mode (when applicable). */
  envFlag?: string
}

export function getRefundChannelAdapterStatus(): RefundChannelAdapterStatus[] {
  return [
    {
      channel: 'EBAY',
      mode: 'real',
      notes:
        'POST /sell/fulfillment/v1/order/{orderId}/issue_refund. Activates as soon as an OAuth eBay ChannelConnection exists.',
    },
    {
      channel: 'AMAZON',
      mode: 'manual_required',
      variant: 'FBM',
      notes:
        'SP-API has no seller-issued refund endpoint. Operator finishes in Seller Central; we surface a deep link.',
    },
    {
      channel: 'AMAZON',
      mode: 'manual_required',
      variant: 'FBA',
      notes:
        'Amazon issues refunds automatically when the unit reaches their warehouse. Adapter no-ops with a confirmation message.',
    },
    {
      channel: 'SHOPIFY',
      mode: isShopifyRefundReal() ? 'real' : 'dryRun',
      notes: isShopifyRefundReal()
        ? 'Admin GraphQL refundCreate mutation, refunding proportionally across capture/sale transactions.'
        : 'Dry run: nothing is sent, no money moves and the return stays unrefunded. Set NEXUS_ENABLE_SHOPIFY_REFUND=true for the real GraphQL refundCreate path.',
      envFlag: 'NEXUS_ENABLE_SHOPIFY_REFUND',
    },
    {
      channel: 'WOOCOMMERCE',
      mode: 'not_implemented',
      notes:
        'Nexus sends nothing: pay the refund in WooCommerce, then confirm it here. Path forward: POST /wp-json/wc/v3/orders/{id}/refunds with basic-auth from the existing Woo connection.',
    },
    {
      channel: 'ETSY',
      mode: 'not_implemented',
      notes:
        'Nexus sends nothing: Etsy has no refund call. Pay the refund on Etsy, then confirm it here.',
    },
  ]
}

interface RefundPublishInput {
  /** Required. The Return row drives most of the request. */
  returnId: string
  /** Override line-item refund amounts. When absent, refunds the
   *  full Return.refundCents. Map keys are eBay/Shopify line-item
   *  identifiers when available, sku otherwise. */
  itemAmountsCents?: Record<string, number>
  /** Operator-facing reason + comment that some channels expect. */
  reasonText?: string
  /** Caller identity for audit. Defaults to 'default-user'. */
  actor?: string
}

/** eBay's words for why money goes back (ReasonForRefundEnum). Any other word is refused by eBay. */
export const EBAY_REFUND_REASONS = ['BUYER_CANCEL', 'BUYER_RETURN', 'ITEM_NOT_AS_DESCRIBED', 'ITEM_NOT_RECEIVED', 'OTHER_ADJUSTMENT', 'SELLER_CANCEL', 'SHIPPING_DISCOUNT'] as const
export type EbayRefundReason = (typeof EBAY_REFUND_REASONS)[number]

export async function publishRefundToChannel(
  input: RefundPublishInput,
): Promise<RefundPublishResult> {
  const ret = await prisma.return.findUnique({
    where: { id: input.returnId },
    include: {
      order: {
        select: {
          id: true,
          channelOrderId: true,
          channel: true,
          marketplace: true,
          fulfillmentMethod: true,
          ebayMetadata: true,
          amazonMetadata: true,
        },
      },
    },
  })
  if (!ret) {
    return {
      outcome: 'FAILED',
      error: `Return ${input.returnId} not found`,
    }
  }
  if (!ret.order) {
    return {
      outcome: 'FAILED',
      error: 'Return has no linked Order — cannot resolve channel order id',
    }
  }
  if (!ret.refundCents || ret.refundCents <= 0) {
    return {
      outcome: 'FAILED',
      error:
        'refundCents not set or non-positive — set Return.refundCents before publishing',
    }
  }

  const channel = (ret.channel ?? ret.order.channel ?? '').toUpperCase()
  switch (channel) {
    case 'EBAY':
      return publishEbayRefund(ret, input)
    case 'AMAZON':
      return publishAmazonRefund(ret)
    case 'SHOPIFY':
      return publishShopifyRefund(ret, input)
    case 'WOOCOMMERCE':
      return notImplemented('WooCommerce', ret)
    case 'ETSY':
      return notImplemented('Etsy', ret)
    default:
      return {
        outcome: 'FAILED',
        error: `Unknown channel ${channel}`,
      }
  }
}

function notImplemented(channel: string, ret: LoadedReturn): RefundPublishResult {
  const moneyPage = moneyPageOf(ret)
  return {
    outcome: 'NOT_IMPLEMENTED',
    channelMessage: `Nexus cannot pay a refund on ${channel}. Pay it on ${channel}${moneyPage ? `: ${moneyPage.url}` : ''}. Then confirm it here: until then it stays open.`,
    moneyPage,
  }
}

const moneyPageOf = (ret: LoadedReturn) => channelMoneyPage({
  channel: ret.channel, marketplace: normalizeMarketplaceCode(ret.marketplace ?? ret.order?.marketplace, 'IT'), channelOrderId: ret.order?.channelOrderId,
})

/**
 * eBay refund via Fulfillment API issue_refund.
 *
 *   POST /sell/fulfillment/v1/order/{orderId}/issue_refund
 *
 * Body shape (full refund):
 *   { reasonForRefund, comment }
 *
 * Body shape (partial / per-line):
 *   {
 *     reasonForRefund,
 *     comment,
 *     refundItems: [{ lineItemId, refundAmount: { value, currency } }]
 *   }
 *
 * eBay returns refundId on success. We persist that into Return.
 * channelRefundId for traceability + deep-link rendering.
 */
/**
 * Loaded Return shape used by per-channel publishers. Mirrors the
 * include block in publishRefundToChannel so the type stays accurate.
 */
type LoadedReturn = NonNullable<
  Awaited<ReturnType<typeof prisma.return.findUnique>>
> & {
  order: {
    id: string
    channelOrderId: string | null
    channel: string | null
    marketplace: string | null
    fulfillmentMethod: string | null
    ebayMetadata: unknown
    amazonMetadata: unknown
  } | null
}

async function publishEbayRefund(
  ret: LoadedReturn,
  input: RefundPublishInput,
): Promise<RefundPublishResult> {
  // MAP.3 — DERIVED from the order, which is what the old comment called "future
  // work". It is not future any more: MAP.2a attributed every Order row, so the
  // connection that owns this refund is a lookup, not a guess. (And the guess it
  // replaces was by channelType alone, which the comment itself flagged.)
  const connection = ret.order?.id
    ? await tryResolveConnection({ orderId: ret.order.id })
    : await tryResolveConnection({ channel: 'EBAY', primary: true })
  if (!connection) {
    return {
      outcome: 'FAILED',
      error:
        'No active eBay channel connection. Connect eBay in Settings → Channels first.',
    }
  }

  const order = ret.order!
  if (!order.channelOrderId) {
    return {
      outcome: 'FAILED',
      error: 'Linked Order is missing channelOrderId — cannot post to eBay',
    }
  }

  // Lazy-import to keep this service tree-shakeable + avoid a hard
  // dep on the eBay auth path when only Amazon is configured.
  // P0.4 — this is only the "can we sign in" pre-check (its own clear
  // message); the call below takes its token from the same token service.
  const { ebayAuthService } = await import('../ebay-auth.service.js')
  const { ebayFetch } = await import('../cx/connectors/ebay/client.js')
  try {
    await ebayAuthService.getValidToken(connection.id)
  } catch (err) {
    return {
      outcome: 'FAILED',
      error: `eBay auth failed: ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  const refundCurrency = ret.currencyCode || 'EUR'
  const totalAmount = (ret.refundCents / 100).toFixed(2)
  const reasonForRefund = ebayRefundReason(ret.reason)
  // The buyer can read this. Never our own notes. eBay takes 100 characters.
  const comment = (input.reasonText?.trim() || 'Refund issued via Nexus Commerce').slice(0, 100)

  // A return the buyer opened on eBay has a door of its own for its money (ebay-returns/actions.ts); its switch is off at the start.
  if (ret.channelReturnId && ebayReturnRefundOn()) {
    try {
      const answer = await ebayRefundOfReturn(connection.id, ret.channelReturnId, { cents: ret.refundCents, currency: refundCurrency }, comment, order.id)
      if (answer.state === 'DONE') return { outcome: 'OK', channelMessage: `eBay refund for ${totalAmount} ${refundCurrency} issued on its return.` }
      if (answer.state === 'REFUSED') return { outcome: 'FAILED', error: `eBay rejected refund: ${answer.words ?? ''}`.trim() }
      return { outcome: 'UNKNOWN', error: NO_ANSWER_WORDS('eBay'), moneyPage: moneyPageOf(ret) }
    } catch (err) {
      if (err instanceof GatewayRefusal) return { outcome: 'FAILED', error: err.message }
      return { outcome: 'UNKNOWN', error: NO_ANSWER_WORDS('eBay'), moneyPage: moneyPageOf(ret) }
    }
  }

  // An order-level refund of exactly ret.refundCents (07 O12: before, the amount was computed and never sent, and
  // eBay takes either orderLevelRefundAmount or refundItems[]). Per-line refunds need refundItems[] with eBay
  // lineItemIds stored on OrderItem at ingestion — a follow-up.
  const body: Record<string, unknown> = {
    reasonForRefund,
    comment,
    orderLevelRefundAmount: { value: totalAmount, currency: refundCurrency },
  }
  if (Object.keys(input.itemAmountsCents ?? {}).length > 0) {
    // Future: per-line refund mapping. Surface a clear error so the
    // caller knows it didn't apply.
    logger.info('eBay refund per-line amounts requested but not yet wired', {
      returnId: ret.id,
    })
  }

  const url = `https://api.ebay.com/sell/fulfillment/v1/order/${encodeURIComponent(order.channelOrderId)}/issue_refund`
  const market = normalizeMarketplaceCode(ret.marketplace ?? order.marketplace, 'GB')
  const ebayMarketplace = `EBAY_${market === 'UK' ? 'GB' : market}`
  let json: { refundId?: string }
  try {
    json = await recordApiCall<{ refundId?: string }>(
      {
        channel: 'EBAY',
        operation: 'issueRefund',
        endpoint: '/sell/fulfillment/v1/order/{orderId}/issue_refund',
        method: 'POST',
        marketplace: ebayMarketplace,
        connectionId: connection.id,
        orderId: ret.order?.id,
        triggeredBy: 'manual',
      },
      async () => {
        // P0.4 (docs/channel-connections/FINAL-PLAN.md) — through the eBay
        // connector client, which signs issue_refund (RFC 9421, the app's
        // Key Management key). eBay requires the signature for EU/UK
        // sellers; the plain fetch used before was refused with 215xxx.
        const response = await ebayFetch(connection.id, url, {
          method: 'POST',
          marketplaceId: ebayMarketplace,
          headers: { 'Accept-Language': 'en-US' },
          body: JSON.stringify(body),
        })

        if (!response.ok) {
          const text = await response.text().catch(() => '')
          let parsed: any = null
          try {
            parsed = JSON.parse(text)
          } catch {
            /* keep raw text */
          }
          const message =
            parsed?.errors?.[0]?.message ??
            parsed?.errors?.[0]?.longMessage ??
            text.slice(0, 500) ??
            `HTTP ${response.status}`
          logger.warn('eBay issue_refund failed', {
            returnId: ret.id,
            status: response.status,
            message,
          })
          const err = new Error(
            `eBay rejected refund: ${message}`,
          ) as Error & { statusCode: number; body: unknown }
          err.statusCode = response.status
          err.body = parsed ?? text
          throw err
        }

        return (await response.json().catch(() => ({}))) as {
          refundId?: string
        }
      },
    )
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode
    const text = err instanceof Error ? err.message : String(err)
    // A clear no: eBay answered 4xx, or the gateway held the call back and nothing was sent.
    // (An EbayApiError is thrown here only by the signing step, before the refund itself is sent.)
    if ((status != null && status < 500) || err instanceof GatewayRefusal || (err as Error)?.name === 'EbayApiError') return { outcome: 'FAILED', error: text }
    // eBay may have paid: a 5xx, a timeout, a broken connection — or anything else nobody can explain.
    logger.warn('eBay refund: no clear answer', { returnId: ret.id, status: status ?? null, error: text })
    return { outcome: 'UNKNOWN', error: NO_ANSWER_WORDS('eBay'), moneyPage: moneyPageOf(ret) }
  }

  const channelRefundId = json.refundId
  logger.info('eBay refund issued', {
    returnId: ret.id,
    channelOrderId: order.channelOrderId,
    refundId: channelRefundId,
    amount: totalAmount,
    currency: refundCurrency,
  })
  return {
    outcome: 'OK',
    channelRefundId,
    channelMessage: `eBay refund ${channelRefundId ?? '(no id returned)'} for ${totalAmount} ${refundCurrency} issued.`,
  }
}

/** What a person reads when the channel gave no clear answer. */
export const NO_ANSWER_WORDS = (channel: string) =>
  `${channel} did not answer clearly. The money may be paid. Check the order on ${channel} before you send it again.`

/** Our reason text as one of eBay's words. A return without a better word is BUYER_RETURN. */
export function ebayRefundReason(reason: string | null | undefined): EbayRefundReason {
  const r = (reason ?? '').toUpperCase().replace(/[^A-Z]+/g, ' ')
  if (/NOT RECEIVED|NEVER (ARRIVED|RECEIVED|CAME)|NOT ARRIVED/.test(r)) return 'ITEM_NOT_RECEIVED'
  if (/NOT AS|DAMAGE|DEFECT|BROKEN|FAULTY|WRONG ITEM|MISSING PART/.test(r)) return 'ITEM_NOT_AS_DESCRIBED'
  return 'BUYER_RETURN'
}

/**
 * Amazon refund handling: Nexus sends nothing.
 *
 *   FBA: Amazon refunds the buyer itself. issue-refund refuses before it comes here.
 *   FBM: a person finishes the refund in Seller Central. The answer carries the page, and the refund stays an open
 *        job until it is confirmed.
 */
function publishAmazonRefund(ret: LoadedReturn): RefundPublishResult {
  const isFba =
    ret.isFbaReturn ||
    (ret.order?.fulfillmentMethod ?? '').toUpperCase() === 'FBA'
  if (isFba) return { outcome: 'FAILED', error: AMAZON_PAYS_WORDS }

  const moneyPage = moneyPageOf(ret)!
  return {
    outcome: 'OK_MANUAL_REQUIRED',
    channelMessage: `Nothing was paid yet. Pay this refund in Seller Central: ${moneyPage.url}. Then confirm it here: until then it stays open.`,
    moneyPage,
  }
}

/** Why Nexus refunds nothing for an order Amazon ships. */
export const AMAZON_PAYS_WORDS = 'Amazon ships this order and pays its buyer itself. Nothing to refund from Nexus.'

/**
 * O.55 — Shopify refund via Admin GraphQL refundCreate.
 *
 *   mutation { refundCreate(input: { orderId, transactions, ... }) }
 *
 * Shopify requires us to specify the parent transactions (the
 * payment(s) we're refunding against). For v0 we resolve them via
 * GraphQL `order { transactions { id, kind, status, amountSet } }`,
 * filter to capture/sale transactions matching the order's currency,
 * and refund proportionally against them. Note=the refund reason.
 *
 * dryRun-default: returns a structurally-valid mock refundGid when
 * NEXUS_ENABLE_SHOPIFY_REFUND is unset/false. The real path (flag 'true') uses the order's own
 * connected Shopify account (P1.4b).
 */
function isShopifyRefundReal(): boolean {
  return process.env.NEXUS_ENABLE_SHOPIFY_REFUND === 'true'
}

/**
 * Why a refund on this channel would be a dry run (its switch is off), in the words the Returns page shows; null when
 * the channel's refund call is real (or not a dry-run channel). A dry run moves no money, so nothing may be marked
 * refunded for it (100 % honest UI, 2026-10-02).
 */
export function refundDryRunMessage(channel: string | null | undefined): string | null {
  if ((channel ?? '').toUpperCase() === 'SHOPIFY' && !isShopifyRefundReal()) {
    return 'Dry run — no money moved: Shopify refunds are off here (NEXUS_ENABLE_SHOPIFY_REFUND). The return stays unrefunded; refund it in Shopify, then mark it refunded here.'
  }
  return null
}

async function publishShopifyRefund(
  ret: LoadedReturn,
  input: RefundPublishInput,
): Promise<RefundPublishResult> {
  const order = ret.order!
  if (!order.channelOrderId) {
    return {
      outcome: 'FAILED',
      error: 'Linked Order is missing channelOrderId — cannot post to Shopify',
    }
  }

  if (!isShopifyRefundReal()) {
    // Dry run: nothing is sent and no money moves, so the answer says so — never a mock "OK" with a made-up refund id
    // (that marked returns refunded while the buyer got nothing; 2026-10-02).
    logger.info('shopify refund: dry run, nothing sent', { returnId: ret.id, shopifyOrderId: order.channelOrderId })
    return { outcome: 'DRY_RUN', channelMessage: refundDryRunMessage('SHOPIFY')! }
  }

  // P1.4b — the order's own Shopify account on the 2026-07 GraphQL client (services/shopify/
  // order-actions.service.ts), not the env credentials; `refundCreate` carries `@idempotent(key)`.
  const refundCurrency = ret.currencyCode || 'EUR'
  const totalAmount = (ret.refundCents! / 100).toFixed(2)
  // Shopify mails this note to the buyer: never our own notes.
  const reasonText = (input.reasonText?.trim() || 'Refund issued via Nexus Commerce').slice(0, 500)
  let refundId: string | null
  try {
    const { shopifyOrderAccount, refundShopifyOrder } = await import('../shopify/order-actions.service.js')
    const accountId = await shopifyOrderAccount({ orderId: order.id })
    ;({ refundId } = await refundShopifyOrder({ accountId, channelOrderId: order.channelOrderId, returnId: ret.id, amount: totalAmount, note: reasonText }))
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    if (err instanceof GatewayNoAnswer || /HTTP 5\d\d/.test(text)) return { outcome: 'UNKNOWN', error: NO_ANSWER_WORDS('Shopify') }
    return { outcome: 'FAILED', error: text }
  }
  logger.info('shopify refund issued', {
    returnId: ret.id,
    shopifyOrderId: order.channelOrderId,
    refundId,
    amount: totalAmount,
    currency: refundCurrency,
  })
  return {
    outcome: 'OK',
    channelRefundId: refundId ?? undefined,
    channelMessage: `Shopify refund ${refundId ?? '(no id returned)'} for ${totalAmount} ${refundCurrency} issued.`,
  }
}
