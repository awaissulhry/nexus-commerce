/**
 * FBA v3 FB-3 — ONE supply status per SKU for every page (Stock, Inbound, Replenishment, Outbound › FBA). The ladder,
 * the words and the next step live in @nexus/shared/supply-status; this file gathers the numbers. It REUSES, never
 * re-derives:
 *  - OWN lane (the buying lane) = Replenishment's suggestion with the canonical inputs (computeReplenishmentSuggestions,
 *    CANONICAL_SUGGESTION_PARAMS): speed, lead time, effective stock, reorder point, days of stock left, open inbound
 *    and open POs. Its cover is Replenishment's days of stock left (all our supply + what lands within the lead time,
 *    over all sales), so a level here and a tier on Replenishment never disagree. Sellable = available at our
 *    warehouses (WAREHOUSE locations): 0 there is Out.
 *  - FBA lane = the FBA send quantity read (computeFbaSendQty, the one behind GET /fulfillment/replenishment/fba):
 *    Amazon's available as stored, FBA cover, the send lead L and L + SD, plans, drafts, in transit, our send quantity.
 *    The units to send follow the FBA rule that owns the SKU when it has its own numbers (sendUnderRule), so "Send n"
 *    here is the n the rule proposes; the level keeps the business's lead times.
 *    Judged only for an FBA SKU (replenishment/fba-sku.ts: also one that has run out at Amazon). FB-3e: the lane names the pool it
 *    judges (`pool`) and lists, as facts only, the available units at the business's OTHER active AMAZON_FBA pools
 *    (`otherPools`, one batched StockLevel read; they never change the level, the rule or the next step).
 * Read only: nothing is written, sent or queued; never an Amazon FBA quantity. Workspace: every read goes through the
 * business's client (db.js), so another business's rows are never seen.
 * Kill switch: NEXUS_DISABLE_SUPPLY_STATUS=1 (the routes answer 503; FB-4 reuses it).
 */
import {
  combineLanes, familyWorst, isAtRisk, supplyLevel, supplyNext, supplySeverity, SUPPLY_LEVELS, SUPPLY_PAGES,
  type SupplyFamilySummary, type SupplyLaneStatus, type SupplyLevel, type SupplyListRow, type SupplyOtherPool, type SupplyPage, type SupplyPipeline, type SupplyPoolRef,
  type SupplyRowIdentity, type SupplyStatus, type SupplyWhich,
} from '@nexus/shared/supply-status'
import type { FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { sendUnderRule } from '../fba-automation/rule-shape.js'
import { computeFbaSendQty, FbaSendQtyError, FBA_SEND_QTY_MAX_ROWS, readFbaSync, type FbaSendQtyRow, type FbaSyncStatus } from '../replenishment/fba-send-qty.service.js'
import { heldDismissals, type DismissalHold } from '../replenishment-recommendation.service.js'
import { isFbaSku, readFbaSkuFacts } from '../replenishment/fba-sku.js'
import { CANONICAL_SUGGESTION_PARAMS, computeReplenishmentSuggestions } from '../replenishment/suggestions.service.js'
import { brandOf } from '../stock/variant-words.js'

export const SUPPLY_KILL_ENV = 'NEXUS_DISABLE_SUPPLY_STATUS'
/** True when the supply status is switched off (the routes answer 503). */
export const supplyStatusDisabled = (): boolean => process.env[SUPPLY_KILL_ENV] === '1'
export const SUPPLY_DISABLED_WORDS = 'The supply status is switched off on this server (NEXUS_DISABLE_SUPPLY_STATUS=1). Nothing was read or changed.'

export class SupplyStatusError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'NOT_JUDGED' | 'BAD_QUERY' | 'DISABLED', message: string, readonly status: number) {
    super(message)
    this.name = 'SupplyStatusError'
  }
}

/** A read that failed while the rest was still answered. */
export interface SupplyWarning { source: string; message: string }

type Suggestion = Awaited<ReturnType<typeof computeReplenishmentSuggestions>>['suggestions'][number]

/** The reads this service reuses; a test hands in fakes. */
export interface SupplyStatusDeps {
  computeReplenishmentSuggestions: typeof computeReplenishmentSuggestions
  computeFbaSendQty: typeof computeFbaSendQty
  /** The order suggestions a person dismissed (only the next step reads them, never a level). */
  heldDismissals?: typeof heldDismissals
}
const DEFAULT_DEPS: SupplyStatusDeps = { computeReplenishmentSuggestions, computeFbaSendQty, heldDismissals }

export interface SupplyStatusRead {
  statuses: SupplyStatus[]
  /** Products that sell from another business's shared pool: not ours to reorder, not judged here. */
  pooled: Set<string>
  /** Each judged SKU's parent product (a family's size), null for a single. */
  parentOf: Map<string, string | null>
  /** Each judged SKU's photo and family, from the same suggestion (no extra query). */
  identityOf: Map<string, SupplyRowIdentity>
  /** The latest Amazon FBA stock read; null when the FBA read did not run. */
  fbaRead: FbaSyncStatus | null
  /** The Amazon numbers could not be read now: no SKU has an Amazon lane. Not set when the business has no FBA pool. */
  fbaFailed: boolean
  warnings: SupplyWarning[]
  generatedAt: string
}

const DAY_MS = 86_400_000
const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : new Date(d).toISOString())
/** A pool's one market (the market judged when it serves it), else null for a pool of several or none. */
const poolMarket = (markets: readonly string[], judged?: string): string | null => {
  const up = markets.map((m) => m.toUpperCase())
  if (judged && up.includes(judged.toUpperCase())) return judged.toUpperCase()
  return up.length === 1 ? up[0] : null
}

/**
 * FB-3e — available units (StockLevel.available, variationId null, like the send quantity read) of these products at
 * every active AMAZON_FBA pool but `judgedPoolId`: units > 0 only, most first (then code). ONE query.
 */
export async function readOtherFbaPools(productIds: readonly string[], judgedPoolId: string): Promise<Map<string, SupplyOtherPool[]>> {
  const out = new Map<string, SupplyOtherPool[]>()
  if (productIds.length === 0) return out
  const levels = await prisma.stockLevel.findMany({
    where: {
      productId: { in: [...productIds] }, variationId: null, available: { gt: 0 },
      location: { type: 'AMAZON_FBA', isActive: true, id: { not: judgedPoolId } },
    },
    select: { productId: true, available: true, location: { select: { code: true, servesMarketplaces: true } } },
  })
  for (const l of levels) {
    const list = out.get(l.productId) ?? []
    const at = list.find((p) => p.code === l.location.code)
    if (at) at.units += l.available
    else list.push({ code: l.location.code, market: poolMarket(l.location.servesMarketplaces), units: l.available })
    out.set(l.productId, list)
  }
  for (const list of out.values()) list.sort((a, b) => b.units - a.units || a.code.localeCompare(b.code))
  return out
}

/**
 * Every judged SKU's status (or only `productIds` and the sizes of `parentIds`), with the reads that failed named in
 * `warnings`.
 */
export async function readSupplyStatuses(
  opts: { productIds?: readonly string[] | null; parentIds?: readonly string[] | null; now?: Date } = {},
  deps: SupplyStatusDeps = DEFAULT_DEPS,
): Promise<SupplyStatusRead> {
  const now = opts.now ?? new Date()
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  const warnings: SupplyWarning[] = []

  const wanted = opts.productIds ? new Set(opts.productIds) : null
  const parents = opts.parentIds ? new Set(opts.parentIds) : null
  // Some SKUs asked: only they are worked out (it was every SKU of the business each time, also for the one of a window).
  const { suggestions, pooledHere } = await deps.computeReplenishmentSuggestions({ ...CANONICAL_SUGGESTION_PARAMS }, wanted || parents ? { productIds: opts.productIds, parentIds: opts.parentIds } : null)
  const rows = wanted || parents
    ? suggestions.filter((s) => wanted?.has(s.productId) || (s.parentId != null && parents?.has(s.parentId)))
    : suggestions

  // FBA lane — the send quantity read, for FBA SKUs only, in chunks of its row cap.
  const fbaRows = new Map<string, FbaSendQtyRow>()
  let fbaRead: FbaSyncStatus | null = null
  let fbaFailed = false
  let lead = { daysToAmazon: 0, safetyDays: 0 }
  let business: FbaSendSettings | null = null
  let judgedMarket = 'IT'
  let judged: (SupplyPoolRef & { locationId: string }) | null = null
  try {
    const [fbaFacts, { notRead }] = await Promise.all([readFbaSkuFacts(prisma, rows.map((s) => s.productId)), readFbaSync()])
    // A SKU the last stock read names is in Amazon's FBA report (as computeFbaSendQty lists it).
    const fbaIds = rows.filter((s) => notRead[s.productId] !== undefined || isFbaSku(fbaFacts.get(s.productId), s.fbaInbound ?? 0)).map((s) => s.productId)
    for (let i = 0; i < fbaIds.length; i += FBA_SEND_QTY_MAX_ROWS) {
      const answer = await deps.computeFbaSendQty({ productIds: fbaIds.slice(i, i + FBA_SEND_QTY_MAX_ROWS), now })
      fbaRead = answer.fbaSync
      lead = { daysToAmazon: answer.settings.daysToAmazon, safetyDays: answer.settings.safetyDays }
      business = answer.settings
      judgedMarket = answer.market
      judged = { locationId: answer.pool.locationId, code: answer.pool.code, market: poolMarket(answer.pool.markets, answer.market) }
      for (const r of answer.rows) fbaRows.set(r.productId, r)
    }
  } catch (err) {
    fbaRows.clear()
    fbaRead = null
    judged = null
    fbaFailed = !(err instanceof FbaSendQtyError && err.code === 'NO_FBA_POOL')
    warnings.push({ source: 'fba', message: err instanceof FbaSendQtyError ? err.message : `Amazon FBA numbers could not be read: ${err instanceof Error ? err.message : String(err)}` })
  }

  // The units to send under the rule that owns each SKU (only when a rule has its own numbers).
  const ruled = new Map<string, { sendQty: number | null; need: number; limitedBy: FbaSendQtyRow['limitedBy'] }>()
  if (fbaRows.size > 0 && business) {
    try {
      const rules = await prisma.fbaAutomationRule.findMany({
        where: { deletedAt: null, market: judgedMarket },
        select: { id: true, name: true, level: true, scope: true, market: true, brands: true, productTypes: true, productIds: true, createdAt: true, overrides: true },
      })
      if (rules.some((r) => r.overrides !== null)) {
        const facts = await prisma.product.findMany({ where: { id: { in: [...fbaRows.keys()] } }, select: { id: true, brand: true, productType: true, parentId: true } })
        const factOf = new Map(facts.map((p) => [p.id, p]))
        for (const r of fbaRows.values()) {
          const own = sendUnderRule(r, business, rules, factOf.get(r.productId))
          if (own) ruled.set(r.productId, { sendQty: own.ours?.units ?? null, need: own.need, limitedBy: own.limitedBy })
        }
      }
    } catch (err) {
      warnings.push({ source: 'fba-rules', message: `The FBA rules could not be read, so the units to send use the business's numbers: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  // FB-3e — the other Amazon pools' units (facts beside the judged pool; never part of the level).
  let otherPools = new Map<string, SupplyOtherPool[]>()
  if (judged && fbaRows.size > 0) {
    try {
      otherPools = await readOtherFbaPools([...fbaRows.keys()], judged.locationId)
    } catch (err) {
      warnings.push({ source: 'fba-pools', message: `The other Amazon FBA pools could not be read: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  // The unit fallback's low line, and which PO dates the supplier confirmed.
  const noSpeedIds = rows.filter((s) => !(s.velocity > 0)).map((s) => s.productId)
  const lowLines = new Map<string, number>()
  if (noSpeedIds.length > 0) {
    for (const p of await prisma.product.findMany({ where: { id: { in: noSpeedIds } }, select: { id: true, lowStockThreshold: true } })) lowLines.set(p.id, p.lowStockThreshold)
  }
  const poIds = [...new Set(rows.flatMap((s) => (s.openPurchaseOrders ?? []).map((po) => po.purchaseOrderId)))]
  const confirmed = new Set<string>()
  if (poIds.length > 0) {
    for (const po of await prisma.purchaseOrder.findMany({ where: { id: { in: poIds }, supplierConfirmedDeliveryDate: { not: null } }, select: { id: true } })) confirmed.add(po.id)
  }

  let dismissals = new Map<string, DismissalHold>()
  try {
    dismissals = await deps.heldDismissals?.(rows.map((s) => ({ productId: s.productId, urgency: s.urgency })), now) ?? dismissals
  } catch (err) {
    warnings.push({ source: 'dismissals', message: `The dismissed suggestions could not be read: ${err instanceof Error ? err.message : String(err)}` })
  }

  const statuses = rows.map((s): SupplyStatus => {
    const ownUnits = (s.byLocation ?? []).filter((r) => r.locationType === 'WAREHOUSE').reduce((n, r) => n + r.available, 0)
    const ownVerdict = supplyLevel({
      sellable: ownUnits, coverDays: s.velocity > 0 ? s.daysOfStockLeft : null, leadTimeDays: s.leadTimeDays,
      stock: s.effectiveStock, reorderPoint: s.velocity > 0 ? s.reorderPoint : null, lowLine: lowLines.get(s.productId) ?? null,
    })
    const own: SupplyLaneStatus = { lane: 'OWN', ...ownVerdict, units: ownUnits, coverDays: s.velocity > 0 ? s.daysOfStockLeft : null, leadTimeDays: s.leadTimeDays, speed: s.velocity }

    const f = fbaRows.get(s.productId)
    // The last Amazon read gave no number to trust: no Amazon lane, so no level comes from it.
    const fbaNotRead = f?.skip?.code === 'AMAZON_NOT_READ' ? f.skip.words : null
    const fba: SupplyLaneStatus | null = f && !fbaNotRead
      ? {
          lane: 'FBA',
          ...supplyLevel({ sellable: f.fbaAvailable, coverDays: f.fbaCover, leadTimeDays: lead.daysToAmazon, reorderCoverDays: lead.daysToAmazon + lead.safetyDays, lowLine: lowLines.get(s.productId) ?? null }),
          units: f.fbaAvailable, coverDays: f.fbaCover, leadTimeDays: lead.daysToAmazon, speed: f.speed,
          ...(judged ? { pool: { code: judged.code, market: judged.market } } : {}),
          otherPools: otherPools.get(s.productId) ?? [],
        }
      : null
    const combined = combineLanes(own, fba)

    // Pipeline: the first open inbound that counts as supply (earliest ETA; no date last), the first PO.
    const inbound = (s.openShipments ?? []).filter((x) => x.countsAsSupply && x.remainingUnits > 0)
      .sort((a, b) => (a.expectedAt ? new Date(a.expectedAt).getTime() : Infinity) - (b.expectedAt ? new Date(b.expectedAt).getTime() : Infinity))
    const ib = inbound[0]
    // Late from the day after its ETA day (UTC days).
    const ibLateDays = ib?.expectedAt ? Math.floor((today.getTime() - new Date(new Date(ib.expectedAt).setUTCHours(0, 0, 0, 0)).getTime()) / DAY_MS) : 0
    const pos = (s.openPurchaseOrders ?? []).filter((po) => po.remainingUnits > 0)
    const byEta = (a: { expectedAt: Date | null }, b: { expectedAt: Date | null }) =>
      (a.expectedAt ? new Date(a.expectedAt).getTime() : Infinity) - (b.expectedAt ? new Date(b.expectedAt).getTime() : Infinity)
    // No order on its way: the draft that holds the units (order-gap.ts), before one that nobody can send.
    const drafts = pos.filter((po) => !po.countsAsSupply)
    const firstPo = pos.filter((po) => po.countsAsSupply).sort(byEta)[0]
      ?? drafts.find((po) => po.purchaseOrderId === s.orderGap?.draft?.poId) ?? drafts[0] ?? null
    const send = f ? ruled.get(s.productId) ?? f : null
    const capped = !!f && !!send && !f.skip && send.need > 0 && send.limitedBy === 'WAREHOUSE'
    const pipeline: SupplyPipeline = {
      po: {
        onOrderUnits: s.totalOnOrder ?? 0,
        draftUnits: s.draftOnOrder ?? 0,
        first: firstPo
          ? {
              poId: firstPo.purchaseOrderId, poNumber: firstPo.poNumber, status: firstPo.status, eta: iso(firstPo.expectedAt),
              etaSource: firstPo.expectedAt ? (confirmed.has(firstPo.purchaseOrderId) ? 'SUPPLIER_CONFIRMED' : 'PO_DATE') : null,
              draft: !firstPo.countsAsSupply,
            }
          : null,
      },
      inbound: {
        units: inbound.reduce((n, x) => n + x.remainingUnits, 0),
        first: ib ? { shipmentId: ib.shipmentId, reference: ib.reference, eta: iso(ib.expectedAt), late: ibLateDays > 0, lateDays: Math.max(0, ibLateDays) } : null,
      },
      fba: {
        inPlans: f?.inOpenPlans ?? 0, inDrafts: f?.inDrafts ?? 0, inTransit: f?.fbaInTransit ?? (s.fbaInbound ?? 0),
        sendQty: send ? send.sendQty : null, capReason: capped ? 'OWN_STOCK' : null,
      },
    }
    const where = { which: combined.which, own, fba, ...(fbaNotRead ? { fbaNotRead } : {}) }
    return {
      productId: s.productId, sku: s.sku, name: s.name ?? null,
      level: combined.level, rule: combined.rule, where,
      coverDays: { own: own.coverDays, fba: fba?.coverDays ?? null },
      next: supplyNext({ productId: s.productId, sku: s.sku, level: combined.level, where, pipeline, reorderQuantity: s.needsReorder ? s.reorderQuantity : 0, orderGap: s.orderGap ?? null, dismissedUntil: dismissals.get(s.productId)?.until ?? null }),
      pipeline,
      // Ads changes for stock live in the advertising context (private models, check-context-boundary): not read here.
      ads: null,
    }
  })

  const parentOf = new Map(rows.map((s) => [s.productId, (s.parentId as string | null | undefined) ?? null]))
  const identityOf = new Map(rows.map((s): [string, SupplyRowIdentity] => [s.productId, {
    thumbnailUrl: s.thumbnailUrl ?? null,
    parent: s.parentId ? { id: s.parentId, sku: s.parentSku ?? null, name: s.parentName ?? null, thumbnailUrl: s.parentThumbnailUrl ?? null } : null,
  }]))
  return { statuses, pooled: pooledHere?.ids ?? new Set(), parentOf, identityOf, fbaRead, fbaFailed, warnings, generatedAt: now.toISOString() }
}

/* ── the numbers in the menu (GET /fulfillment/supply/badges) ───────────────────────────────────── */

export interface SupplyBadgeCounts {
  /** At-risk SKUs (Out, Critical, Low) per page of their next step, and the Out ones among them: the list's own two counts. */
  countsByPage: Record<SupplyPage, number>
  outByPage: Record<SupplyPage, number>
}
/** So many SKUs without a stored level are worked out one by one; more (a business before its first night) = the whole read. */
const UNSEEN_MAX = 200
/** ... which is then kept this long, for every tab of the business. */
const WHOLE_KEPT_MS = 5 * 60_000
const wholeKept = new WorkspaceCache<'counts', { until: number; read: Promise<SupplyBadgeCounts> }>(1)

async function wholeCounts(): Promise<SupplyBadgeCounts> {
  const kept = wholeKept.get('counts')
  if (kept && kept.until > Date.now()) return kept.read
  const mine = { until: Date.now() + WHOLE_KEPT_MS, read: listSupplyStatuses({ pageSize: 1 }).then(({ countsByPage, outByPage }) => ({ countsByPage, outByPage })) }
  wholeKept.set('counts', mine)
  mine.read.catch(() => { if (wholeKept.get('counts') === mine) wholeKept.delete('counts') })
  return mine.read
}

/**
 * The menu asks this each minute in every open tab, so it does not work the shop out: it counts `SupplyStatusLast`, the level and
 * page every SKU was last checked with (supply-change.service.ts: some seconds after each stock, inbound and Amazon change, and
 * all of them each night). Worked out for themselves are only the SKUs nobody checked yet and those with a dismissed suggestion,
 * which may wait on no page. What changes without a check (a reorder setting, a day that passes) shows after the night.
 */
export async function supplyBadgeCounts(now = new Date()): Promise<SupplyBadgeCounts> {
  const judged = { isParent: false, deletedAt: null, status: { not: 'INACTIVE' }, stockPoolLinks: { none: { status: 'active' } } } satisfies Prisma.ProductWhereInput
  const [unseen, rows] = await Promise.all([
    prisma.product.findMany({ where: { ...judged, supplyStatusLast: { none: {} } }, select: { id: true }, take: UNSEEN_MAX + 1 }),
    prisma.supplyStatusLast.findMany({ where: { level: { in: SUPPLY_LEVELS.filter(isAtRisk) }, nextPage: { not: null }, product: judged }, select: { productId: true, level: true, nextPage: true } }),
  ])
  if (unseen.length > UNSEEN_MAX) return wholeCounts()
  const dismissed = await heldDismissals(rows.map((r) => ({ productId: r.productId, urgency: 'LOW' as const })), now)
  const ask = [...unseen.map((p) => p.id), ...dismissed.keys()]
  const fresh = ask.length ? (await readSupplyStatuses({ productIds: ask, now })).statuses : []

  const none = () => Object.fromEntries(SUPPLY_PAGES.map((p) => [p, 0])) as Record<SupplyPage, number>
  const countsByPage = none(), outByPage = none()
  const add = (page: string, level: string) => {
    if (!(page in countsByPage)) return
    countsByPage[page as SupplyPage] += 1
    if (level === 'OUT') outByPage[page as SupplyPage] += 1
  }
  for (const r of rows) if (!dismissed.has(r.productId)) add(r.nextPage!, r.level)
  for (const s of fresh) if (isAtRisk(s.level) && s.next.page && !s.next.dismissedUntil) add(s.next.page, s.level)
  return { countsByPage, outByPage }
}

/* ── the list (GET /fulfillment/supply) ───────────────────────────────────────────────────────── */

export const SUPPLY_SORTS = ['level', 'sku', 'cover'] as const
export type SupplySort = (typeof SUPPLY_SORTS)[number]
export const SUPPLY_PAGE_SIZE_DEFAULT = 50
export const SUPPLY_PAGE_SIZE_MAX = 200
/** `parentIds` holds at most this many families. */
export const SUPPLY_PARENT_IDS_MAX = 200
/** `idsOnly=1` answers at most this many ids (`capped: true` beyond). */
export const SUPPLY_IDS_ONLY_MAX = 5_000

export interface SupplyListQuery {
  level?: string | null
  where?: string | null
  q?: string | null
  ids?: string | null
  page?: string | number | null
  pageSize?: string | number | null
  sort?: string | null
  /** Comma list of parent products (≤ 200): adds `families`, one entry per parent, judged by its worst size. */
  parentIds?: string | null
  /** `1`: answer only the ids that match (≤ 5,000), no row bodies. */
  idsOnly?: string | number | boolean | null
  /** Comma list of pages (replenishment, inbound, stock, outbound): only the SKUs at risk whose next step is there. */
  actsIn?: string | null
  /** One brand, or several (`brand=A&brand=B`: a name may hold a comma). '' = the SKUs without a brand. */
  brand?: string | string[] | null
  /** `1`: also `brands`, for the brand filter. */
  brands?: string | null
}

/** One family of `parentIds`: its worst size, its judged sizes per level. */
export interface SupplyFamily extends SupplyFamilySummary {
  parentId: string
}

export interface SupplyListAnswer {
  rows: SupplyListRow[]
  total: number
  page: number
  pageSize: number
  sort: SupplySort
  /** Rows per level after every filter but `level` (the ladder bar). */
  counts: Record<SupplyLevel, number>
  /** At-risk rows per page that acts (the desk's cards), same filters as `counts` but for `actsIn`. */
  countsByPage: Record<SupplyPage, number>
  /** FB-3c (X17) — of `countsByPage`, the Out rows per page (a rail badge turns red when > 0). */
  outByPage: Record<SupplyPage, number>
  /** At-risk rows (Out · Critical · Low) per Where after every filter but `where` and `level`: the desk's Where chips
   *  from this one read (before: one extra read per lane). */
  countsByWhere: Record<SupplyWhich, number>
  /** Only with `brands=1`: the brands of the SKUs at risk after the text filter, A to Z; '' (no brand) last. */
  brands?: Array<{ name: string; count: number }>
  fbaRead: FbaSyncStatus | null
  warnings: SupplyWarning[]
  generatedAt: string
  /** Only with `parentIds`: one entry per parent asked for, in the order asked. */
  families?: SupplyFamily[]
}

/** GET /fulfillment/supply?idsOnly=1 — the ids that match the filters, sorted, no row bodies. */
export interface SupplyIdsAnswer {
  ids: string[]
  /** Every id that matches (also beyond the cap). */
  total: number
  /** More than SUPPLY_IDS_ONLY_MAX ids matched: `ids` holds the first ones in the sort order. */
  capped: boolean
  counts: Record<SupplyLevel, number>
  warnings: SupplyWarning[]
  generatedAt: string
  /** Only with `parentIds`. */
  families?: SupplyFamily[]
}

const list = (v: string | null | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const intOf = (v: unknown, fallback: number) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/** Parse and check the list query (400 BAD_QUERY on a word it does not know). */
export function parseSupplyListQuery(q: SupplyListQuery) {
  const levels = list(q.level).map((l) => l.toUpperCase())
  const bad = levels.find((l) => !(SUPPLY_LEVELS as readonly string[]).includes(l))
  if (bad) throw new SupplyStatusError('BAD_QUERY', `level must be ${SUPPLY_LEVELS.join(', ')} (comma separated), not "${bad}"`, 400)
  const where = (q.where ?? '').trim().toUpperCase()
  if (where && !['OWN', 'FBA', 'BOTH'].includes(where)) throw new SupplyStatusError('BAD_QUERY', `where must be OWN, FBA or BOTH, not "${q.where}"`, 400)
  const sort = (q.sort ?? 'level').trim().toLowerCase()
  if (!(SUPPLY_SORTS as readonly string[]).includes(sort)) throw new SupplyStatusError('BAD_QUERY', `sort must be ${SUPPLY_SORTS.join(', ')}, not "${q.sort}"`, 400)
  const ids = list(q.ids)
  if (ids.length > SUPPLY_PAGE_SIZE_MAX) throw new SupplyStatusError('BAD_QUERY', `ids holds at most ${SUPPLY_PAGE_SIZE_MAX} products`, 400)
  const parentIds = [...new Set(list(q.parentIds))]
  if (parentIds.length > SUPPLY_PARENT_IDS_MAX) throw new SupplyStatusError('BAD_QUERY', `parentIds holds at most ${SUPPLY_PARENT_IDS_MAX} products`, 400)
  const idsOnlyWord = String(q.idsOnly ?? '').trim().toLowerCase()
  if (idsOnlyWord && !['1', '0', 'true', 'false'].includes(idsOnlyWord)) throw new SupplyStatusError('BAD_QUERY', `idsOnly must be 1 or 0, not "${q.idsOnly}"`, 400)
  const actsIn = list(q.actsIn).map((p) => p.toLowerCase())
  const badPage = actsIn.find((p) => !(SUPPLY_PAGES as readonly string[]).includes(p))
  if (badPage) throw new SupplyStatusError('BAD_QUERY', `actsIn must be ${SUPPLY_PAGES.join(', ')} (comma separated), not "${badPage}"`, 400)
  return {
    actsIn: actsIn as SupplyPage[], brands: q.brand == null ? [] : [q.brand].flat().map((b) => String(b).trim()), withBrands: q.brands === '1',
    levels: levels as SupplyLevel[], where: (where || null) as SupplyWhich | null, text: (q.q ?? '').trim().toLowerCase(), ids,
    parentIds, idsOnly: idsOnlyWord === '1' || idsOnlyWord === 'true',
    page: intOf(q.page, 1), pageSize: Math.min(SUPPLY_PAGE_SIZE_MAX, intOf(q.pageSize, SUPPLY_PAGE_SIZE_DEFAULT)), sort: sort as SupplySort,
  }
}

/** The page that takes the next step of a SKU at risk; null: no risk, or somebody dismissed it, so nothing waits there. */
const actsInOf = (s: SupplyStatus): SupplyPage | null => (isAtRisk(s.level) && !s.next.dismissedUntil ? s.next.page : null)

/** Each SKU's brand, its own or its product's ('' = none). */
async function readBrands(productIds: string[]): Promise<Map<string, string>> {
  const rows = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, brand: true, parent: { select: { brand: true } } } })
  return new Map(rows.map((p) => [p.id, brandOf(p, p.parent) ?? '']))
}

const coverKey = (s: SupplyStatus) => Math.min(s.coverDays.own ?? Infinity, s.coverDays.fba ?? Infinity)
const SORTERS: Record<SupplySort, (a: SupplyStatus, b: SupplyStatus) => number> = {
  level: (a, b) => supplySeverity(a.level) - supplySeverity(b.level) || coverKey(a) - coverKey(b) || a.sku.localeCompare(b.sku),
  cover: (a, b) => coverKey(a) - coverKey(b) || a.sku.localeCompare(b.sku),
  sku: (a, b) => a.sku.localeCompare(b.sku),
}

/** The brands of the SKUs at risk, A to Z, '' (no brand) last. */
function brandChoices(rows: readonly SupplyStatus[], brand: (s: SupplyStatus) => string): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>()
  for (const s of rows) if (isAtRisk(s.level)) counts.set(brand(s), (counts.get(brand(s)) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name))
}

/**
 * The families asked for, from the one read: each parent's judged sizes (every size, whatever the list filters; a family
 * is judged by all its sizes). A parent with no judged size answers `level: null`, `sizes: 0`.
 */
function familiesOf(read: SupplyStatusRead, parentIds: readonly string[]): SupplyFamily[] {
  const byParent = new Map<string, SupplyStatus[]>(parentIds.map((id) => [id, []]))
  for (const s of read.statuses) {
    const parent = read.parentOf.get(s.productId)
    if (parent != null) byParent.get(parent)?.push(s)
  }
  return parentIds.map((parentId) => ({ parentId, ...familyWorst(byParent.get(parentId) ?? []) }))
}

/**
 * GET /fulfillment/supply — filtered, sorted, paged; counts per level for the ladder bar. With `parentIds` the read
 * covers `ids` and those families' sizes (only the sizes when `ids` is empty) and adds `families`; with `idsOnly=1` it
 * answers the matching ids only (SupplyIdsAnswer). Either way ONE computation per request.
 */
export async function listSupplyStatuses(query: SupplyListQuery & { idsOnly: '1' | 1 | true }, opts?: { now?: Date }, deps?: SupplyStatusDeps): Promise<SupplyIdsAnswer>
export async function listSupplyStatuses(query: SupplyListQuery & { idsOnly?: '0' | 0 | false | null }, opts?: { now?: Date }, deps?: SupplyStatusDeps): Promise<SupplyListAnswer>
export async function listSupplyStatuses(query: SupplyListQuery, opts?: { now?: Date }, deps?: SupplyStatusDeps): Promise<SupplyListAnswer | SupplyIdsAnswer>
export async function listSupplyStatuses(query: SupplyListQuery, opts: { now?: Date } = {}, deps: SupplyStatusDeps = DEFAULT_DEPS): Promise<SupplyListAnswer | SupplyIdsAnswer> {
  const q = parseSupplyListQuery(query)
  const scoped = q.ids.length > 0 || q.parentIds.length > 0
  const read = await readSupplyStatuses({
    productIds: scoped ? q.ids : null, parentIds: q.parentIds.length ? q.parentIds : null, now: opts.now,
  }, deps)
  const families = q.parentIds.length ? { families: familiesOf(read, q.parentIds) } : {}
  const texted = read.statuses.filter((s) => !q.text || s.sku.toLowerCase().includes(q.text) || (s.name ?? '').toLowerCase().includes(q.text))
  // The brands are read only for the page that asks for them.
  const brandOfSku = q.withBrands || q.brands.length ? await readBrands(texted.map((s) => s.productId)) : null
  const brand = (s: SupplyStatus) => brandOfSku?.get(s.productId) ?? ''
  const branded = q.brands.length ? texted.filter((s) => q.brands.includes(brand(s))) : texted
  const acts = (s: SupplyStatus) => { const page = actsInOf(s); return !q.actsIn.length || (page !== null && q.actsIn.includes(page)) }
  const lane = (s: SupplyStatus) => !q.where || s.where.which === q.where
  const countsByWhere: Record<SupplyWhich, number> = { OWN: 0, FBA: 0, BOTH: 0 }
  for (const s of branded) if (isAtRisk(s.level) && acts(s)) countsByWhere[s.where.which] += 1
  const inLane = branded.filter(lane)
  const base = inLane.filter(acts)
  const counts = Object.fromEntries(SUPPLY_LEVELS.map((l) => [l, 0])) as Record<SupplyLevel, number>
  const countsByPage = Object.fromEntries(SUPPLY_PAGES.map((p) => [p, 0])) as Record<SupplyPage, number>
  const outByPage = Object.fromEntries(SUPPLY_PAGES.map((p) => [p, 0])) as Record<SupplyPage, number>
  for (const s of base) counts[s.level] += 1
  // A dismissed suggestion keeps its level (`counts`), but nothing waits on a page.
  for (const s of inLane) {
    const page = actsInOf(s)
    if (!page) continue
    countsByPage[page] += 1
    if (s.level === 'OUT') outByPage[page] += 1
  }
  const filtered = q.levels.length ? base.filter((s) => q.levels.includes(s.level)) : base
  filtered.sort(SORTERS[q.sort])
  if (q.idsOnly) {
    return {
      ids: filtered.slice(0, SUPPLY_IDS_ONLY_MAX).map((s) => s.productId), total: filtered.length, capped: filtered.length > SUPPLY_IDS_ONLY_MAX,
      counts, warnings: read.warnings, generatedAt: read.generatedAt, ...families,
    }
  }
  const start = (q.page - 1) * q.pageSize
  return {
    rows: filtered.slice(start, start + q.pageSize).map((s) => ({ ...s, ...(read.identityOf.get(s.productId) ?? { thumbnailUrl: null, parent: null }) })), total: filtered.length, page: q.page, pageSize: q.pageSize, sort: q.sort,
    counts, countsByPage, outByPage, countsByWhere, ...(q.withBrands ? { brands: brandChoices(texted, brand) } : {}), fbaRead: read.fbaRead, warnings: read.warnings, generatedAt: read.generatedAt, ...families,
  }
}

/** GET /fulfillment/supply/:productId — one SKU (404 unknown; 404 NOT_JUDGED for a parent, inactive or pooled one). */
export async function getSupplyStatus(productId: string, opts: { now?: Date } = {}, deps: SupplyStatusDeps = DEFAULT_DEPS) {
  const read = await readSupplyStatuses({ productIds: [productId], now: opts.now }, deps)
  const status = read.statuses[0]
  if (status) return { status, fbaRead: read.fbaRead, warnings: read.warnings, generatedAt: read.generatedAt }
  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, isParent: true } })
  if (!product) throw new SupplyStatusError('NOT_FOUND', 'No product with this id in this business', 404)
  if (read.pooled.has(productId)) throw new SupplyStatusError('NOT_JUDGED', 'This SKU sells from another business\'s shared stock: not ours to reorder, so it has no supply status here', 404)
  throw new SupplyStatusError('NOT_JUDGED', product.isParent ? 'A parent product has no stock of its own: open one of its SKUs' : 'This product is inactive: it has no supply status', 404)
}
