import { recordManagedContentChange } from '../services/shopify/content-webhook.service.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import { registerShopifySchemaWebhook } from '../services/shopify/schema-sync.service.js'
/**
 * Shopify Webhook Routes
 * Handles incoming webhooks from Shopify for products, inventory, and orders.
 *
 * S.2.5 — order create/update handlers rewritten to use the canonical
 * Order schema columns (channel/channelOrderId/totalPrice/customerName/
 * customerEmail). Pre-S.2.5 they referenced non-existent columns
 * (amazonOrderId/totalAmount/buyerName/channelId) and would throw a
 * Prisma error if invoked. Stock now flows through the reserve-then-
 * consume lifecycle (reserve at order create, consume on fulfillment).
 */

import type { FastifyInstance } from "fastify";
import prisma from "../db.js";
import { WebhookValidator, registerRawJsonParser } from "../utils/webhook.js";
import { digestOf, InboundDeferred, inboundNotRecorded, recordInbound } from "../services/cx/ingress/ledger.js";
import { claimInbound, runWithInboundClaim } from '../services/cx/ingress/claims.js';
import { legacyIngress, withIngressWorkspace } from "../lib/workspace-ingress.js";
import { businessThatHadShop, shopNamesOfConnection, shopOfMessage, type ShopRoute } from "../services/shopify/shop-of-message.js";
import { noteOtherShop } from "../services/shopify/other-shop-note.js";
import { shopifyShopDomain } from "../services/cx/connectors/shopify/auth.js";
import { inboundHandlerFor } from "../services/cx/ingress/handlers.js";
import type { RawBodyRequest } from "../utils/webhook.js";
import { shouldPreserveShippedStatus, shouldPreserveTerminalStatus } from "../services/order-status-guards.js";
import { publishListingEvent } from "../services/listing-events.service.js";
import { productEventService } from "../services/product-event.service.js";
import {
  reserveOpenOrder,
  consumeOpenOrder,
  resolveLocationByCode,
  unitsPerProduct,
} from "../services/stock-level.service.js";
import { applyShopifyFulfilments, withRecordedFulfilments } from "../services/shopify/order-fulfilments.js";
import { resolveByShopifyId } from "../services/shopify-locations.service.js";
// applyStockMovement now lives behind the ChannelStockEvent service
// (CS.2 — drift threshold + auto-apply / review-needed gating).
import { logger } from "../utils/logger.js";
import { mergeShipBy, shopifyShipBy } from "../services/fulfillment/ship-by.js";
import { tellUnknownWord } from "../services/channel-word.js";
import { matchInboundSku, shopifyVariantListingStore } from "../services/listings/channel-sku-inbound.js";
import { shopifyOrderIngressGate, type ShopifyOrderEventType, type ShopifyOrderGate } from "../services/shopify/order-ingest-switch.js";
import { addressMoved, noteAddressMoved } from "../services/orders/address-moved.js";
import { lineBySku, linesNow, shopLineChanges, swappedLines, writeReadLine } from "../services/orders/change-size/changes.js";
import { ownShopifyRefund, refundedInAll } from "../services/refunds/own-shopify-refund.js";
import { tellOrdersNotRead } from "../services/shopify/order-reading.js";
import { noteNotTaken, reasonOf, settleShopifyMessage, type Reason } from "../services/orders/not-taken/store.js";
import { noteWrongSignature, signedByShopItself } from "../services/shopify/message-secret.js";
import { captureBuyerConsentQuietly, handleEmailConsentWebhook, purgeShopifyMarketingConsent, redactShopifyMarketingConsent } from "../services/shopify/marketing-consent.service.js";

interface ShopifyWebhookPayload {
  id: string;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

/**
 * RT.3 — parse the X-Shopify-Triggered-At header that Shopify
 * stamps on every webhook (RFC3339 UTC). Used as the provider-side
 * timestamp on the WebhookEvent row so /api/admin/push-latency can
 * chart Shopify push latency. Returns null if the header is missing
 * or malformed — push-latency drops nulls from the percentile calc.
 */
function parseShopifyTriggeredAt(request: { headers: Record<string, unknown> }): Date | null {
  const raw = request.headers["x-shopify-triggered-at"];
  if (typeof raw !== "string") return null;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t);
}

/**
 * Process product update webhook.
 *
 * 2026-10-15 — Shopify follows Nexus: a Shopify product edit NEVER renames a Nexus product. The legacy path here copied
 * the Shopify title into `Product.name` for a product whose old `shopifyProductId` column matched, which would overwrite
 * the Nexus names (Italian) with the store's English titles. Order import registers no product topic, so this receives
 * nothing; a stray delivery (a subscription left on the shop) changes no Nexus product: it only marks a content-managed
 * Shopify listing for review, and is otherwise acknowledged with one log line.
 */
export async function handleProductUpdate(payload: ShopifyWebhookPayload): Promise<void> {
  try {
    const product = payload as any;
    const shopifyProductId = String(product.id);

    if (await recordManagedContentChange(shopifyProductId, product.updated_at)) return;

    logger.info('[ShopifyWebhooks] products/update acknowledged, nothing written: a Shopify title never renames a Nexus product', { shopifyProductId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[ShopifyWebhooks] Failed to process product update:", message);
    throw error;
  }
}

/**
 * Process product delete webhook.
 *
 * 2026-10-15 — Shopify follows Nexus: a Shopify product deleted in Shopify NEVER changes a Nexus product. The legacy
 * path here set `Product.status` to INACTIVE for a product whose old `shopifyProductId` column matched, which would take
 * a product that also sells on Amazon and eBay out of the active catalogue. Order import registers no product topic, so
 * this receives nothing; a stray delivery is recorded in the inbound ledger by the receiver and logged, nothing more.
 */
export async function handleProductDelete(payload: ShopifyWebhookPayload): Promise<void> {
  const shopifyProductId = String((payload as any)?.id ?? '');
  logger.warn('[ShopifyWebhooks] products/delete acknowledged, nothing written: a product deleted in Shopify never changes a Nexus product', { shopifyProductId });
}

/**
 * Process inventory_levels/update webhook.
 *
 * S.23 + CS.2 — Shopify pushes inventory deltas back; we route them
 * through ChannelStockEvent so the operator gets visibility into
 * drift even when auto-applied. Large drifts (> threshold) sit in
 * REVIEW_NEEDED status until operator confirms — closes the
 * silent-overwrite risk where a Shopify admin typo would have
 * blown away local stock without trace.
 *
 * Webhook payload:
 *   { inventory_item_id, location_id, available, updated_at }
 *
 * Flow:
 *   1. Resolve location_id → Nexus SHOPIFY_LOCATION StockLocation
 *      via resolveByShopifyId (S.22). Skip if unmapped.
 *   2. Resolve inventory_item_id → ChannelListing → Product.
 *   3. recordChannelStockEvent({ channel: 'SHOPIFY', productId,
 *      channelReportedQty: available, locationId, channelEventId:
 *      `${inventory_item_id}:${updated_at}` }). The service handles
 *      the threshold logic (auto-apply small drifts, queue large
 *      drifts for REVIEW_NEEDED).
 */
export async function handleInventoryUpdate(payload: ShopifyWebhookPayload): Promise<void> {
  const inventory = payload as any;
  const inventoryItemId = String(inventory.inventory_item_id ?? '');
  const shopifyLocationId = inventory.location_id != null ? String(inventory.location_id) : null;
  const available = inventory.available;
  const updatedAt = inventory.updated_at != null ? String(inventory.updated_at) : new Date().toISOString();

  logger.info('[ShopifyWebhooks] inventory_levels/update received', {
    inventoryItemId, shopifyLocationId, available,
  });

  if (!inventoryItemId || !Number.isSafeInteger(available)) {
    logger.warn('[ShopifyWebhooks] inventory webhook missing inventory_item_id; skipping');
    return;
  }
  if (!shopifyLocationId) {
    logger.warn('[ShopifyWebhooks] inventory webhook missing location_id; skipping (pre-S.22 payload?)');
    return;
  }

  try {
    // Resolve Shopify location → Nexus StockLocation. If the location
    // hasn't been discovered/mapped yet, drop the update — better to
    // miss one tick than to write to the wrong StockLevel row. The
    // operator can run /shopify-locations/discover and the next tick
    // catches up.
    const nexusLocation = await resolveByShopifyId(shopifyLocationId);
    if (!nexusLocation) {
      logger.warn('[ShopifyWebhooks] unmapped Shopify location — run discover', {
        shopifyLocationId,
      });
      return;
    }

    // Canonical native variant mappings use exact inventory IDs; a substring of
    // a product ID can match an unrelated SKU (and ProductVariation is retired).
    const matches = await prisma.channelListing.findMany({
      where: { channel: 'SHOPIFY', OR: [
        { platformAttributes: { path: ['inventoryItemId'], equals: inventoryItemId } },
        { platformAttributes: { path: ['inventoryItemId'], equals: `gid://shopify/InventoryItem/${inventoryItemId}` } },
      ] }, select: { productId: true }, take: 2,
    });
    let productId: string | null = matches.length === 1 ? matches[0].productId : null;
    if (!productId) {
      logger.warn('[ShopifyWebhooks] inventory webhook for unknown product', {
        inventoryItemId, shopifyLocationId,
      });
      // Still record the event with no productId so the operator
      // surface can show "unmapped SKU" entries — easier to debug
      // mapping holes from one place than via log archaeology.
      const { recordChannelStockEvent } = await import(
        '../services/channel-stock-event.service.js'
      );
      try {
        await recordChannelStockEvent({
          channel: 'SHOPIFY',
          channelEventId: `${inventoryItemId}:${shopifyLocationId}:${updatedAt}`,
          sku: inventoryItemId, // best-effort placeholder
          channelReportedQty: available,
          locationId: nexusLocation.id,
          rawPayload: payload as any,
        });
      } catch (e) {
        logger.warn('[ShopifyWebhooks] could not record unmapped event', {
          err: e instanceof Error ? e.message : String(e),
        });
      }
      return;
    }

    // CS.2 — route through ChannelStockEvent. The service computes
    // drift, classifies (AUTO_APPLIED if within threshold, else
    // REVIEW_NEEDED), and either fires applyStockMovement inline
    // or leaves the row queued for operator action.
    const { recordChannelStockEvent } = await import(
      '../services/channel-stock-event.service.js'
    );
    const result = await recordChannelStockEvent({
      channel: 'SHOPIFY',
      channelEventId: `${inventoryItemId}:${shopifyLocationId}:${updatedAt}`,
      productId,
      channelReportedQty: available,
      locationId: nexusLocation.id,
      rawPayload: payload as any,
    });

    logger.info('[ShopifyWebhooks] inventory_levels/update routed via CS.1', {
      productId,
      shopifyLocationId,
      drift: result.drift,
      status: result.status,
      newlyRecorded: result.newlyRecorded,
    });

    // P-RT.2 — emit a STOCK_ADJUSTED ProductEvent when the change
    // was auto-applied (drift within threshold) so /products + the
    // stock workspace refresh sub-200ms via the listing-events SSE
    // bus. REVIEW_NEEDED rows are operator-gated by design — those
    // already surface in the drift triage UI; firing SSE for them
    // would imply the change landed locally when it didn't. APPLIED
    // (drift === 0) is a no-op observation, no UI refresh needed.
    if (
      result.newlyRecorded &&
      (result.status === 'AUTO_APPLIED') &&
      productId
    ) {
      void productEventService.emit({
        aggregateId: productId,
        aggregateType: 'Product',
        eventType: 'STOCK_ADJUSTED',
        data: {
          shopifyInventoryItemId: inventoryItemId,
          locationId: nexusLocation.id,
          channelReportedQty: available,
          drift: result.drift,
        },
        metadata: { source: 'WEBHOOK', channel: 'SHOPIFY' },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[ShopifyWebhooks] Failed to process inventory update:", message);
    throw error;
  }
}

/**
 * Process order create webhook
 */
// S.2.5 — map Shopify financial/fulfillment state to our OrderStatus enum.
// Re-review (2026-09-26): a partly fulfilled order is PARTIALLY_SHIPPED (was PROCESSING), as the
// fulfilment webhook sets it: its fulfilled units are taken, the rest stays held.
// 2026-12-25: money given back for a part (`partially_refunded`) is a paid order that still has to go; it was PENDING, "not paid".
// null = a word that Nexus does not know: an order that is here keeps its state (services/channel-word.ts).
type ShopifyOrderState = 'PENDING' | 'PROCESSING' | 'PARTIALLY_SHIPPED' | 'SHIPPED' | 'CANCELLED' | 'DELIVERED';
function mapShopifyOrderStatus(financial?: string | null, fulfillment?: string | null): ShopifyOrderState | null {
  if (financial === 'voided' || financial === 'refunded') return 'CANCELLED';
  if (fulfillment === 'fulfilled') return 'SHIPPED';
  if (fulfillment === 'partial') return 'PARTIALLY_SHIPPED';
  if (fulfillment && !['unfulfilled', 'restocked'].includes(fulfillment)) return null;
  if (financial === 'paid' || financial === 'authorized' || financial === 'partially_refunded') return 'PROCESSING';
  return !financial || ['pending', 'partially_paid', 'expired'].includes(financial) ? 'PENDING' : null;
}
async function shopifyOrderState(order: { id: unknown; name?: unknown; financial_status?: string | null; fulfillment_status?: string | null }): Promise<ShopifyOrderState | null> {
  const state = mapShopifyOrderStatus(order.financial_status, order.fulfillment_status);
  if (!state) await tellUnknownWord({ channel: 'Shopify', about: 'the state of an order', word: [order.financial_status, order.fulfillment_status].filter(Boolean).join(' / '), example: String(order.name ?? order.id) });
  return state;
}

/** Shopify's own time of the last change of an order; NaN when it is not known, and NaN is never older or newer. */
const changedAt = (order: unknown): number => Date.parse(String((order as { updated_at?: unknown } | null)?.updated_at));
/**
 * A cancelled order never goes back to "to ship" by a read, and one that left us not to "not shipped": Shopify learns of our parcel
 * later than we do. Only a parcel that was taken back at Shopify (a cancelled fulfilment) opens a shipped order again.
 */
function keepsItsStatus(here: string | null | undefined, read: string, message: { fulfillments?: unknown }): boolean {
  const takenBack = Array.isArray(message.fulfillments) && message.fulfillments.some((f) => (f as { status?: unknown } | null)?.status === 'cancelled');
  return shouldPreserveTerminalStatus(here, read) || (!takenBack && shouldPreserveShippedStatus(here, read));
}

export async function handleOrderCreate(payload: ShopifyWebhookPayload, context?: { connectionId?: string | null }): Promise<void> {
  const order = payload as any;
  const shopifyOrderId = String(order.id);

  logger.info('[ShopifyWebhooks] Processing order create', { shopifyOrderId });

  try {
    const known = await shopifyOrderState(order);
    const status = known ?? 'PENDING'; // for an order that is new here
    const purchaseDate = order.created_at ? new Date(order.created_at) : new Date();
    // T13 (decision D5) — our own shop sends no ship-by: purchase + 1 business day, Europe/Rome.
    const shipBy = shopifyShipBy(purchaseDate);

    // Shopify sends this message again when nobody answered it, and the ledger tries a failed one again: the buyer may have cancelled
    // or moved in between. What stands here with the same time or a newer one stays (2026-12-27: a cancelled order was "to ship" again,
    // with a piece held for it). Only its lines still come in: the first try may have stopped before them.
    const where = { channel_channelOrderId: workspaceKey({ channel: 'SHOPIFY' as const, channelOrderId: shopifyOrderId }) };
    const here = await prisma.order.findUnique({ where, select: { status: true, shopifyMetadata: true, _count: { select: { items: true } } } });
    const nothingNew = !!here && changedAt(order) <= changedAt(here.shopifyMetadata);
    const firstTry = !here || here._count.items === 0;

    // Idempotent upsert on (channel, channelOrderId).
    const dbOrder = await prisma.order.upsert({
      where,
      update: nothingNew ? {} : {
        ...(known && !keepsItsStatus(here?.status, known, order) ? { status: known } : {}),
        totalPrice: parseFloat(order.total_price) || 0,
        currencyCode: order.currency ?? 'EUR',
        customerName: order.customer
          ? `${order.customer.first_name ?? ''} ${order.customer.last_name ?? ''}`.trim() || (order.email ?? 'Shopify customer')
          : (order.email ?? 'Shopify customer'),
        customerEmail: order.email ?? '',
        shippingAddress: order.shipping_address ?? {},
        shopifyMetadata: order as object,
      },
      create: {
        channel: 'SHOPIFY',
        channelOrderId: shopifyOrderId,
        status,
        totalPrice: parseFloat(order.total_price) || 0,
        currencyCode: order.currency ?? 'EUR',
        customerName: order.customer
          ? `${order.customer.first_name ?? ''} ${order.customer.last_name ?? ''}`.trim() || (order.email ?? 'Shopify customer')
          : (order.email ?? 'Shopify customer'),
        customerEmail: order.email ?? '',
        shippingAddress: order.shipping_address ?? {},
        purchaseDate,
        shipByDate: shipBy.shipByDate,
        shipBySource: shipBy.shipBySource,
        // R4 — an order created already fulfilled shipped: record when, so a later cancellation or
        // refund gives nothing back (review B4: this path set SHIPPED without a shipped time).
        ...(status === 'SHIPPED' || status === 'DELIVERED' || status === 'PARTIALLY_SHIPPED' ? { shippedAt: order.updated_at ? new Date(order.updated_at) : new Date() } : {}),
        shopifyMetadata: order as object,
      },
    });

    // O.5: upsert per line by (orderId, externalLineItemId=Shopify
    // line_items[].id). Replaces the earlier delete-then-create
    // pattern so OrderItem.id stays stable across the orders/create →
    // orders/updated → refunds/create webhook sequence (Shopify
    // retries on 5xx and the same line keeps its id, so any
    // ReturnItem.orderItemId reference survives). Same SKU on
    // multiple lines stays valid because the unique key is the line
    // id, not the SKU.
    let createdItems: Array<{ productId: string | null; quantity: number; sku: string }> = [];
    // Another size (orders/change-size/): a line that another one took the place of never comes back from an old read, and while
    // Shopify is being asked nobody knows which lines are true: they are left alone.
    const changed = await shopLineChanges(dbOrder.id);
    if (order.line_items && Array.isArray(order.line_items) && !changed.open) {
      for (const item of order.line_items) {
        const sku = item.sku || item.title || `shopify-line-${item.id}`;
        const externalLineItemId = String(item.id);
        if (changed.gone.has(externalLineItemId)) continue;
        // S6 — the one inbound match: this store's listings (own SKU, also one renamed in Nexus that Shopify
        // still holds), the master SKU, then the line's variant id against the variant a listing records.
        const match = await matchInboundSku(prisma, {
          channel: 'SHOPIFY', channelConnectionId: context?.connectionId, sku,
          fallbacks: [shopifyVariantListingStore(prisma, context?.connectionId, item.variant_id)],
        });
        const product = match.productId ? { id: match.productId } : null;
        if (match.problem) logger.warn('[ShopifyWebhooks] order line not linked to a product', { shopifyOrderId, externalLineItemId, sku, reason: match.problem.sentence });
        await prisma.orderItem.upsert({
          where: {
            orderId_externalLineItemId: workspaceKey({
              orderId: dbOrder.id,
              externalLineItemId,
            }),
          },
          create: {
            orderId: dbOrder.id,
            externalLineItemId,
            sku,
            quantity: item.quantity,
            price: parseFloat(item.price) || 0,
            ...(product?.id ? { productId: product.id } : {}),
          },
          update: {
            quantity: item.quantity,
            price: parseFloat(item.price) || 0,
          },
        });
        // What is SENT stays when a person sends another size.
        await writeReadLine(dbOrder.id, externalLineItemId, { sku, ...(product?.id ? { productId: product.id } : {}) });
      }
    }
    // What is held is what the lines say now, not what this read says.
    createdItems = await linesNow(dbOrder.id);
    // What the order is now, not what this message says. Nothing is held for one that is cancelled, or that left before.
    const present: string = here ? dbOrder.status : status;
    const waits = !['CANCELLED', 'REFUNDED', 'RETURNED'].includes(present) && (firstTry || !['SHIPPED', 'DELIVERED'].includes(present));

    // S.2.5 — reserve at IT-MAIN. Idempotent: re-runs of the same
    // webhook (Shopify retries on 5xx) skip already-reserved lines.
    // Step 2 — "Sells from": a new hold goes to the first location of this store's list with enough stock
    // (picked inside the hold's transaction); IT-MAIN stays the fallback (pooled, nothing routed).
    const itMainId = await resolveLocationByCode('IT-MAIN');
    if (!itMainId) {
      logger.error('[ShopifyWebhooks] IT-MAIN missing — cannot reserve Shopify stock', { shopifyOrderId });
    } else if (waits) {
      // R10 — one hold per product, for the units of all its lines.
      for (const { lines, ...it } of unitsPerProduct(createdItems)) {
        try {
          await reserveOpenOrder({
            orderId: dbOrder.id,
            productId: it.productId,
            locationId: itMainId,
            quantity: it.quantity,
            actor: 'shopify-webhooks:order-create',
            sale: { channel: 'SHOPIFY', channelConnectionId: context?.connectionId ?? null },
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.warn('[ShopifyWebhooks] reserve failed', {
            shopifyOrderId, productId: it.productId, sku: lines.map((line) => line.sku).join(','), error: msg,
          });
        }
      }
    }

    // K3 (G6) — a new hold re-pushes its product's listing quantities itself, after its commit
    // (stock-level.service `recascadeHeldProducts`).

    // Created partly fulfilled: its fulfilled units are taken, the rest stays held.
    if (waits && present === 'PARTIALLY_SHIPPED') {
      try {
        await applyShopifyFulfilments(dbOrder.id, { actor: 'shopify-webhooks:order-create' });
      } catch (err) {
        logger.warn('[ShopifyWebhooks] partial fulfilment at create failed', { shopifyOrderId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    // If Shopify already says fulfilled at create time (unusual but
    // possible on bulk imports), consume immediately.
    if (waits && present === 'SHIPPED') {
      try {
        const consumed = await consumeOpenOrder({
          orderId: dbOrder.id,
          actor: 'shopify-webhooks:order-create',
        });
        if (consumed > 0) {
          logger.info('[ShopifyWebhooks] order-create arrived already-fulfilled, consumed', {
            shopifyOrderId, consumed,
          });
        }
      } catch (err) {
        logger.warn('[ShopifyWebhooks] consume on order-create-already-fulfilled failed', {
          shopifyOrderId, error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // O.6: lifecycle event for /orders SSE subscribers. orders/create
    // is Shopify's own create webhook, so we always emit order.created
    // (idempotent at the bus level — multiple subscribers re-fetch).
    void (async () => {
      try {
        const { publishOrderEvent } = await import('../services/order-events.service.js');
        publishOrderEvent({
          type: 'order.created',
          orderId: dbOrder.id,
          channel: 'SHOPIFY',
          channelOrderId: shopifyOrderId,
          ts: Date.now(),
        });
      } catch {
        // bus failure must not break webhook ack
      }
    })();

    // O.21a: customer FK + cache refresh. Fire-and-forget per the
    // amazon-orders / ebay-orders pattern.
    void (async () => {
      try {
        const { linkAndRefreshCustomerForOrder } = await import(
          '../services/customer-cache.service.js'
        );
        await linkAndRefreshCustomerForOrder(dbOrder.id);
      } catch (err) {
        logger.warn('[ShopifyWebhooks] customer cache refresh failed', {
          shopifyOrderId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    // Shopify marketing consent (2026-10-26) — a buyer Nexus has no consent row for yet gets one, read from Shopify for
    // that one customer (services/shopify/marketing-consent.service.ts). After the order work and never in its way: a
    // failure is logged, and a later order or a run of the consent backfill fills the row.
    void captureBuyerConsentQuietly(context?.connectionId, order);

    logger.info('[ShopifyWebhooks] order-create processed', { shopifyOrderId, orderId: dbOrder.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[ShopifyWebhooks] order-create failed', { shopifyOrderId, error: message });
    throw error;
  }
}

/**
 * Process order update webhook
 */
export async function handleOrderUpdate(payload: ShopifyWebhookPayload, context?: { connectionId?: string | null }): Promise<void> {
  const order = payload as any;
  const shopifyOrderId = String(order.id);

  logger.info('[ShopifyWebhooks] Processing order update', { shopifyOrderId });

  try {
    const dbOrder = await prisma.order.findUnique({
      where: {
        channel_channelOrderId: workspaceKey({
          channel: 'SHOPIFY',
          channelOrderId: shopifyOrderId,
        }),
      },
      select: { id: true, status: true, shopifyMetadata: true, purchaseDate: true, shipByDate: true, shipBySource: true, shippingAddress: true },
    });
    if (!dbOrder) {
      // Webhook arrived before order/create finished or was missed.
      // Defer to the create handler shape so we do reservation work too.
      logger.info('[ShopifyWebhooks] update arrived for unknown order — falling through to create flow', { shopifyOrderId });
      await handleOrderCreate(payload, context);
      return;
    }
    // One that comes late, or again: what stands here is newer. (An address of 09:30 went over the one of 10:00.)
    if (changedAt(order) < changedAt(dbOrder.shopifyMetadata)) {
      logger.info('[ShopifyWebhooks] an older message of this order: nothing changes', { shopifyOrderId });
      return;
    }

    const channelStatus = (await shopifyOrderState(order)) ?? dbOrder.status;

    // O.7: terminal-status downgrade guard. Shopify webhook delivery
    // isn't ordered with respect to the orderCancel mutation we send
    // on local cancel — orders/updated can arrive carrying pre-cancel
    // state moments after we issued the cancel. Preserve the local
    // terminal status when the channel still reports a non-terminal
    // one.
    const preserveStatus = keepsItsStatus(dbOrder.status, channelStatus, order);
    if (preserveStatus) {
      logger.info('[ShopifyWebhooks] keeping the status that stands here (the message reports an earlier one)', {
        shopifyOrderId, localStatus: dbOrder.status, channelStatus,
      });
    }
    const newStatus = preserveStatus ? dbOrder.status : channelStatus;
    const newlyShipped = !preserveStatus && newStatus === 'SHIPPED' && dbOrder.status !== 'SHIPPED';
    const newlyCancelled = !preserveStatus && newStatus === 'CANCELLED' && dbOrder.status !== 'CANCELLED';

    // T13 — the business-day rule, kept fresh on every update; never over a CHANNEL date.
    const shipBy = mergeShipBy(dbOrder, shopifyShipBy(dbOrder.purchaseDate ?? (order.created_at ? new Date(order.created_at) : null)));

    const write = (db: Pick<typeof prisma, 'order'>) => db.order.update({
      where: { id: dbOrder.id },
      data: {
        status: newStatus,
        shipByDate: shipBy.shipByDate,
        shipBySource: shipBy.shipBySource,
        totalPrice: parseFloat(order.total_price) || 0,
        currencyCode: order.currency ?? undefined,
        shippingAddress: order.shipping_address ?? undefined,
        shippedAt: newlyShipped
          ? new Date(order.updated_at ?? order.created_at ?? Date.now())
          : undefined,
        cancelledAt: newlyCancelled
          ? new Date(order.cancelled_at ?? order.updated_at ?? Date.now())
          : undefined,
        shopifyMetadata: withRecordedFulfilments(dbOrder.shopifyMetadata, order) as object,
      },
    });
    // Another address at the shop: written together with the note on a parcel whose label has the old one (address-moved.ts).
    if (order.shipping_address && addressMoved(dbOrder.shippingAddress, order.shipping_address)) {
      await prisma.$transaction(async (tx) => {
        await write(tx as unknown as typeof prisma);
        await noteAddressMoved(tx as never, { id: dbOrder.id, channel: 'SHOPIFY', channelOrderId: order.name ?? shopifyOrderId }, dbOrder.shippingAddress, order.shipping_address);
      });
    } else await write(prisma);

    // Partly fulfilled: the fulfilled units are taken, the rest stays held (idempotent per fulfilment).
    if (newStatus === 'PARTIALLY_SHIPPED') {
      try {
        await applyShopifyFulfilments(dbOrder.id, { actor: 'shopify-webhooks:order-update' });
      } catch (err) {
        logger.warn('[ShopifyWebhooks] partial fulfilment on update failed', { shopifyOrderId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (newlyShipped) {
      try {
        const consumed = await consumeOpenOrder({
          orderId: dbOrder.id,
          actor: 'shopify-webhooks:order-update',
        });
        if (consumed > 0) {
          logger.info('[ShopifyWebhooks] SHIPPED transition consumed reservations', {
            shopifyOrderId, consumed,
          });
        }
      } catch (err) {
        logger.warn('[ShopifyWebhooks] consume on SHIPPED failed', {
          shopifyOrderId, error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (newlyCancelled) {
      void (async () => {
        try {
          const { handleOrderCancelled } = await import('../services/order-cancellation/index.js');
          const cleanup = await handleOrderCancelled(dbOrder.id);
          logger.info('[ShopifyWebhooks] cancellation cascade', { shopifyOrderId, ...cleanup });
        } catch (err) {
          logger.warn('[ShopifyWebhooks] cancellation cascade failed', {
            shopifyOrderId, error: err instanceof Error ? err.message : String(err),
          });
        }
      })();
    }

    // O.6: lifecycle event for /orders SSE subscribers. Cancellation
    // gets its own type so /orders can show the badge transition
    // immediately + invalidate facets (PENDING count drops).
    void (async () => {
      try {
        const { publishOrderEvent } = await import('../services/order-events.service.js');
        publishOrderEvent(
          newlyCancelled
            ? {
                type: 'order.cancelled',
                orderId: dbOrder.id,
                channel: 'SHOPIFY',
                ts: Date.now(),
              }
            : {
                type: 'order.updated',
                orderId: dbOrder.id,
                channel: 'SHOPIFY',
                status: newStatus,
                ts: Date.now(),
              },
        );
      } catch {
        // bus failure must not break webhook ack
      }
    })();

    // O.21a: customer cache refresh on every order update — covers
    // status transitions that affect LTV (cancelled / refunded
    // orders are excluded from totalSpentCents). FK is already set
    // from order-create; just need the recompute.
    void (async () => {
      try {
        const { linkAndRefreshCustomerForOrder } = await import(
          '../services/customer-cache.service.js'
        );
        await linkAndRefreshCustomerForOrder(dbOrder.id);
      } catch (err) {
        logger.warn('[ShopifyWebhooks] customer cache refresh failed', {
          shopifyOrderId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    logger.info('[ShopifyWebhooks] order-update processed', { shopifyOrderId, newStatus });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[ShopifyWebhooks] order-update failed', { shopifyOrderId, error: message });
    throw error;
  }
}

/**
 * R4.1 — Process refund/create webhook → Nexus Return.
 *
 * Shopify fires `refunds/create` whenever a merchant (or admin via
 * Shopify Flow) issues a refund against an order. Pre-R4.1 this
 * event was black-boxed: the operator only saw the refund land in
 * Stripe/PayPal a day later, with no record on the Nexus side. R4.1
 * mirrors the refund into a Return row so:
 *   1. The /fulfillment/returns workspace surfaces channel-issued
 *      refunds alongside operator-created RMAs.
 *   2. Returns analytics counts them in rates / reasons / value.
 *   3. The audit trail attributes the refund to Shopify (not
 *      a phantom local action).
 *
 * Mapping:
 *   payload.id                       → Return.channelReturnId, channelRefundId
 *   payload.order_id                 → Return.orderId (resolved via Order.shopifyProductId? no — by channelOrderId)
 *   payload.note                     → Return.reason (free text from merchant)
 *   payload.refund_line_items[]      → ReturnItem rows (one per line)
 *   sum(subtotal_set.shop_money)     → Return.refundCents
 *   first line currency              → Return.currencyCode (defaults EUR)
 *   payload.created_at               → Return.refundedAt, channelRefundedAt
 *   status                           → REFUNDED (channel already issued; we mirror)
 *
 * Idempotency: pre-check Return where (channel='SHOPIFY', channel-
 * ReturnId=payload.id). If found, ignore — Shopify retries on 5xx
 * and we don't want duplicate RMAs.
 */
export async function handleRefundCreate(payload: ShopifyWebhookPayload): Promise<{ kind: 'created' | 'duplicate' | 'rest' | 'no_order' | 'no_lines'; returnId?: string }> {
  const refund = payload as any;
  const refundId = String(refund.id);
  const channelOrderId = refund.order_id != null ? String(refund.order_id) : null;

  console.log(`[ShopifyWebhooks] Processing refund: ${refundId} (order=${channelOrderId})`);

  // 1) Idempotency: dedupe on (channel, channelReturnId).
  const existing = await (prisma as any).return.findFirst({
    where: { channel: 'SHOPIFY', channelReturnId: refundId },
    select: { id: true },
  });
  if (existing) {
    console.log(`[ShopifyWebhooks] Refund ${refundId} already mirrored as Return ${existing.id}`);
    return { kind: 'duplicate', returnId: existing.id };
  }

  // 1b) A refund Nexus sent itself comes back here as a message: it is that refund, not a second one. A send whose
  //     answer is still open (or never came) is recognised by its order and amount, and confirmed by this message.
  const ownRefund = await ownShopifyRefund(refundId, channelOrderId, refund);
  if (ownRefund) return { kind: 'duplicate', returnId: ownRefund };

  // 2) Resolve the originating Order. Shopify's order_id is the
  //    numeric channel id; we stored it as Order.channelOrderId
  //    when we ingested the order. If the order isn't in our DB
  //    yet (e.g. webhooks raced ahead of the order sync) we still
  //    create the Return with orderId=null so nothing is lost — a
  //    re-sync can attach it later via the channelReturnId pointer.
  let orderId: string | null = null;
  let orderCurrency: string | null = null;
  if (channelOrderId) {
    const order = await (prisma as any).order.findFirst({
      where: { channel: 'SHOPIFY', channelOrderId },
      select: { id: true, currencyCode: true },
    });
    if (order) { orderId = order.id; orderCurrency = order.currencyCode ?? null; }
    else console.warn(`[ShopifyWebhooks] Refund ${refundId}: Shopify order ${channelOrderId} not found locally`);
  }

  // 3) Map refund_line_items → ReturnItem creates. Skip lines with
  //    no line_item.sku (custom adjustments, shipping refunds, gift
  //    cards) — those don't map to a SKU we restock.
  const refundLines: any[] = Array.isArray(refund.refund_line_items) ? refund.refund_line_items : [];
  const itemCreates: Array<{ sku: string; quantity: number; productId: string | null; orderItemId: string | null }> = [];
  let refundCents = 0;
  let currencyCode: string | null = null;
  // Another size was sent than Shopify names (orders/change-size/): that one comes back, so its stock goes up.
  const swapped = orderId ? await swappedLines(orderId) : [];
  for (const rli of refundLines) {
    const li = rli.line_item ?? {};
    const sku: string | undefined = li.sku;
    const quantity = Number(rli.quantity ?? 0);
    if (!sku || quantity <= 0) continue;
    // Subtotal is in major units; convert to cents.
    const sub = rli.subtotal_set?.shop_money?.amount ?? rli.subtotal ?? '0';
    refundCents += Math.round(Number(sub) * 100);
    if (!currencyCode) {
      currencyCode = rli.subtotal_set?.shop_money?.currency_code ?? null;
    }
    const sent = swapped.find((l) => li.id != null && l.externalLineItemId === String(li.id)) ?? lineBySku(swapped, sku, 'CHANNEL');
    if (sent?.productId) {
      itemCreates.push({ sku: sent.sku, quantity, productId: sent.productId, orderItemId: sent.id });
      continue;
    }
    // Resolve our productId by SKU (Product.sku is unique).
    const product = await (prisma as any).product.findUnique({
      where: { sku },
      select: { id: true },
    });
    itemCreates.push({
      sku,
      quantity,
      productId: product?.id ?? null,
      orderItemId: null, // OrderItem mapping by line_item_id is a follow-up
    });
  }
  // The rest of the money for a return that was paid in part: its own day and its own credit note, but no second return
  // (services/returns/rest-of-refund.ts). Shopify names no line when a person pays only an amount.
  const restOfReturn = async (): Promise<string | null> => {
    const amountCents = refundedInAll(refund) ?? refundCents;
    if (!orderId || amountCents <= 0) return null;
    const { partlyPaidReturn, writeRestOfRefund } = await import('../services/returns/rest-of-refund.js');
    const first = await partlyPaidReturn(orderId, itemCreates);
    if (!first) return null;
    const paidIn = (Array.isArray(refund.transactions) ? refund.transactions : []).map((t: any) => t?.currency).find((c: unknown) => typeof c === 'string');
    const written = await writeRestOfRefund(first, { orderId, channel: 'SHOPIFY', channelRefundId: refundId, amountCents, currencyCode: currencyCode ?? paidIn ?? orderCurrency ?? 'EUR', at: refund.created_at ? new Date(refund.created_at) : new Date(), how: 'SHOPIFY', note: refund.note?.trim() || null });
    if (written.made) {
      const { afterMoneyMoved } = await import('../services/refunds/settle-refund.service.js');
      await afterMoneyMoved({ warn: () => undefined, error: (...args: unknown[]) => logger.error('[ShopifyWebhooks] after the rest of a refund', { detail: String(args[1] ?? args[0]) }) }, { refundId: written.refundId!, returnId: written.id, orderId, channel: 'SHOPIFY', outcome: 'SKIPPED' }, first.rmaNumber, false);
    }
    return written.id;
  };
  if (itemCreates.length === 0) {
    const rest = await restOfReturn();
    if (rest) return { kind: 'rest', returnId: rest };
    console.warn(`[ShopifyWebhooks] Refund ${refundId} has no mappable line items (shipping-only or gift card refund?) — skipping`);
    return { kind: 'no_lines' };
  }

  // 3b) This order has a return in Nexus already (made by hand, or asked for by the buyer), and its buyer has no money yet: this
  //     is its money. A second return would count the pieces twice, and the first one would still ask somebody to pay.
  const { openReturnOf } = await import('../services/shopify-returns/ingest.service.js');
  const waiting = orderId ? await openReturnOf(orderId, itemCreates.map((i) => i.sku)) : null;
  if (waiting) {
    const { recordChannelRefund } = await import('../services/refunds/settle-refund.service.js');
    await recordChannelRefund(waiting, { how: 'SHOPIFY', at: refund.created_at ? new Date(refund.created_at) : new Date(), amountCents: refundedInAll(refund) ?? refundCents, currencyCode, channelRefundId: `gid://shopify/Refund/${refundId}` });
    return { kind: 'duplicate', returnId: waiting };
  }
  const rest = await restOfReturn();
  if (rest) return { kind: 'rest', returnId: rest };

  // 4) Compose the RMA. We mark it REFUNDED end-to-end because
  //    Shopify already issued the refund; the operator workflow
  //    now is just to physically receive + restock the units when
  //    they arrive. status=REFUNDED, refundStatus=REFUNDED but the
  //    items are still pending restock — receiving still flips to
  //    RECEIVED via the existing /receive route.
  function generateRmaNumber(): string {
    const d = new Date();
    const yymmdd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `RMA-${yymmdd}-${rand}`;
  }

  const refundedAt = refund.created_at ? new Date(refund.created_at) : new Date();
  const ret = await (prisma as any).return.create({
    data: {
      orderId,
      channel: 'SHOPIFY',
      channelReturnId: refundId,
      rmaNumber: generateRmaNumber(),
      status: 'REFUNDED',
      reason: refund.note?.trim() || 'Shopify refund',
      refundStatus: 'REFUNDED',
      refundCents,
      currencyCode: currencyCode ?? 'EUR',
      channelRefundId: refundId,
      channelRefundedAt: refundedAt,
      refundedAt,
      requestedAt: refundedAt,
      // Shopify's word "return" on a line: the goods were delivered and come back to us. Other words announce no goods.
      authorizedAt: refundLines.some((rli) => rli.restock_type === 'return') ? refundedAt : null,
      // The refund itself, so what is still refundable on the order is true (refunds/refundable.ts).
      refunds: {
        create: [{
          amountCents: refundedInAll(refund) ?? refundCents, currencyCode: currencyCode ?? 'EUR', channel: 'SHOPIFY', channelRefundId: refundId,
          channelStatus: 'POSTED', channelPostedAt: refundedAt, confirmedHow: 'SHOPIFY', confirmedAt: new Date(), notes: 'Refunded in Shopify, not from Nexus',
        }],
      },
      items: {
        create: itemCreates.map((it) => ({
          sku: it.sku,
          quantity: it.quantity,
          productId: it.productId,
          orderItemId: it.orderItemId,
        })),
      },
    },
    select: { id: true, rmaNumber: true },
  });

  // O.6: emit return.created so /orders Returns lens auto-refreshes
  // when Shopify mirrors a refund. Fire-and-forget; bus failure must
  // not affect webhook ack.
  void (async () => {
    try {
      const { publishOrderEvent } = await import('../services/order-events.service.js');
      publishOrderEvent({
        type: 'return.created',
        returnId: ret.id,
        orderId: orderId,
        channel: 'SHOPIFY',
        ts: Date.now(),
      });
    } catch {
      // ignore
    }
  })();

  // 5) AuditLog — attribute the create to Shopify, not a phantom
  //    local action. Operators reading the timeline see the real
  //    source.
  try {
    await (prisma as any).auditLog.create({
      data: {
        userId: null,
        ip: null,
        entityType: 'Return',
        entityId: ret.id,
        action: 'create',
        metadata: {
          source: 'shopify-webhook',
          topic: 'refunds/create',
          shopifyRefundId: refundId,
          shopifyOrderId: channelOrderId,
          refundCents,
          currencyCode,
          mirroredOrder: !!orderId,
        },
      },
    });
  } catch (e) {
    console.warn('[ShopifyWebhooks] audit write failed (non-fatal)', e);
  }

  console.log(`[ShopifyWebhooks] Created Return ${ret.id} (${ret.rmaNumber}) for Shopify refund ${refundId}`);
  return { kind: 'created', returnId: ret.id };
}

/**
 * Process fulfillment create webhook
 */
export async function handleFulfillmentCreate(payload: ShopifyWebhookPayload): Promise<void> {
  const fulfillment = payload as any;
  const shopifyOrderId = String(fulfillment.order_id);

  logger.info('[ShopifyWebhooks] Processing fulfillment create', { shopifyOrderId });

  try {
    const dbOrder = await prisma.order.findUnique({
      where: {
        channel_channelOrderId: workspaceKey({
          channel: 'SHOPIFY',
          channelOrderId: shopifyOrderId,
        }),
      },
      select: { id: true, status: true },
    });
    if (!dbOrder) {
      logger.warn('[ShopifyWebhooks] fulfillment for unknown order', { shopifyOrderId });
      return;
    }

    // Re-review (2026-09-26): before, the FIRST fulfilment, even a partial one, set the order SHIPPED and
    // took every hold, so a refund after it had nothing left to give back. Now it takes only its units.
    await applyShopifyFulfilments(dbOrder.id, { fulfilment: fulfillment, actor: 'shopify-webhooks:fulfillment-create' });

    logger.info('[ShopifyWebhooks] fulfillment-create processed', { shopifyOrderId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[ShopifyWebhooks] fulfillment-create failed', { shopifyOrderId, error: message });
    throw error;
  }
}



/**
 * Shopify order import's start date (T0), at the one door every order topic passes: the receiver below and the replay
 * registry (services/cx/ingress/handlers.ts) both take these, never the bare writers above. The gate holds the webhook
 * while the server switch is off, and acknowledges and ignores it (no order, no hold, no stock movement) when the account
 * has no start date or the order was created before it (services/shopify/order-ingest-switch.ts). An order created at or
 * after the start date goes to the writer unchanged.
 */
type ShopifyOrderContext = { connectionId?: string | null; eventId?: string };
type ShopifyOrderWriter = (payload: ShopifyWebhookPayload, context?: ShopifyOrderContext) => Promise<unknown>;

async function noteShopifyOrder(eventType: ShopifyOrderEventType, payload: ShopifyWebhookPayload, context: ShopifyOrderContext | undefined, reason: Reason): Promise<void> {
  const body = payload as { id?: unknown; order_id?: unknown; name?: unknown };
  const ofOrder = eventType === 'order/create' || eventType === 'order/update';
  const number = ofOrder ? body?.id : body?.order_id;
  const name = ofOrder && typeof body?.name === 'string' && /^#?[\w-]{1,20}$/.test(body.name) ? ` In the shop it is order ${body.name}.` : '';
  const about = eventType === 'refunds/create' ? 'Money that went back could not be written. ' : eventType === 'fulfillment/create' ? 'A parcel that left could not be written. ' : '';
  try {
    await noteNotTaken({
      channel: 'SHOPIFY', connectionId: context?.connectionId ?? null, channelOrderId: number == null ? null : String(number), eventId: context?.eventId ?? null,
      reason: { ...reason, code: ofOrder ? reason.code : `${eventType}:${reason.code}`, words: `${about}${reason.words}${name}` },
    });
  } catch (error) {
    // The stored message is still there and is tried again.
    logger.error('[ShopifyWebhooks] an order that could not be written could not be written down either', { eventType, error: error instanceof Error ? error.name : 'unknown' });
  }
}

async function writeOrNote(eventType: ShopifyOrderEventType, payload: ShopifyWebhookPayload, context: ShopifyOrderContext | undefined, write: ShopifyOrderWriter): Promise<unknown> {
  let result: unknown;
  try {
    result = await write(payload, context);
  } catch (error) {
    if (!(error instanceof InboundDeferred)) await noteShopifyOrder(eventType, payload, context, reasonOf(error));
    throw error;
  }
  const body = payload as { id?: unknown; order_id?: unknown };
  const wholeOrder = eventType === 'order/create' || eventType === 'order/update';
  await settleShopifyMessage({ channelOrderId: String((wholeOrder ? body?.id : body?.order_id) ?? ''), eventId: context?.eventId ?? null, wholeOrder })
    .catch((error: unknown) => logger.warn('[ShopifyWebhooks] a row of an order that is in could not be closed yet', { eventType, error: error instanceof Error ? error.name : 'unknown' }));
  return result;
}

function fromStartDate(eventType: ShopifyOrderEventType, write: ShopifyOrderWriter) {
  return async (payload: ShopifyWebhookPayload, context?: ShopifyOrderContext): Promise<unknown> => {
    const verdict = await shopifyOrderIngressGate(eventType, payload, context?.connectionId);
    // Shopify sends an order only once, and no second reader asks for it: what cannot be written is written down with its message
    // (services/orders/not-taken/), beside the few tries of the inbound ledger.
    if (verdict.admit) return writeOrNote(eventType, payload, context, write);
    const gate = verdict as Extract<ShopifyOrderGate, { admit: false }>; // the api tsconfig is not strict: no narrowing
    const body = payload as { id?: unknown; order_id?: unknown };
    if (gate.code === 'no_created_at') await noteShopifyOrder(eventType, payload, context, { code: 'NO_DATE', words: 'Shopify sent it without its day, so Nexus cannot know if it was bought after order import began.' });
    // The shop is connected and nobody said from which day its orders are read: Channels says it, once a day.
    if (gate.code === 'not_started' && context?.connectionId) await tellOrdersNotRead(context.connectionId);
    logger.info(`[ShopifyWebhooks] ${eventType} acknowledged, nothing written: ${gate.sentence}`, {
      eventType, skip: gate.code, shopifyOrderId: String(body?.order_id ?? body?.id ?? ''), connectionId: context?.connectionId ?? null,
    });
    return { ignored: gate.code };
  };
}

export const ingestShopifyOrderCreate = fromStartDate('order/create', handleOrderCreate);
export const ingestShopifyOrderUpdate = fromStartDate('order/update', handleOrderUpdate);
export const ingestShopifyFulfillmentCreate = fromStartDate('fulfillment/create', handleFulfillmentCreate);
export const ingestShopifyRefundCreate = fromStartDate('refunds/create', handleRefundCreate);

/**
 * P2.4 — the app lifecycle and privacy topics.
 *
 * `spec.ts` has declared these five as Shopify's lifecycle topics since the connector
 * was written, and not one of them had a route. Three are the privacy topics every
 * Shopify app is required to answer; `app/uninstalled` is the only signal that a shop
 * has cut us off.
 *
 * They go through the SAME receiver as everything else, so each one is recorded in
 * the inbound ledger with its payload, deduped on its delivery id and retried if its
 * handler fails — which matters most for `app/uninstalled`, the one whose failure
 * leaves Nexus writing to a shop that has removed the app.
 */
export async function handleAppUninstalled(
  payload: ShopifyWebhookPayload,
  context?: { connectionId: string | null },
): Promise<void> {
  const domain = String((payload as any)?.myshopify_domain ?? (payload as any)?.domain ?? "");
  // P2.6 — through the account lifecycle, not a raw column write.
  //
  // P2.4 set `authStatus: "revoked"` here with `updateMany`, which skipped the state
  // machine's compare-and-set, its ConnectionEvent and — the one that matters — its
  // CONNECTION_HEALTH alert. An account that revokes itself in silence is the exact
  // failure this programme exists to end, so introducing one inside it was the wrong
  // shortcut however narrow the write looked.
  //
  // Only the connection that keeps the name of the shop that says it, and that name is in the signed body: never the
  // connection a message merely came to. Until 24 December 2026 a shop that was switched off in Nexus cut the one other
  // connected shop off when its app was removed.
  const connectionId = context?.connectionId ?? null;
  const shop = shopifyShopDomain((payload as any)?.myshopify_domain);
  const names = connectionId ? await shopNamesOfConnection(connectionId) : null;
  if (!connectionId || !shop || !names?.includes(shop)) {
    logger.error("[ShopifyWebhooks] app/uninstalled — nothing was switched off: this connection is not known as that shop", { domain, connectionId, connected: names });
    if (connectionId && names?.length === 0) await askToCheckSignIn(connectionId, shop);
    return;
  }
  const { revokeChannelConnection } = await import("../services/cx/account-lifecycle.service.js");
  const outcome = await revokeChannelConnection(
    connectionId,
    `The app was uninstalled from ${shop}.`,
    "shopify_app_uninstalled",
  );
  // The account's marketing-consent rows go too (the Owner's word, 2026-10-26). After the revoke, so a failed delete
  // never delays it; a retry of this delivery skips the revoke done and deletes again.
  const consentRowsDeleted = await purgeShopifyMarketingConsent(connectionId);
  logger.error("[ShopifyWebhooks] app/uninstalled — the account is revoked and writes are held", {
    domain, connectionId, outcome: outcome.skipped ?? "revoked", consentRowsDeleted,
  });
}

/**
 * An unnamed connection may or may not be the shop that removed the app. Nothing is cut off: Channels says "degraded" with these
 * words, and the next check of the sign-in finds out (a good answer clears it, a refused one asks for a new sign-in).
 */
async function askToCheckSignIn(connectionId: string, shop: string | null): Promise<void> {
  const words = `Shopify says that the app was removed from ${shop ?? "a shop"}. Nexus does not know the name of the shop of this connection, so nothing was switched off. Check the sign-in: connect the shop again.`;
  const row = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: { id: true, channelType: true, authStatus: true, displayName: true } });
  if (!row) return;
  const { transition } = await import("../services/cx/token.service.js");
  if (row.authStatus === "connected") await transition(row, "degraded", words);
  await prisma.channelConnection.updateMany({ where: { id: connectionId }, data: { lastError: words, lastErrorAt: new Date() } });
}

export async function handleScopesUpdate(payload: ShopifyWebhookPayload): Promise<void> {
  const granted = (payload as any)?.current as string[] | undefined;
  // Recorded, not acted on: deciding what a reduced scope set means for each feature
  // is P2.6's job. Logged at warn so a shop quietly dropping a scope is visible now.
  logger.warn("[ShopifyWebhooks] app/scopes_update — the granted scopes changed", {
    granted: Array.isArray(granted) ? granted.join(" ") : null,
  });
  if (Array.isArray(granted)) {
    const domain = String((payload as any)?.myshopify_domain ?? "");
    await (prisma as any).channelConnection.updateMany({
      where: {
        channelType: "SHOPIFY",
        isActive: true,
        ...(domain ? { OR: [{ displayName: domain }, { identity: { path: ["extra", "myshopifyDomain"], equals: domain } }] } : {}),
      },
      data: { grantedScopes: granted },
    });
  }
}

/**
 * The three privacy topics.
 *
 * Acknowledging them is mandatory. CARRYING THEM OUT is not done here: it deletes
 * real customer data, so it is the Owner's decision and its own unit — the same
 * position this repository already takes for eBay's erasure notice. Logged at error
 * level so it cannot pass unseen while that decision is pending, and the payload is
 * in the ledger for whoever acts on it.
 */
export function privacyTopicHandler(topic: string) {
  return async (payload: ShopifyWebhookPayload): Promise<void> => {
    logger.error(`[ShopifyWebhooks] ${topic} received — acknowledged and recorded; erasure is NOT automated`, {
      shopDomain: (payload as any)?.shop_domain ?? null,
      customerId: (payload as any)?.customer?.id ?? null,
    });
  };
}

/**
 * customers/redact — the one erasure that IS automated (the Owner's word, 2026-10-26): the customer's Shopify marketing
 * consent row is deleted (services/shopify/marketing-consent.service.ts), so the customer can never reach a Meta
 * customer list from it. And since Messages keeps what buyers write (2026-12-24): the person goes out of every chat of
 * this e-mail address, and of every buyer a person joined with them (services/messages/thread-store.ts, `eraseBuyer`). Every other erasure stays the Owner's own unit, as
 * above, and is logged as such.
 */
export async function handleCustomersRedact(
  payload: ShopifyWebhookPayload,
  context?: { connectionId: string | null },
): Promise<{ consentRowsDeleted: number; chatsCleaned: number }> {
  const consentRowsDeleted = await redactShopifyMarketingConsent(payload, context);
  const { eraseBuyer } = await import("../services/messages/thread-store.js");
  const { emailsOfPerson } = await import("../services/customers/buyer-decision.js");
  const email = (payload as any)?.customer?.email;
  let chatsCleaned = 0;
  // Also the addresses a person joined with this one: it is one person who asks to be forgotten.
  for (const address of typeof email === "string" && email ? await emailsOfPerson(email) : [email]) chatsCleaned += (await eraseBuyer({ email: address })).purged;
  logger.error(`[ShopifyWebhooks] customers/redact received — acknowledged and recorded; ${consentRowsDeleted} marketing-consent row(s) deleted, ${chatsCleaned} chat(s) cleaned, other erasure is NOT automated`, {
    shopDomain: (payload as any)?.shop_domain ?? null,
    customerId: (payload as any)?.customer?.id ?? null,
    connectionId: context?.connectionId ?? null,
    consentRowsDeleted,
    chatsCleaned,
  });
  return { consentRowsDeleted, chatsCleaned };
}

/**
 * customers_email_marketing_consent/update — a Shopify customer's e-mail marketing consent changed. It updates the row
 * of a buyer Nexus has (or makes one for a buyer Nexus knows); nothing is sent anywhere
 * (services/shopify/marketing-consent.service.ts). Registered with the order topics when order import is started.
 */
export async function handleEmailMarketingConsentUpdate(
  payload: ShopifyWebhookPayload,
  context?: { connectionId: string | null },
): Promise<unknown> {
  return handleEmailConsentWebhook(payload, context);
}

export async function shopifyWebhookRoutes(app: FastifyInstance) {
  // CX.0 (S9): Shopify signs the raw bytes; capture them for this plugin only.
  registerRawJsonParser(app);
  registerShopifySchemaWebhook(app);

  /**
   * The secret Shopify signs webhooks with.
   *
   * Read per request rather than captured at boot: `getChannelApp` caches for its own
   * TTL, and an app credential rotated while the process is alive must take effect
   * without a restart — a receiver rejecting every webhook until someone redeploys is
   * indistinguishable from the channel going quiet.
   */
  async function shopifyWebhookSecret(): Promise<string | null> {
    try {
      const { getChannelApp } = await import("../services/cx/apps.service.js");
      const app = await getChannelApp("SHOPIFY");
      return app?.clientSecret || null;
    } catch (error) {
      logger.error("[ShopifyWebhooks] could not read the Shopify app credential", {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * P2.1 — one receiver for all seven topics.
   *
   * What stood here was the same forty lines copied seven times, and the copies had
   * drifted into two defects that only a rewrite removes:
   *
   * 1. Nothing reached the ledger. The routes ran with NO business profile, so every
   *    `WebhookEvent` query inside them threw `Select a business profile` into a catch
   *    block that logged and carried on. Measured before this change: a receiver's own
   *    write left zero rows behind. Shopify was the only connected channel with no
   *    inbound history at all.
   *
   * 2. Idempotency keyed on the RESOURCE, not the delivery. `externalId` was
   *    `String(payload.id)` — the product's id, the order's id — against a unique
   *    `(channel, externalId)`. Had defect 1 not been masking it, the FIRST update to
   *    a product would have been handled and every later update to that same product
   *    dropped as "Already processed", permanently. Fixing the ledger write without
   *    fixing this would have turned a silent gap into silent data loss, so the two
   *    are one change. The key is now `X-Shopify-Webhook-Id`: Shopify's own id for
   *    this delivery, which is stable across ITS retries and different for every new
   *    change to the same resource.
   *
   * A rejected signature is recorded too. An unsigned body cannot name a workspace,
   * so it is recorded against the platform's own — the same choice the Amazon
   * credential path makes for a message no business owns — and its claimed shop is
   * kept as text in the reason rather than trusted as a routing key.
   */
  type ShopifyTopicHandler = (payload: ShopifyWebhookPayload, context?: { connectionId: string | null; eventId?: string }) => Promise<unknown>;

  function receiveShopify(path: string, eventType: string, handle: ShopifyTopicHandler, options: { lifecycle?: boolean } = {}) {
    app.post(path, async (request, reply) => {
      const body = (request as RawBodyRequest).rawBody;
      const signature = request.headers["x-shopify-hmac-sha256"] as string | undefined;
      const shopDomain = request.headers["x-shopify-shop-domain"] as string | undefined;
      const deliveryId = request.headers["x-shopify-webhook-id"] as string | undefined;
      const payload = request.body as ShopifyWebhookPayload;

      // P2.4 — the signing secret comes from the connected APP, not from an environment
      // variable.
      //
      // This used to read `ConfigManager.getConfig("SHOPIFY").webhookSecret`, which is
      // `process.env.SHOPIFY_WEBHOOK_SECRET`, and the config object only exists when
      // SHOPIFY_SHOP_NAME, SHOPIFY_ACCESS_TOKEN and SHOPIFY_WEBHOOK_SECRET are ALL set.
      // Production has none of them — the variable list contains no SHOPIFY_* entry at
      // all — so every Shopify webhook was answered **400 "Shopify is not configured"**
      // before its signature was even looked at. Fixing the ledger write in P2.1 was
      // necessary and not sufficient; this is the other half.
      //
      // Shopify signs with the app's client secret, which is what
      // `services/shopify/schema-sync.service.ts` has always verified against — that
      // receiver worked while these seven did not. Two secrets for one signature check
      // is the same drift as everything else in this programme; there is now one.
      const appSecret = await shopifyWebhookSecret();
      if (!appSecret) {
        // No credential means no way to tell a genuine webhook from a forged one. A 503
        // keeps it on Shopify's retry schedule; a 200 would ack something unverified.
        logger.error("[ShopifyWebhooks] no Shopify app credential — cannot verify any webhook", { eventType });
        return reply.status(503).send({ success: false, error: "Shopify credentials are unavailable." });
      }

      let validation = WebhookValidator.validateShopifySignature(body, signature, appSecret);
      // Not the app of Nexus: a person can have made this message by hand in the shop, and then the shop signs it with its own
      // secret. A wrong one is noted in the business of the shop it claims, so that Channels can say it there.
      if (!validation.isValid && shopDomain) {
        try {
          const claimed = await shopOfMessage(shopDomain);
          if (!("refused" in claimed) && !claimed.unnamed) {
            if (await signedByShopItself(claimed, body, signature)) validation = { isValid: true };
            else await noteWrongSignature(claimed, eventType, body);
          }
        } catch (error) {
          logger.error("[ShopifyWebhooks] the shop of a message could not be looked up", { eventType, shopDomain, error: error instanceof Error ? error.message : String(error) });
          return reply.status(503).send({ success: false, error: "The shop on this webhook could not be looked up." });
        }
      }
      if (!validation.isValid) {
        // Who sent it is not proven, so not one word of it is kept (until 24 December 2026 the whole body was, a buyer's
        // name included, and in the first business whatever shop it claimed): the time, the topic, the shop it claims and a
        // fingerprint. The fingerprint is the key, never the delivery id it claims: `(channel, externalId)` is UNIQUE, and a
        // forged id naming a real one would make the genuine delivery look like a duplicate.
        await legacyIngress(() =>
          recordInbound({
            channel: "SHOPIFY",
            eventType,
            externalId: body ? `refused:${digestOf(body)}` : null,
            rawBody: null,
            payload: {},
            signatureOk: false,
            verifiedBy: "shopify_hmac",
            status: "failed",
            lastError: `Wrong signature${shopDomain ? ` (claimed shop ${String(shopDomain).slice(0, 80)})` : ""}`,
          }),
        );
        logger.warn("[ShopifyWebhooks] signature rejected", { eventType, shopDomain });
        return reply.status(401).send({ success: false, error: validation.error });
      }

      let route: ShopRoute;
      try {
        const shop = await shopOfMessage(shopDomain);
        if ("refused" in shop) {
          const had = await businessThatHadShop(shopDomain);
          // "App uninstalled" and the requests about a buyer's data come after a shop was switched off, too: they belong to
          // the business that had it, and to nobody else.
          if (!had || !options.lifecycle) {
            // Nothing of the message is written, and one line of the log has no word of it.
            logger.warn("[ShopifyWebhooks] refused, nothing taken in: no connection is this shop", { eventType, shopDomain: shopDomain ?? null, reason: shop.refused, connected: shop.connected });
            // 200 only for the notices about a shop that nobody ever had: there is nothing to do, and Shopify wants its answer.
            if (options.lifecycle && shop.refused === "shop_not_connected") return reply.send({ success: true, ignored: shop.refused });
            const note = had ?? shop.only, name = shopifyShopDomain(shopDomain);
            if (note && name) await noteOtherShop(note, name, !!had);
            // 503: Shopify sends it again for hours. A shop that got another myshopify name is known by then (cx-heartbeat.job.ts
            // learns it every 15 minutes), and nothing is lost. For a shop that is really switched off Shopify stops after its
            // tries and takes the subscription away; connecting the shop again signs up again (oauth.service.ts).
            return reply.status(503).send({ success: false, error: shop.refused === "shop_connected_twice" ? "This shop is connected twice." : "The shop on this webhook is not connected." });
          }
          route = had;
        } else {
          route = shop;
          if (shop.unnamed) logger.warn("[ShopifyWebhooks] taken by the only connected shop, whose name was never kept", { eventType, shopDomain, connectionId: shop.connectionId });
        }
      } catch (error) {
        // The database could not say whose shop it is: nothing is written, and Shopify sends it again.
        logger.error("[ShopifyWebhooks] the shop of a message could not be looked up", { eventType, shopDomain, error: error instanceof Error ? error.message : String(error) });
        return reply.status(503).send({ success: false, error: "The shop on this webhook could not be looked up." });
      }

      return withIngressWorkspace(route.workspaceId, async () => {
        const written = await recordInbound({
          channel: "SHOPIFY",
          eventType,
          externalId: deliveryId ?? null,
          rawBody: body ?? null,
          payload: payload ?? {},
          signatureOk: true,
          verifiedBy: "shopify_hmac",
          connectionId: route.connectionId,
          providerTimestamp: parseShopifyTriggeredAt(request),
          status: "pending",
          headers: request.headers,
        });

        // No row means the ledger itself is unavailable. Answering 200 would ack an
        // event nothing recorded and nothing handled; a 503 keeps it on Shopify's
        // retry schedule. Same rule the Amazon poller follows: ledger first.
        if (!written.id) {
          logger.error(`[ShopifyWebhooks] webhook not acked: ${inboundNotRecorded(written)}`, { eventType, deliveryId });
          return reply.status(503).send({ success: false, error: `Not recorded: ${inboundNotRecorded(written)}.` });
        }

        // Only a FINISHED event is a duplicate worth short-circuiting. Shopify resends
        // the same delivery id both when it never heard an answer and when we answered
        // with a failure; treating the second as "already processed" would drop the
        // very retry we asked for.
        if (written.duplicate && written.existingStatus === "done") {
          return reply.send({ success: true, message: "Already processed" });
        }
        const claim = await claimInbound(written.id);
        if (!claim) return reply.send({ success: true, queued: true });

        try {
          // P2.6 — the handler is told WHICH account this webhook routed to, so a
          // revoke never has to work it out for itself.
          const result = await runWithInboundClaim(claim, stored => handle(stored.payload as ShopifyWebhookPayload, { connectionId: stored.connectionId, eventId: stored.id }));
          const extra = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
          return reply.send({ success: true, ...extra });
        } catch (error) {
          // A hold (Shopify order import switched off) is recorded and rescheduled by the claim without spending an
          // attempt: answered 200, so Shopify does not retry it and does not count it as a failing subscription.
          if (error instanceof InboundDeferred) return reply.send({ success: true, held: true });
          const message = error instanceof Error ? error.message : String(error);
          logger.error(`[ShopifyWebhooks] ${eventType} failed`, { error: message });
          return reply.status(500).send({ success: false, error: message });
        }
      });
    });
  }

  // The event-type strings are the ones already written to `WebhookEvent`, not
  // Shopify's topic names. Changing them would orphan every stored row from the
  // handler that can replay it.
  receiveShopify("/webhooks/shopify/products/update", "product/update", handleProductUpdate);
  receiveShopify("/webhooks/shopify/products/delete", "product/delete", handleProductDelete);
  receiveShopify("/webhooks/shopify/inventory/update", "inventory/update", handleInventoryUpdate);
  // The order topics pass Shopify order import's start date first (fromStartDate).
  receiveShopify("/webhooks/shopify/orders/create", "order/create", ingestShopifyOrderCreate);
  receiveShopify("/webhooks/shopify/orders/update", "order/update", ingestShopifyOrderUpdate);
  receiveShopify("/webhooks/shopify/fulfillments/create", "fulfillment/create", ingestShopifyFulfillmentCreate);
  receiveShopify("/webhooks/shopify/refunds/create", "refunds/create", ingestShopifyRefundCreate);
  // Shopify marketing consent (2026-10-26) — a buyer's e-mail consent, on Shopify's own topic path.
  receiveShopify("/webhooks/shopify/customers_email_marketing_consent/update", "customers_email_marketing_consent/update", handleEmailMarketingConsentUpdate);

  // P2.4 — the lifecycle and privacy topics, on Shopify's own topic paths.
  receiveShopify("/webhooks/shopify/app/uninstalled", "app/uninstalled", handleAppUninstalled, { lifecycle: true });
  receiveShopify("/webhooks/shopify/app/scopes_update", "app/scopes_update", handleScopesUpdate, { lifecycle: true });
  receiveShopify("/webhooks/shopify/customers/data_request", "customers/data_request", privacyTopicHandler("customers/data_request"), { lifecycle: true });
  receiveShopify("/webhooks/shopify/customers/redact", "customers/redact", handleCustomersRedact, { lifecycle: true });
  receiveShopify("/webhooks/shopify/shop/redact", "shop/redact", privacyTopicHandler("shop/redact"), { lifecycle: true });

  // CX.0 (S8): the unsigned `refunds/create-test` route is gone. Verify
  // scripts sign a request to the real route with SHOPIFY_WEBHOOK_SECRET.
}

/**
 * Replay one stored Shopify webhook through the handler that first received it.
 *
 * P2.1 — this used to BE the dispatch table: a switch listing every topic, beside the
 * seven routes that listed the same topics again. The two drifted exactly as a
 * duplicated list does — the switch answered `refund/create` while the route wrote
 * `refunds/create`, so replaying a refund threw "Unknown Shopify eventType" and no
 * refund was ever replayable. It now asks the one registry, which the routes and the
 * retry worker also ask, so a topic cannot be known to one and unknown to another.
 */
export async function dispatchShopifyWebhook(eventType: string, payload: unknown): Promise<void> {
  const handler = await inboundHandlerFor('SHOPIFY', eventType)
  if (!handler) throw new Error(`Unknown Shopify eventType: ${eventType}`)
  await handler(payload)
}
