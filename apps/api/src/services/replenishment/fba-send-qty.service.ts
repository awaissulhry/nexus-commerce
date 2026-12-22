/**
 * Our own FBA send quantity (ruling R-14, plan cashflow-fba PR B) — the reader. ONE function for R08 "Send to FBA"
 * (`GET /api/fulfillment/replenishment/fba`) and Outbound's FBA automation (which calls `computeFbaSendQty` directly).
 * It gathers every number per SKU and hands it to `fbaSendQty` (@nexus/shared/fba-send-qty), which holds the maths.
 *
 * Sources (research.md §2.2):
 *  - FBA available        resolveAtp → the AMAZON_FBA pool location's `available` (the Pan-EU pool, AMAZON-EU-FBA).
 *  - FBA in transit       resolveAtp.fbaInbound (Amazon shipped + receiving, 48 h rule) vs `markedShippedUnits`: the bigger.
 *  - In open plans        `openPlanUnits` (plans under way, not shipped yet, every market).
 *  - In drafts            `openDraftLineUnits`, drafts to the pool's markets.
 *  - Speed                FB-8: `sendDemandBasis` (fba-automation/send-demand.service) — the Holt-Winters forecast when
 *                         fresh, else season × the OOS-corrected DailySalesAggregate average (AMAZON, the pool's markets,
 *                         the suggestions' server window), × the FBA share per market. Each row carries it as `basis`.
 *  - Keep-back            DailySalesAggregate, every channel but AMAZON, same window.
 *  - From warehouse       resolveAtp's From row (available) − every open draft from it; sealed cases from `sealedByLevel`.
 *  - Amazon says          the newest fresh FbaRestockRow for the picked market (`loadLatestRowsForCohort`, 7-day cut).
 *  - Settings             BrandSettings.fba* (migration 20261210d), defaults when no row.
 *
 * Read only: nothing is written, sent, scheduled or queued.
 */
import type { Prisma } from '@prisma/client'
import { caseSplit, type CaseCount } from '@nexus/shared/stock-cases'
import {
  FBA_SEND_DEFAULTS, fbaSendQty, fbaSendSettingsOf, fbaTargetDays,
  type FbaNotRead, type FbaSendQtyResult, type FbaSendSettings,
} from '@nexus/shared/fba-send-qty'
import prisma from '../../db.js'
import { resolveAtp } from '../atp.service.js'
import { amazonMarketplaceId } from '../categories/marketplace-ids.js'
import { defaultStockLocation } from '../default-stock-location.js'
import { loadLatestRowsForCohort } from '../fba-restock.service.js'
import { markedShippedUnits, openDraftLineUnits, openPlanUnits } from '../fba-inbound/read.service.js'
import { notReadOf } from '../fba-read-summary.js'
import { summaryCount } from '../runtime-status/cron-status.service.js'
import { sealedByLevel } from '../stock/stock-cases.service.js'
import { CANONICAL_SUGGESTION_PARAMS } from './suggestions.service.js'
import { isFbaSku, MAYBE_FBA_SKU, readFbaSkuFacts } from './fba-sku.js'
import { readSendDemandFacts, sendDemandBasis } from '../fba-automation/send-demand.service.js'

type Db = Prisma.TransactionClient | typeof prisma

/** The suggestions' server speed window (CANONICAL_SUGGESTION_PARAMS.window): the ONE Amazon speed. */
export const FBA_SPEED_WINDOW_DAYS = CANONICAL_SUGGESTION_PARAMS.window
/** The most SKUs one answer holds (sorted by SKU); `truncated` says when there were more. */
export const FBA_SEND_QTY_MAX_ROWS = 2000
const DAY_MS = 24 * 60 * 60 * 1000

export class FbaSendQtyError extends Error {
  constructor(readonly code: 'BAD_MARKET' | 'NO_FROM' | 'UNKNOWN_FROM' | 'NO_FBA_POOL', message: string, readonly status: number) {
    super(message)
    this.name = 'FbaSendQtyError'
  }
}

export interface FbaSendQtyQuery {
  /** From warehouse code (e.g. IT-MAIN); the business's default warehouse when absent. */
  from?: string | null
  /** Amazon market code for "Amazon says" (IT when absent). Available, in transit and cover are the pool's. */
  market?: string | null
  /** Only these products (Outbound's automation); every FBA SKU when absent. */
  productIds?: readonly string[] | null
  /** Numbers laid over the business's (Outbound's FBA automation: a rule's overrides); absent = the business's own. */
  settings?: Partial<FbaSendSettings> | null
  now?: Date
}

export interface FbaSendQtyRow extends FbaSendQtyResult {
  /** FB-8: where the speed came from — always set by this reader (forecast / season × average, OOS days, FBA share, words). */
  basis: NonNullable<FbaSendQtyResult['basis']>
  productId: string
  sku: string
  name: string | null
  /** The product's first image (lowest sortOrder); null when it has none. */
  thumbnailUrl: string | null
  /** Amazon's shipped + receiving (fresh rows only) and the units marked shipped: FBA in transit is the bigger. */
  amazonInTransit: number
  markedShipped: number
  /** Amazon's own restock number for the picked market; null when no fresh report row. */
  amazonSays: { qty: number | null; market: string; daysOfSupply: number | null; asOf: string } | null
  /** "Ours" as a number (R08's column); null when the SKU is skipped. */
  sendQty: number | null
  fromAvailable: number
  fromFreeSealed: CaseCount[]
  inOpenDraftsFromHere: number
  ownChannelsPerDay: number
}

/** The CronRun.jobName of the Amazon FBA stock read (jobs/amazon-inventory-sync.job). */
export const FBA_INVENTORY_SYNC_JOB = 'amazon-inventory-sync'

/**
 * The latest FINISHED Amazon FBA stock read in this business (a read that is running now says nothing yet). `lastRunAt` is when Nexus last ran the Amazon FBA stock read
 * (the run's start); the answer's `generatedAt` stays the time of this request.
 * `failed`: no SKU has a new number. The run FAILED; or it has errors and Amazon gave no row (a failed fetch is saved
 * SUCCESS with fetched=0 errors=1), or every row failed, or the FBA location is missing (`config=missing`: nothing is
 * written then, whatever was fetched).
 * `notWritten`: the read is good, but this many of its rows were not written (most often two seller SKUs of one
 * product, which the sweep refuses: amazon-inventory.service.ts pass 2). `notRead` names those products and why (the
 * summary's last part, fbaReadSummary); their rows are skipped, the others stand. `unknownErrors` counts the errors no
 * product is known for (a run from before the summary named them: all of its errors): then no number can be trusted.
 * A failed read names nothing new, so the names of the last good read stay: their stored numbers are still the old ones.
 * fetched=0 alone is not a failure. No run → every field null and failed false.
 */
export interface FbaSyncStatus {
  lastRunAt: string | null
  finishedAt: string | null
  status: 'RUNNING' | 'SUCCESS' | 'FAILED' | null
  failed: boolean
  errorCount: number | null
  fetched: number | null
  /** Rows of a good read that were not written; 0 when all were, or when the read failed. */
  notWritten: number
  unknownErrors: number
  notRead: Record<string, FbaNotRead>
  errorMessage: string | null
}

const RUN_STATUSES = new Set(['RUNNING', 'SUCCESS', 'FAILED'])

/** The latest CronRun of the Amazon FBA stock read, on the business's client. Read only. */
export async function readFbaSync(db: Db = prisma): Promise<FbaSyncStatus> {
  const run = await db.cronRun.findFirst({
    where: { jobName: FBA_INVENTORY_SYNC_JOB, status: { not: 'RUNNING' } },
    orderBy: { startedAt: 'desc' },
    select: { startedAt: true, finishedAt: true, status: true, outputSummary: true, errorMessage: true },
  })
  if (!run) return { lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null }
  const status = RUN_STATUSES.has(run.status) ? (run.status as FbaSyncStatus['status']) : null
  const errorCount = summaryCount(run.outputSummary, 'errors')
  const fetched = summaryCount(run.outputSummary, 'fetched')
  const errors = errorCount ?? 0
  const failed = run.status === 'FAILED' || (errors > 0 && (errors >= (fetched ?? 0) || /\bconfig=missing\b/.test(run.outputSummary ?? '')))
  return {
    lastRunAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
    status,
    failed,
    errorCount,
    fetched,
    notWritten: failed ? 0 : errors,
    unknownErrors: failed ? 0 : errors > 0 ? summaryCount(run.outputSummary, 'unknown') ?? errors : 0,
    notRead: { ...(failed ? await lastGoodNotRead(db, run.startedAt) : {}), ...notReadOf(run.outputSummary) },
    errorMessage: run.errorMessage ?? null,
  }
}

async function lastGoodNotRead(db: Db, before: Date): Promise<Record<string, FbaNotRead>> {
  const good = await db.cronRun.findFirst({
    where: {
      jobName: FBA_INVENTORY_SYNC_JOB, status: 'SUCCESS', startedAt: { lt: before },
      NOT: [{ outputSummary: { contains: 'fetched=0 ' } }, { outputSummary: { contains: 'config=missing' } }],
    },
    orderBy: { startedAt: 'desc' },
    select: { outputSummary: true },
  })
  return notReadOf(good?.outputSummary ?? null)
}

export interface FbaSendQtyAnswer {
  from: { id: string; code: string }
  market: string
  pool: { locationId: string; code: string; markets: string[] }
  settings: FbaSendSettings
  settingsSource: 'BUSINESS' | 'DEFAULTS'
  speedWindowDays: number
  /** The time of this request (not when Amazon's numbers were read: that is fbaSync.lastRunAt). */
  generatedAt: string
  /** The latest Amazon FBA stock read (CronRun 'amazon-inventory-sync'). */
  fbaSync: FbaSyncStatus
  truncated: boolean
  rows: FbaSendQtyRow[]
}

/** The reads this function reuses; a test hands in fakes. */
export interface FbaSendQtyDeps {
  resolveAtp: typeof resolveAtp
  openPlanUnits: typeof openPlanUnits
  openDraftLineUnits: typeof openDraftLineUnits
  markedShippedUnits: typeof markedShippedUnits
  sealedByLevel: typeof sealedByLevel
  loadLatestRowsForCohort: typeof loadLatestRowsForCohort
  defaultStockLocation: typeof defaultStockLocation
  /** FB-8: forecast, OOS days, FBA/FBM split and season for the SKUs (batched). */
  readSendDemandFacts: typeof readSendDemandFacts
  readFbaSkuFacts: typeof readFbaSkuFacts
}
const DEFAULT_DEPS: FbaSendQtyDeps = { resolveAtp, openPlanUnits, openDraftLineUnits, markedShippedUnits, sealedByLevel, loadLatestRowsForCohort, defaultStockLocation, readSendDemandFacts, readFbaSkuFacts }

const marketOf = (value: string | null | undefined): string => {
  const m = (value ?? '').trim().toUpperCase()
  if (m === '') return 'IT'
  if (!/^[A-Z]{2}$/.test(m)) throw new FbaSendQtyError('BAD_MARKET', `market must be a two-letter Amazon market code, not "${value}"`, 400)
  return m
}

/** Does a draft go to this pool? Its units are then taken off the need (also "Send 36 units", draft-from-need.service). */
export function draftInPool(poolMarkets: readonly string[]): (marketplaceId: string | null) => boolean {
  const ids = new Set(poolMarkets.map((m) => amazonMarketplaceId(m)))
  return (marketplaceId) => poolMarkets.length === 0 || (marketplaceId !== null && ids.has(marketplaceId))
}

/** Every FBA SKU's send quantity from one From warehouse, with every number behind it. */
export async function computeFbaSendQty(query: FbaSendQtyQuery, db: Db = prisma, deps: FbaSendQtyDeps = DEFAULT_DEPS): Promise<FbaSendQtyAnswer> {
  const market = marketOf(query.market)
  const now = query.now ?? new Date()

  // Settings, From, pool.
  const stored = await db.brandSettings.findFirst({
    select: { fbaDaysToAmazon: true, fbaSafetyDays: true, fbaTargetCoverDays: true, fbaKeepBackDays: true, fbaRounding: true, fbaPackMode: true },
  })
  const business = stored
    ? fbaSendSettingsOf({
        daysToAmazon: stored.fbaDaysToAmazon, safetyDays: stored.fbaSafetyDays, targetCoverDays: stored.fbaTargetCoverDays,
        keepBackDays: stored.fbaKeepBackDays, rounding: stored.fbaRounding, packMode: stored.fbaPackMode,
      })
    : { ...FBA_SEND_DEFAULTS }
  // Overrides go through the same check (the rule service refuses an invalid one before it is stored).
  const settings = query.settings ? fbaSendSettingsOf({ ...business, ...query.settings }) : business

  const askedFrom = (query.from ?? '').trim()
  const from = askedFrom
    ? await db.stockLocation.findFirst({ where: { code: askedFrom, type: 'WAREHOUSE', isActive: true }, select: { id: true, code: true } })
    : await deps.defaultStockLocation(db).catch(() => null)
  if (!from) {
    throw askedFrom
      ? new FbaSendQtyError('UNKNOWN_FROM', `no active warehouse with the code "${askedFrom}"`, 404)
      : new FbaSendQtyError('NO_FROM', 'no default warehouse: name the From warehouse (from=CODE)', 400)
  }

  const pools = await db.stockLocation.findMany({ where: { type: 'AMAZON_FBA', isActive: true }, select: { id: true, code: true, servesMarketplaces: true }, orderBy: { code: 'asc' } })
  const pool = pools.find((p) => p.servesMarketplaces.map((m) => m.toUpperCase()).includes(market)) ?? pools.find((p) => p.code === 'AMAZON-EU-FBA') ?? pools[0]
  if (!pool) throw new FbaSendQtyError('NO_FBA_POOL', 'this business has no Amazon FBA stock location', 404)
  const poolMarkets = pool.servesMarketplaces.map((m) => m.toUpperCase())
  const inPool = (code: string) => poolMarkets.length === 0 || poolMarkets.includes(code.toUpperCase())
  const ofPool = draftInPool(poolMarkets)

  // The FBA SKUs (fba-sku.ts, the supply status's own rule), also inside a list of ids. Parents are never sent.
  // A SKU the last stock read names is in Amazon's FBA report, so it is one too, with no FBA row of its own yet.
  const fbaSync = await readFbaSync(db)
  const productWhere: Prisma.ProductWhereInput = query.productIds
    ? { id: { in: [...query.productIds] }, deletedAt: null, isParent: false }
    : {
        deletedAt: null, isParent: false,
        OR: [...MAYBE_FBA_SKU.OR, { id: { in: Object.keys(fbaSync.notRead) } }],
      }
  const found = await db.product.findMany({
    where: productWhere,
    select: { id: true, sku: true, name: true, totalStock: true, fulfillmentMethod: true, fulfillmentChannel: true,
      images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
    },
    orderBy: [{ sku: 'asc' }, { id: 'asc' }],
    take: FBA_SEND_QTY_MAX_ROWS + 1,
  })
  const truncated = found.length > FBA_SEND_QTY_MAX_ROWS
  const asked = found.slice(0, FBA_SEND_QTY_MAX_ROWS)
  const [atp, fbaFacts] = await Promise.all([
    deps.resolveAtp({ products: asked.map((p) => ({ id: p.id, sku: p.sku, totalStock: p.totalStock })) }),
    deps.readFbaSkuFacts(db, asked.map((p) => p.id)),
  ])
  const products = asked.filter((p) => fbaSync.notRead[p.id] !== undefined || isFbaSku(fbaFacts.get(p.id), atp.get(p.id)?.fbaInbound ?? 0))
  const ids = products.map((p) => p.id)
  const skus = products.map((p) => p.sku)
  const since = new Date(now.getTime() - FBA_SPEED_WINDOW_DAYS * DAY_MS)
  const marketplaceId = amazonMarketplaceId(market)

  const [inPlans, drafts, shipped, sold, listings, levels, restock] = await Promise.all([
    deps.openPlanUnits(db, ids),
    deps.openDraftLineUnits(db, ids),
    deps.markedShippedUnits(db, ids),
    skus.length
      ? db.dailySalesAggregate.groupBy({ by: ['sku', 'channel', 'marketplace'], where: { sku: { in: skus }, day: { gte: since } }, _sum: { unitsSold: true } })
      : Promise.resolve([]),
    ids.length
      ? db.channelListing.findMany({ where: { productId: { in: ids }, channel: 'AMAZON', listingStatus: { not: 'ENDED' } }, select: { productId: true, marketplace: true, fulfillmentMethod: true } })
      : Promise.resolve([]),
    ids.length
      ? db.stockLevel.findMany({ where: { locationId: from.id, productId: { in: ids }, variationId: null }, select: { id: true, productId: true, quantity: true, reserved: true } })
      : Promise.resolve([]),
    deps.loadLatestRowsForCohort({ skus, marketplaceIds: [marketplaceId] }),
  ])
  const [sealed, demandFacts] = await Promise.all([
    deps.sealedByLevel(db, levels),
    deps.readSendDemandFacts({
      products: products.map((p) => ({ id: p.id, sku: p.sku })), poolLocationId: pool.id, poolMarkets, since,
      windowDays: FBA_SPEED_WINDOW_DAYS, coverTargetDays: fbaTargetDays(settings), now,
    }, db),
  ])

  // Speeds: Amazon units in the pool's markets; own channels = every channel but Amazon.
  const amazonUnits = new Map<string, number>()
  const amazonByMarket = new Map<string, Map<string, number>>()
  const ownUnits = new Map<string, number>()
  for (const r of sold as Array<{ sku: string; channel: string; marketplace: string; _sum: { unitsSold: number | null } }>) {
    const n = r._sum.unitsSold ?? 0
    if (r.channel.toUpperCase() === 'AMAZON') {
      if (inPool(r.marketplace)) {
        amazonUnits.set(r.sku, (amazonUnits.get(r.sku) ?? 0) + n)
        const byMarket = amazonByMarket.get(r.sku) ?? new Map<string, number>()
        const m = r.marketplace.toUpperCase()
        byMarket.set(m, (byMarket.get(m) ?? 0) + n)
        amazonByMarket.set(r.sku, byMarket)
      }
    } else {
      ownUnits.set(r.sku, (ownUnits.get(r.sku) ?? 0) + n)
    }
  }

  // Sold both FBA and FBM on Amazon (in the pool's markets): a listing's own method, else the product's.
  const methods = new Map<string, Set<string>>()
  const productById = new Map(products.map((p) => [p.id, p]))
  for (const l of listings) {
    if (!inPool(l.marketplace)) continue
    const p = productById.get(l.productId)
    const method = l.fulfillmentMethod ?? p?.fulfillmentMethod ?? p?.fulfillmentChannel ?? null
    if (!method) continue
    methods.set(l.productId, (methods.get(l.productId) ?? new Set()).add(method))
  }
  const levelOf = new Map(levels.map((l) => [l.productId, l]))

  const rows: FbaSendQtyRow[] = products.map((p) => {
    const a = atp.get(p.id)
    const fbaAvailable = (a?.byLocation ?? []).filter((r) => r.locationId === pool.id).reduce((n, r) => n + Math.max(0, r.available), 0)
    const fromRow = (a?.byLocation ?? []).find((r) => r.locationId === from.id)
    const level = levelOf.get(p.id)
    const fromAvailable = Math.max(0, fromRow?.available ?? (level ? level.quantity - level.reserved : 0))
    const freeSealed = level ? caseSplit({ quantity: level.quantity, reserved: level.reserved, cases: sealed.get(level.id) ?? [] }).freeSealed : []
    const draftList = drafts.get(p.id) ?? []
    const inDrafts = draftList.filter((d) => ofPool(d.marketplaceId)).reduce((n, d) => n + d.units, 0)
    const inOpenDraftsFromHere = draftList.filter((d) => d.sourceLocationId === from.id).reduce((n, d) => n + d.units, 0)
    const speed = (amazonUnits.get(p.sku) ?? 0) / FBA_SPEED_WINDOW_DAYS
    const demand = sendDemandBasis({
      productId: p.id, sku: p.sku, trailingByMarket: amazonByMarket.get(p.sku) ?? new Map(), facts: demandFacts,
      windowDays: FBA_SPEED_WINDOW_DAYS, coverTargetDays: fbaTargetDays(settings), now,
    })
    const ownChannelsPerDay = (ownUnits.get(p.sku) ?? 0) / FBA_SPEED_WINDOW_DAYS
    const m = methods.get(p.id)
    const amazonInTransit = a?.fbaInbound ?? 0
    const markedShipped = shipped.get(p.id) ?? 0

    const result = fbaSendQty({
      fbaAvailable, amazonInTransit, amazonInTransitStale: a?.fbaInboundStale ?? false, amazonNotRead: fbaSync.notRead[p.id] ?? null, markedShipped,
      inOpenPlans: inPlans.get(p.id) ?? 0, inDrafts, speed, ownChannelsPerDay, fromAvailable, inOpenDraftsFromHere,
      freeSealed, soldFbaAndFbm: !!m && m.has('FBA') && m.has('FBM'), settings, demand,
    })
    const says = restock.get(`${p.sku}:${marketplaceId}`)
    return {
      ...result,
      basis: demand,
      productId: p.id, sku: p.sku, name: p.name ?? null, thumbnailUrl: p.images[0]?.url ?? null, amazonInTransit, markedShipped,
      amazonSays: says
        ? { qty: says.recommendedReplenishmentQty, market, daysOfSupply: says.daysOfSupply == null ? null : Number(says.daysOfSupply), asOf: says.asOf.toISOString() }
        : null,
      sendQty: result.ours ? result.ours.units : null,
      fromAvailable, fromFreeSealed: freeSealed.filter((c) => c.cases > 0), inOpenDraftsFromHere, ownChannelsPerDay,
    }
  })

  return {
    from: { id: from.id, code: from.code }, market,
    pool: { locationId: pool.id, code: pool.code, markets: poolMarkets },
    settings, settingsSource: stored ? 'BUSINESS' : 'DEFAULTS', speedWindowDays: FBA_SPEED_WINDOW_DAYS,
    generatedAt: now.toISOString(), fbaSync, truncated, rows,
  }
}
