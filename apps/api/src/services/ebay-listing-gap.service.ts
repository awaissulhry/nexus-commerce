/**
 * eBay Listing Gap Service (Phase 3)
 *
 * Products that are active in Nexus and have no eBay listing in one market, and the planned sending of the ones that CAN be
 * sent. A family is one product: its sizes are never counted as missing listings of their own.
 *
 *   1. getEbayListingGap(marketplace) — the products without an eBay listing
 *   2. planEbayListings(...) — per product: can it be sent, and if not, what is missing. Changes nothing.
 *   3. scheduleBulkEbayListings(...) — plans the send of the ones that can, `dailyLimit` a day from `startDate`
 *      (default: tomorrow)
 *
 * Only a listing draft that holds a title, a price and an eBay category is planned: it is judged on exactly what the job
 * would send (`composeMultiChannelPayloads`). This used to make an EMPTY draft per product (and per size) and call it
 * "scheduled", so every send had to fail.
 *
 * Rate limiting:
 *   Default dailyLimit = 50. eBay Trust & Safety flags accounts that create
 *   hundreds of listings overnight. Ramp: 50 → 100 → 200 over 2-4 weeks.
 *
 * The cron (scheduled-wizard-publish.job.ts, off unless NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH=1) sends when
 * scheduledFor <= now(). Until then, listings stay PENDING.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { channelsHash } from './listing-wizard/channels.js'

export interface EbayGapProduct {
  id: string
  sku: string
  name: string
  productType: string | null
  brand: string | null
  variationTheme: string | null
  variationCount: number
  hasImages: boolean
  hasDescription: boolean
}

export interface EbayGapSummary {
  marketplace: string
  totalActive: number
  withEbayListing: number
  gap: number
  products: EbayGapProduct[]
}

/** One product of the plan. `missing` = what its eBay draft lacks to be sent; `planned` = its send is planned already. */
export interface EbayPlanLine {
  id: string
  sku: string
  name: string
  /** The sizes that go with it. */
  sizes: number
  wizardId: string | null
  missing: string[]
  planned: boolean
}
export interface EbayPlan {
  marketplace: string
  ready: EbayPlanLine[]
  notReady: EbayPlanLine[]
  /** The sending of planned listings is switched on for this server. Off = a planned listing waits. */
  sendingOn: boolean
}

export interface BulkScheduleResult {
  marketplace: string
  totalScheduled: number
  dailyLimit: number
  startDate: string
  endDate: string
  wizardIds: string[]
  /** Not planned, each with its reason. */
  refused: Array<{ id: string; sku: string; reason: string }>
}

/**
 * Returns products that are ACTIVE in Nexus but have no eBay ChannelListing for the given marketplace. A family counts once,
 * and has a listing when the family itself or one of its sizes has one. Excludes untitled/test products and the bin.
 */
export async function getEbayListingGap(
  marketplace: string,
  opts: { limit?: number; includeTest?: boolean } = {}
): Promise<EbayGapSummary> {
  const { limit = 500, includeTest = false } = opts

  const active: Prisma.ProductWhereInput = { status: 'ACTIVE', deletedAt: null, parentId: null }
  const here: Prisma.ChannelListingWhereInput = { channel: 'EBAY', marketplace }
  const listed: Prisma.ProductWhereInput = { OR: [{ channelListings: { some: here } }, { children: { some: { deletedAt: null, channelListings: { some: here } } } }] }
  const missing: Prisma.ProductWhereInput = { ...active, NOT: listed, ...(includeTest ? {} : { name: { not: { startsWith: 'Untitled' } } }) }

  const [products, gap, withEbayListing, totalActive] = await Promise.all([
    prisma.product.findMany({
      where: missing,
      take: limit,
      orderBy: [{ productType: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        sku: true,
        name: true,
        productType: true,
        brand: true,
        variationTheme: true,
        _count: { select: { children: { where: { deletedAt: null } }, images: true } },
        description: true,
      },
    }),
    prisma.product.count({ where: missing }),
    prisma.product.count({ where: { ...active, ...listed } }),
    prisma.product.count({ where: active }),
  ])

  return {
    marketplace,
    totalActive,
    withEbayListing,
    gap,
    products: products.map(p => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      productType: p.productType,
      brand: p.brand,
      variationTheme: p.variationTheme,
      variationCount: p._count.children,
      hasImages: p._count.images > 0,
      hasDescription: !!p.description && p.description.length > 20,
    })),
  }
}

/** What a composed eBay listing lacks to be sent at all. */
function missingToSend(entry: { payload?: unknown; unsupported?: boolean; reason?: string } | undefined): string[] {
  if (!entry || entry.unsupported) return [entry?.reason ?? 'an eBay draft']
  const payload = (entry.payload ?? {}) as { categoryId?: unknown; product?: { title?: unknown }; price?: { value?: unknown } }
  const lacks: string[] = []
  if (!String(payload.product?.title ?? '').trim()) lacks.push('a title')
  if (!(Number(payload.price?.value) > 0)) lacks.push('a price')
  if (!String(payload.categoryId ?? '').trim()) lacks.push('an eBay category')
  return lacks
}

/** The look before planning: which products can be sent, and what the others lack. Reads only. A size stands for its family. */
export async function planEbayListings(opts: { marketplace: string; productIds?: readonly string[] }): Promise<EbayPlan> {
  const marketplace = opts.marketplace.trim().toUpperCase()
  const channels = [{ platform: 'EBAY', marketplace }]
  let ids: string[]
  if (opts.productIds) {
    const named = await prisma.product.findMany({ where: { id: { in: [...opts.productIds] }, deletedAt: null }, select: { id: true, parentId: true } })
    ids = [...new Set(named.map(p => p.parentId ?? p.id))]
  } else ids = (await getEbayListingGap(marketplace, { limit: 1000 })).products.map(p => p.id)

  const [products, drafts] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, sku: true, name: true, _count: { select: { children: { where: { deletedAt: null } } } } }, orderBy: { sku: 'asc' } }),
    // A draft for this market alone: sending one that also names other channels would send those too.
    prisma.listingWizard.findMany({ where: { productId: { in: ids }, status: 'DRAFT', channelsHash: channelsHash(channels) }, orderBy: { updatedAt: 'desc' }, select: { id: true, productId: true, state: true, channelStates: true } }),
  ])
  const waiting = new Set((await prisma.scheduledWizardPublish.findMany({ where: { wizardId: { in: drafts.map(d => d.id) }, status: 'PENDING' }, select: { wizardId: true } })).map(w => w.wizardId))
  const { SubmissionService } = await import('./listing-wizard/submission.service.js')
  const submission = new SubmissionService(prisma as never)

  const lines: EbayPlanLine[] = []
  for (const product of products) {
    const draft = drafts.find(d => d.productId === product.id)
    const line = { id: product.id, sku: product.sku, name: product.name, sizes: product._count.children, wizardId: draft?.id ?? null, planned: !!draft && waiting.has(draft.id) }
    if (!draft) { lines.push({ ...line, missing: ['a title', 'a price', 'an eBay category'] }); continue }
    if (line.planned) { lines.push({ ...line, missing: [] }); continue }
    const [entry] = await submission.composeMultiChannelPayloads({
      id: draft.id, productId: product.id, channels, product: { sku: product.sku },
      state: (draft.state as Record<string, unknown>) ?? {}, channelStates: (draft.channelStates as Record<string, Record<string, unknown>>) ?? {},
    })
    lines.push({ ...line, missing: missingToSend(entry) })
  }
  return {
    marketplace,
    ready: lines.filter(l => !l.planned && l.missing.length === 0),
    notReady: lines.filter(l => l.planned || l.missing.length > 0),
    sendingOn: process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH === '1',
  }
}

/** Plans the send of the named products that can be sent, `dailyLimit` a day. The others are refused with their reason. */
export async function scheduleBulkEbayListings(opts: {
  marketplace: string
  productIds: string[]
  dailyLimit?: number
  startDate?: Date
}): Promise<BulkScheduleResult> {
  const { productIds, dailyLimit = 50, startDate } = opts
  const start = startDate ?? (() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    d.setHours(9, 0, 0, 0) // 09:00 local next day
    return d
  })()

  const plan = await planEbayListings({ marketplace: opts.marketplace, productIds })
  const at = (index: number) => {
    // `dailyLimit` a day, 5 minutes apart within the day to avoid a burst.
    const when = new Date(start.getTime() + Math.floor(index / dailyLimit) * 24 * 60 * 60 * 1000)
    when.setMinutes(when.getMinutes() + (index % dailyLimit) * 5)
    return when
  }
  const wizardIds = plan.ready.map(line => line.wizardId!)
  if (wizardIds.length) await prisma.scheduledWizardPublish.createMany({ data: wizardIds.map((wizardId, i) => ({ wizardId, scheduledFor: at(i), status: 'PENDING' })) })

  const result: BulkScheduleResult = {
    marketplace: plan.marketplace,
    totalScheduled: wizardIds.length,
    dailyLimit,
    startDate: start.toISOString(),
    endDate: (wizardIds.length ? at(wizardIds.length - 1) : start).toISOString(),
    wizardIds,
    refused: plan.notReady.map(line => ({ id: line.id, sku: line.sku, reason: line.planned ? 'It is planned already.' : `Its eBay draft lacks ${line.missing.join(', ')}.` })),
  }
  logger.info('[ebay-phase3] Bulk schedule', { marketplace: result.marketplace, asked: productIds.length, scheduled: result.totalScheduled, refused: result.refused.length })
  return result
}

export async function getPhase3Progress(marketplace: string) {
  const [gap, pendingScheduled, fired, failed, cancelled] = await Promise.all([
    getEbayListingGap(marketplace, { limit: 1 }),
    prisma.scheduledWizardPublish.count({
      where: {
        status: 'PENDING',
        wizard: { channels: { path: ['$[*].platform'], array_contains: 'EBAY' } },
      },
    }).catch(() => 0),
    prisma.scheduledWizardPublish.count({ where: { status: 'FIRED' } }).catch(() => 0),
    prisma.scheduledWizardPublish.count({ where: { status: 'FAILED' } }).catch(() => 0),
    prisma.scheduledWizardPublish.count({ where: { status: 'CANCELLED' } }).catch(() => 0),
  ])

  return {
    marketplace,
    gap: gap.gap,
    withEbayListing: gap.withEbayListing,
    totalActive: gap.totalActive,
    scheduled: { pending: pendingScheduled, fired, failed, cancelled },
  }
}
