/**
 * Outbound visual pass B3b — what Amazon received of each FBA shipment, written per line.
 *
 * Runs at the end of the 15-minute FBA status poll (`runFbaStatusPoll`, same clustered tick, same business; no cron of
 * its own). Reads Amazon's v0 getShipmentItemsByShipmentId (`getShipmentItemsV0`, through the FBA inbound client's
 * transport = the channel gateway, or the fake Amazon in tests / on the private stack) — v2024-03-20 has no received
 * quantity. Amazon still serves this v0 read: the SP-API deprecation page retires only the v0 create / transport /
 * preorder calls (https://developer-docs.amazon/sp-api/docs/sp-api-deprecations, checked 2026-12-14).
 *
 * Which shipments: IN_TRANSIT / RECEIVING, plus a shipment that turned CLOSED since its last read (one final read:
 * `receivedSyncedAt` null or older than `amazonStatusAt`, closed in the last 30 days); oldest `receivedSyncedAt` first,
 * at most 40 a tick (Amazon allows 2 a second; the gateway's bucket paces).
 *
 * Per shipment, one transaction: each Amazon line (SellerSKU) → the product (plan line msku, the shipment's own item
 * msku, the listing's own SKU on the account, then a unique Product.sku); `FBAShipmentItem.quantityReceived`,
 * `quantityShippedAmazon`, `msku`, `fnsku`, `receivedAt` (when received changed) — absolute numbers, never increments,
 * so a rerun changes nothing; an older backfilled shipment with no items gets its rows (quantitySent = QuantityShipped);
 * an unknown SKU is logged and counted, never a guessed product. `Product.fnsku` is filled where empty. A plan shipment
 * that changed publishes `fba.plan_changed` (status unchanged; the web re-reads).
 *
 * Never moves stock and never marks a shipment shipped (Owner decision, plan §6.1). FBA quantity is not written.
 * Off switch: `NEXUS_FBA_RECEIVING_SYNC=0`.
 */
import type { Prisma } from '@prisma/client'
import { FBA_EVENT_MAX_PRODUCTS } from '@nexus/shared/fba-send'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { publishEvent } from '../lib/events/publish.js'
import { isFbaInboundConfigured } from '../services/fba-inbound.service.js'
import { AmazonInboundError, allPages, getShipmentItemsV0, inboundFakeActive, type V0ShipmentItem } from '../clients/amazon-fba-inbound-v2.client.js'
import { amazonAccountIdFor, productByOwnSku } from '../services/listings/reported-sku.js'

export const FBA_RECEIVING_MAX_SHIPMENTS = 40
/** A CLOSED shipment gets its one final read only when it closed this recently. */
const FINAL_READ_WINDOW_MS = 30 * 86_400_000
/** The account the fake Amazon answers for when no account resolves (never reaches the gateway). */
const FAKE_ACCOUNT = 'fake-amazon-account'

export interface FbaReceivingSyncResult {
  /** Shipments read at Amazon. */
  scanned: number
  /** Shipments whose lines changed. */
  changed: number
  unchanged: number
  /** Amazon lines whose SKU matched no product (or two). */
  unknownSkus: number
  /** Shipments not read: no account or no marketplace. */
  skipped: number
  errors: number
}

const ZERO: FbaReceivingSyncResult = { scanned: 0, changed: 0, unchanged: 0, unknownSkus: 0, skipped: 0, errors: 0 }

export function fbaReceivingSyncEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NEXUS_FBA_RECEIVING_SYNC !== '0'
}

const SHIPMENT_SELECT = {
  id: true, shipmentId: true, status: true, planRowId: true, receivedSyncedAt: true, amazonStatusAt: true,
} satisfies Prisma.FBAShipmentSelect
type Candidate = Prisma.FBAShipmentGetPayload<{ select: typeof SHIPMENT_SELECT }>

/** The shipments to read this tick, oldest read first, at most `max`. */
export async function receivingCandidates(max: number, now: Date): Promise<Candidate[]> {
  const [open, closed] = await Promise.all([
    prisma.fBAShipment.findMany({
      where: { status: { in: ['IN_TRANSIT', 'RECEIVING'] } },
      select: SHIPMENT_SELECT,
      orderBy: [{ receivedSyncedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: max,
    }),
    prisma.fBAShipment.findMany({
      where: { status: 'CLOSED', amazonStatusAt: { gte: new Date(now.getTime() - FINAL_READ_WINDOW_MS) } },
      select: SHIPMENT_SELECT,
    }),
  ])
  const finalRead = closed.filter((s) => s.amazonStatusAt && (!s.receivedSyncedAt || s.receivedSyncedAt < s.amazonStatusAt))
  const at = (s: Candidate) => s.receivedSyncedAt?.getTime() ?? -Infinity
  return [...open, ...finalRead].sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, max)
}

/** Run once. Called at the end of `runFbaStatusPoll`; exported for tests and the manual poll route. */
export async function syncFbaReceiving(options: { maxShipments?: number; now?: Date } = {}): Promise<FbaReceivingSyncResult> {
  if (!fbaReceivingSyncEnabled()) return { ...ZERO }
  const fake = await inboundFakeActive()
  if (!fake && !(await isFbaInboundConfigured())) return { ...ZERO }
  const now = options.now ?? new Date()
  const candidates = await receivingCandidates(Math.max(0, options.maxShipments ?? FBA_RECEIVING_MAX_SHIPMENTS), now)
  if (!candidates.length) return { ...ZERO }

  const planIds = [...new Set(candidates.map((c) => c.planRowId).filter((id): id is string => !!id))]
  const plans = planIds.length
    ? await prisma.fbaInboundPlanV2.findMany({
      where: { id: { in: planIds } },
      select: { id: true, status: true, currentStep: true, channelConnectionId: true, marketplaceId: true, lines: { select: { productId: true, msku: true }, orderBy: { createdAt: 'asc' } } },
    })
    : []
  const planOf = new Map(plans.map((p) => [p.id, p]))
  let primaryAccount: string | null | undefined

  const result = { ...ZERO }
  for (const shipment of candidates) {
    const plan = shipment.planRowId ? planOf.get(shipment.planRowId) ?? null : null
    let accountId = plan?.channelConnectionId ?? null
    if (!accountId) {
      if (primaryAccount === undefined) primaryAccount = await amazonAccountIdFor()
      accountId = primaryAccount ?? (fake ? FAKE_ACCOUNT : null)
    }
    const marketplaceId = plan?.marketplaceId ?? process.env.AMAZON_MARKETPLACE_ID ?? null
    if (!accountId || !marketplaceId) {
      result.skipped++
      logger.warn('fba-receiving-sync: no Amazon account or marketplace for the shipment; not read', { shipmentId: shipment.shipmentId, accountId, marketplaceId })
      continue
    }
    let lines: V0ShipmentItem[]
    try {
      lines = await allPages((token) => getShipmentItemsV0(accountId!, shipment.shipmentId, marketplaceId, token).then((page) => ({ items: page.items, nextToken: page.nextToken })))
    } catch (error) {
      result.errors++
      logger.warn('fba-receiving-sync: Amazon read failed', { shipmentId: shipment.shipmentId, error: error instanceof Error ? error.message : String(error) })
      // Throttled: the rest waits for the next tick.
      if (error instanceof AmazonInboundError && error.throttled) break
      continue
    }
    result.scanned++
    try {
      const outcome = await applyShipmentLines(shipment, plan, accountId, lines, now)
      result.unknownSkus += outcome.unknown
      if (outcome.changed) result.changed++
      else result.unchanged++
    } catch (error) {
      result.errors++
      logger.warn('fba-receiving-sync: write failed', { shipmentId: shipment.shipmentId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  if (result.changed || result.errors || result.unknownSkus) logger.info('fba-receiving-sync: completed', { ...result })
  return result
}

type PlanInfo = { id: string; status: string; currentStep: string | null; lines: Array<{ productId: string; msku: string | null }> }

/** The product an Amazon SellerSKU names on this shipment, or null (unknown, or two products claim it). */
async function productForSku(
  tx: Prisma.TransactionClient,
  sku: string,
  ctx: { plan: PlanInfo | null; items: Array<{ productId: string; msku: string | null }>; accountId: string },
): Promise<string | null> {
  const fromPlan = ctx.plan?.lines.find((l) => l.msku === sku)
  if (fromPlan) return fromPlan.productId
  const fromItem = ctx.items.find((i) => i.msku === sku)
  if (fromItem) return fromItem.productId
  const own = await productByOwnSku(tx as never, { channel: 'AMAZON', channelConnectionId: ctx.accountId === FAKE_ACCOUNT ? null : ctx.accountId, sku })
  if (own) return 'productId' in own ? own.productId : null
  const products = await tx.product.findMany({ where: { sku }, select: { id: true }, take: 2 })
  return products.length === 1 ? products[0].id : null
}

/** One transaction: the shipment's lines as Amazon reports them now. */
async function applyShipmentLines(shipment: Candidate, plan: PlanInfo | null, accountId: string, lines: V0ShipmentItem[], now: Date): Promise<{ changed: boolean; unknown: number }> {
  return prisma.$transaction(async (tx) => {
    const items = await tx.fBAShipmentItem.findMany({
      where: { shipmentId: shipment.id },
      select: { id: true, productId: true, msku: true, fnsku: true, quantitySent: true, quantityReceived: true, quantityShippedAmazon: true },
      orderBy: { id: 'asc' },
    })
    // Rows may be created only on a shipment with none (an older backfill), never added to one Nexus filled.
    const mayCreate = items.length === 0
    let unknown = 0
    const perProduct = new Map<string, { msku: string; fnsku: string | null; shipped: number; received: number }>()
    for (const line of lines) {
      const productId = await productForSku(tx, line.SellerSKU, { plan, items, accountId })
      if (!productId || (!mayCreate && !items.some((i) => i.productId === productId))) {
        unknown++
        logger.warn('fba-receiving-sync: Amazon lists a SKU Nexus cannot place on this shipment; not recorded', { shipmentId: shipment.shipmentId, sku: line.SellerSKU, productId })
        continue
      }
      const sum = perProduct.get(productId) ?? { msku: line.SellerSKU, fnsku: line.FulfillmentNetworkSKU ?? null, shipped: 0, received: 0 }
      sum.shipped += line.QuantityShipped
      sum.received += line.QuantityReceived ?? 0
      sum.fnsku ??= line.FulfillmentNetworkSKU ?? null
      perProduct.set(productId, sum)
    }

    let changed = false
    for (const [productId, sum] of perProduct) {
      const item = items.find((i) => i.productId === productId)
      if (!item) {
        await tx.fBAShipmentItem.create({
          data: { shipmentId: shipment.id, productId, quantitySent: sum.shipped, quantityReceived: sum.received, quantityShippedAmazon: sum.shipped, msku: sum.msku, fnsku: sum.fnsku, receivedAt: sum.received > 0 ? now : null },
        })
        changed = true
      } else {
        const data: Prisma.FBAShipmentItemUpdateInput = {}
        if (item.quantityReceived !== sum.received) { data.quantityReceived = sum.received; data.receivedAt = now }
        if (item.quantityShippedAmazon !== sum.shipped) data.quantityShippedAmazon = sum.shipped
        if (!item.msku) data.msku = sum.msku
        if (sum.fnsku && item.fnsku !== sum.fnsku) data.fnsku = sum.fnsku
        if (Object.keys(data).length) {
          await tx.fBAShipmentItem.update({ where: { id: item.id }, data })
          changed = true
        }
      }
      // Product.fnsku is a cache: filled where empty, never overwritten here.
      if (sum.fnsku) await tx.product.updateMany({ where: { id: productId, fnsku: null }, data: { fnsku: sum.fnsku } })
    }
    await tx.fBAShipment.update({ where: { id: shipment.id }, data: { receivedSyncedAt: now } })
    if (changed && plan) {
      const productIds = plan.lines.map((l) => l.productId).slice(0, FBA_EVENT_MAX_PRODUCTS)
      await publishEvent(tx as never, 'fba.plan_changed', { planId: plan.id, status: plan.status, step: plan.currentStep || null, productIds })
    }
    return { changed, unknown }
  })
}
