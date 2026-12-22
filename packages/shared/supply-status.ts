/**
 * ONE supply status for every page (FBA v3 FB-3, boards X01–X03, X11, X12, X19; research D-coordination §1).
 *
 * Stock, Inbound, Replenishment and Outbound › FBA used 12+ meanings of "low". This file is the one ladder they all
 * read; the server (apps/api/src/services/supply/supply-status.service.ts) fills it, pages never compute "low" again.
 *
 * The ladder (Owner rulings, one word everywhere):
 *   Out       0 sellable
 *   Critical  cover ≤ ½ lead time
 *   Low       cover ≤ lead time, or stock ≤ reorder point
 *   OK        everything else
 *   Over      cover > 120 days (slow mover)
 * Old words: Replenishment HIGH and MEDIUM → Low, its LOW → OK; the FBA send bands HIGH and REORDER → Low.
 * With no speed (no sales in the window) the unit fallback applies: 0 → Out, ≤ the product's low line → Low, else OK.
 *
 * Two lanes per SKU: OWN (our warehouses; the buying lane, lead time = the supplier's) and FBA (Amazon's stock; lead
 * time = the FBA send lead). The SKU shows the WORST lane; `where.which` says which lane(s) set it.
 * Tones (web only): Out and Critical red, Low amber, OK green, Over blue. The API only returns the level.
 * Pure: nothing here reads, writes or sends. Never an Amazon FBA quantity.
 */
import type { FbaBand } from './fba-send-qty.js'

/* ── the ladder ───────────────────────────────────────────────────────────────────────────────── */

export const SUPPLY_LEVELS = ['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER'] as const
export type SupplyLevel = (typeof SUPPLY_LEVELS)[number]
export const isSupplyLevel = (v: unknown): v is SupplyLevel => typeof v === 'string' && (SUPPLY_LEVELS as readonly string[]).includes(v)

/** Cover above this many days is Over (slow mover). */
export const SUPPLY_OVER_DAYS = 120

/** The one word per level the pages show. */
export const SUPPLY_LEVEL_WORDS: Record<SupplyLevel, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'OK', OVER: 'Over' }

/** Worst first: Out, Critical, Low, Over, OK. Over is not at risk but still asks for a look, so it outranks OK. */
const SEVERITY: Record<SupplyLevel, number> = { OUT: 0, CRITICAL: 1, LOW: 2, OVER: 3, OK: 4 }
export const supplySeverity = (level: SupplyLevel): number => SEVERITY[level]
/** Out, Critical and Low: something must happen (an alert-worthy level). */
export const isAtRisk = (level: SupplyLevel): boolean => SEVERITY[level] <= SEVERITY.LOW
/** The worst of the levels given; OK when none. */
export function worstLevel(levels: ReadonlyArray<SupplyLevel | null | undefined>): SupplyLevel {
  let worst: SupplyLevel = 'OK'
  for (const l of levels) if (l && SEVERITY[l] < SEVERITY[worst]) worst = l
  return worst
}

export interface SupplyLevelInput {
  /** Units that can be sold now on this lane (available, after reservations). */
  sellable: number
  /** Days of cover; null when nothing sells (no speed) — then the unit fallback applies. */
  coverDays: number | null
  /** The lane's lead time in days (supplier lead for OWN, FBA send lead for FBA). */
  leadTimeDays: number
  /** The stock compared with the reorder point (Replenishment's effective stock). */
  stock?: number | null
  reorderPoint?: number | null
  /** A reorder point in days of cover (FBA: lead + safety days). */
  reorderCoverDays?: number | null
  /** Unit fallback low line (the product's low-stock threshold); no speed and units ≤ it → Low. */
  lowLine?: number | null
}

export interface SupplyLevelVerdict {
  level: SupplyLevel
  /** The words of the rule that set the level, e.g. "cover 4 d ≤ ½ lead time 9 d". */
  rule: string
  /** COVER: judged by days of cover; UNITS: the no-speed unit fallback (or 0 sellable). */
  basis: 'COVER' | 'UNITS'
}

const num = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null)
const days = (n: number) => `${Number.isInteger(n) ? n : Number(n.toFixed(1))} d`

/** The level of one lane. Order: Out → (no speed: unit fallback) → Critical → Low → Over → OK. */
export function supplyLevel(i: SupplyLevelInput): SupplyLevelVerdict {
  const sellable = num(i.sellable) ?? 0
  if (sellable <= 0) return { level: 'OUT', rule: '0 sellable', basis: 'UNITS' }
  const cover = num(i.coverDays)
  if (cover === null) {
    const line = num(i.lowLine)
    if (line !== null && sellable <= line) return { level: 'LOW', rule: `no sales · ${sellable} u ≤ low line ${line} u`, basis: 'UNITS' }
    return { level: 'OK', rule: line !== null ? `no sales · ${sellable} u > low line ${line} u` : `no sales · ${sellable} u`, basis: 'UNITS' }
  }
  const lead = Math.max(0, num(i.leadTimeDays) ?? 0)
  if (cover <= lead / 2) return { level: 'CRITICAL', rule: `cover ${days(cover)} ≤ ½ lead time ${days(lead)}`, basis: 'COVER' }
  if (cover <= lead) return { level: 'LOW', rule: `cover ${days(cover)} ≤ lead time ${days(lead)}`, basis: 'COVER' }
  const stock = num(i.stock)
  const rop = num(i.reorderPoint)
  if (stock !== null && rop !== null && rop > 0 && stock <= rop) return { level: 'LOW', rule: `stock ${stock} ≤ reorder point ${rop}`, basis: 'COVER' }
  const ropDays = num(i.reorderCoverDays)
  if (ropDays !== null && cover <= ropDays) return { level: 'LOW', rule: `cover ${days(cover)} ≤ reorder point ${days(ropDays)}`, basis: 'COVER' }
  if (cover > SUPPLY_OVER_DAYS) return { level: 'OVER', rule: `cover ${days(cover)} > ${SUPPLY_OVER_DAYS} d`, basis: 'COVER' }
  return { level: 'OK', rule: `cover ${days(cover)} > lead time ${days(lead)}`, basis: 'COVER' }
}

/* ── old words → the ladder ───────────────────────────────────────────────────────────────────── */

/** Replenishment's urgency tiers (suggestions.service.ts). */
export type LegacyUrgency = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
export const URGENCY_TO_SUPPLY_LEVEL: Readonly<Record<LegacyUrgency, SupplyLevel>> = Object.freeze({
  CRITICAL: 'CRITICAL', HIGH: 'LOW', MEDIUM: 'LOW', LOW: 'OK',
})
/** The FBA send bands (fba-send-qty.ts: CRITICAL ≤ L/2, HIGH ≤ L, REORDER ≤ L + SD). */
export const FBA_BAND_TO_SUPPLY_LEVEL: Readonly<Record<FbaBand, SupplyLevel>> = Object.freeze({
  CRITICAL: 'CRITICAL', HIGH: 'LOW', REORDER: 'LOW', OK: 'OK',
})
export const levelOfUrgency = (u: LegacyUrgency): SupplyLevel => URGENCY_TO_SUPPLY_LEVEL[u]
/** null when the SKU has no FBA cover (no Amazon speed). */
export const levelOfFbaBand = (b: FbaBand | null): SupplyLevel | null => (b === null ? null : FBA_BAND_TO_SUPPLY_LEVEL[b])

/* ── the status of one SKU ────────────────────────────────────────────────────────────────────── */

export type SupplyLane = 'OWN' | 'FBA'
export type SupplyWhich = 'OWN' | 'FBA' | 'BOTH'
/** The page that acts (X01: R ?sku=, I ?shipment=, S ?product=, O ?sku=). */
export type SupplyPage = 'replenishment' | 'inbound' | 'stock' | 'outbound'
export const SUPPLY_PAGES: readonly SupplyPage[] = ['replenishment', 'inbound', 'stock', 'outbound']

export interface SupplyLaneStatus {
  lane: SupplyLane
  level: SupplyLevel
  rule: string
  basis: 'COVER' | 'UNITS'
  /** Sellable units now on this lane. */
  units: number
  coverDays: number | null
  leadTimeDays: number
  /** Units a day the cover is worked out with. */
  speed: number
  /** FB-3e — FBA lane only: the Amazon FBA pool this lane judges (its market when it serves one, else null). */
  pool?: SupplyPoolRef
  /**
   * FB-3e — FBA lane only: available units at the business's OTHER active Amazon FBA pools (units > 0, most first).
   * Facts only: they never change the level, the rule or the next step. Empty when there are none.
   */
  otherPools?: SupplyOtherPool[]
}

/** An Amazon FBA pool: its stock location code and the one market it serves (null for a pool of several or none). */
export interface SupplyPoolRef {
  code: string
  market: string | null
}

export interface SupplyOtherPool extends SupplyPoolRef {
  units: number
}

/** The most other pools the line names; the rest are counted ("· +2 more"). */
export const SUPPLY_OTHER_POOLS_SHOWN = 3

/** "Amazon DE" for a one-market pool; the pool's code (AMAZON-EU-FBA) when it serves several. */
export const supplyPoolName = (pool: SupplyPoolRef): string => (pool.market ? `Amazon ${pool.market}` : pool.code)

/**
 * FB-3e — the M card's line under the Amazon lane: "+40 at Amazon DE · +12 at Amazon FR"; more than three pools:
 * the first three and "· +N more" (N other pools). null when no other pool holds stock.
 */
export function supplyOtherPoolsWords(pools: ReadonlyArray<SupplyOtherPool> | null | undefined): string | null {
  const held = (pools ?? []).filter((p) => p.units > 0)
  if (held.length === 0) return null
  const named = held.slice(0, SUPPLY_OTHER_POOLS_SHOWN).map((p) => `+${p.units} at ${supplyPoolName(p)}`)
  const rest = held.length - named.length
  return rest > 0 ? `${named.join(' · ')} · +${rest} more` : named.join(' · ')
}

export interface SupplyWhere {
  /** The lane(s) that set the SKU's level (at risk: the lanes below OK; Over: the Over lanes; OK: every lane judged). */
  which: SupplyWhich
  own: SupplyLaneStatus
  /** null when the SKU is not sold through FBA, or Amazon's stock could not be read (see `fbaRead`). */
  fba: SupplyLaneStatus | null
  /**
   * Why there is no Amazon lane though the SKU is sold through FBA: the last Amazon read gave it no number to trust
   * ("Amazon number not read: two seller SKUs"). The level is then the own lane's alone.
   */
  fbaNotRead?: string
}

export type SupplyEtaSource = 'SUPPLIER_CONFIRMED' | 'PO_DATE' | 'INBOUND_DATE'

export interface SupplyPipeline {
  po: {
    /** Units on sent / approved POs not yet on an inbound shipment (counted as supply). */
    onOrderUnits: number
    /** Units on DRAFT / REVIEW POs (shown, never counted). */
    draftUnits: number
    /** The first open PO: the earliest on-order one, else the first draft. */
    first: { poId: string; poNumber: string; status: string; eta: string | null; etaSource: SupplyEtaSource | null; draft: boolean } | null
  }
  inbound: {
    /** Units still to come on open inbound shipments that count as supply. */
    units: number
    first: { shipmentId: string; reference: string | null; eta: string | null; late: boolean; lateDays: number } | null
  }
  fba: {
    /** Units in Send-to-FBA plans under way, not shipped. */
    inPlans: number
    /** Units in Send-to-FBA drafts. */
    inDrafts: number
    /** Units on their way into Amazon. */
    inTransit: number
    /** Our send quantity now; null when not worked out (skipped or no FBA lane). */
    sendQty: number | null
    /** OWN_STOCK when the send is held back by the From warehouse's free units. */
    capReason: 'OWN_STOCK' | null
  }
}

export interface SupplyNext {
  /** One sentence. */
  words: string
  /** The page that acts; null when there is nothing to do. */
  page: SupplyPage | null
  href: string | null
  /** The step is already on its way (a PO, an inbound, a plan): the row waits. */
  waits: boolean
  /** The step on its way is late (its ETA has passed). */
  late: boolean
  /** A person dismissed the order suggestion until this time: the level stands, but nothing waits for a decision. */
  dismissedUntil?: string
}

export interface SupplyStatus {
  productId: string
  sku: string
  name: string | null
  level: SupplyLevel
  /** The rule of the lane that set the level. */
  rule: string
  where: SupplyWhere
  coverDays: { own: number | null; fba: number | null }
  next: SupplyNext
  pipeline: SupplyPipeline
  /** Whether ads were lowered for stock; null when this server cannot read it. */
  ads: { loweredForStock: boolean; since: string | null } | null
}

/** A list row's picture and family, so a table can draw the size under its product. */
export interface SupplyRowIdentity {
  /** The SKU's own first photo; null when it has none (then the table shows `parent.thumbnailUrl`). */
  thumbnailUrl: string | null
  /** The product this SKU is a size of; null for a single. */
  parent: { id: string; sku: string | null; name: string | null; thumbnailUrl: string | null } | null
}

/** One row of GET /fulfillment/supply. */
export type SupplyListRow = SupplyStatus & SupplyRowIdentity

/** The SKU's level and which lane(s) set it. Own wins a tie (the FBA send waits for own stock). */
export function combineLanes(own: SupplyLaneStatus, fba: SupplyLaneStatus | null): { level: SupplyLevel; which: SupplyWhich; rule: string } {
  const lanes = fba ? [own, fba] : [own]
  const level = worstLevel(lanes.map((l) => l.level))
  const pick = (l: SupplyLaneStatus) => (isAtRisk(level) ? isAtRisk(l.level) : level === 'OVER' ? l.level === 'OVER' : true)
  const set = lanes.filter(pick)
  const which: SupplyWhich = set.length === 2 ? 'BOTH' : set[0]!.lane
  const driver = lanes.find((l) => l.level === level) ?? own
  return { level, which, rule: driver.rule }
}

/* ── a family (a parent and its sizes) ─────────────────────────────────────────────────────────── */

/** The worst size of a family, as the pages show it ("worst M · own 9 d"). */
export interface SupplyFamilyWorst {
  productId: string
  sku: string
  level: SupplyLevel
  coverDays: { own: number | null; fba: number | null }
  next: SupplyNext
}

export interface SupplyFamilySummary {
  /** The worst level of its judged sizes (worstLevel); null when no size is judged. */
  level: SupplyLevel | null
  /** The size that sets it: worst level, then the shortest cover, then the SKU; null when no size is judged. */
  worst: SupplyFamilyWorst | null
  /** Judged sizes per level ("2 of 5 sizes out": counts.OUT of sizes). */
  counts: Record<SupplyLevel, number>
  /** How many of its sizes are judged. */
  sizes: number
}

const shortestCover = (s: Pick<SupplyStatus, 'coverDays'>) => Math.min(s.coverDays.own ?? Infinity, s.coverDays.fba ?? Infinity)

/** A family judged by its sizes' statuses (the statuses of ONE family). */
export function familyWorst(statuses: ReadonlyArray<SupplyStatus>): SupplyFamilySummary {
  const counts = Object.fromEntries(SUPPLY_LEVELS.map((l) => [l, 0])) as Record<SupplyLevel, number>
  for (const s of statuses) counts[s.level] += 1
  if (statuses.length === 0) return { level: null, worst: null, counts, sizes: 0 }
  const level = worstLevel(statuses.map((s) => s.level))
  const w = statuses.filter((s) => s.level === level)
    .sort((a, b) => shortestCover(a) - shortestCover(b) || a.sku.localeCompare(b.sku))[0]!
  return {
    level,
    worst: { productId: w.productId, sku: w.sku, level: w.level, coverDays: { own: w.coverDays.own, fba: w.coverDays.fba }, next: w.next },
    counts,
    sizes: statuses.length,
  }
}

/* ── the next step ────────────────────────────────────────────────────────────────────────────── */

/**
 * What is still to order of one SKU after the drafts that exist. Decided in ONE place (the API's
 * services/replenishment/order-gap.ts); every page only shows it.
 */
export interface SupplyOrderGap {
  /** Units to order now. Sent orders and inbounds that land in time are already taken off. */
  need: number
  /** Units on draft orders (DRAFT, REVIEW) that have a supplier. A draft without one holds nothing. */
  held: number
  /** The drafts hold at least 90 % of the need (or nothing is needed). */
  covered: boolean
  /** Units one press orders (a raise: the new quantity of the draft's line). 0 when covered. */
  ask: number
  /** The preferred supplier's open draft whose line is too small: the press sets that line from → to. */
  raise: { poId: string; poNumber: string; from: number; to: number } | null
  /** Not covered, bought in, and nobody to buy from: set a supplier first. */
  noSupplier: boolean
  /** The draft with a supplier that holds the most of this SKU. */
  draft: { poId: string; poNumber: string } | null
  /** Units that land after the lead time are at least 90 % of the need: the next step waits for them. */
  arrivalsCover: boolean
}

export interface SupplyNextFacts {
  productId: string
  sku: string
  level: SupplyLevel
  where: SupplyWhere
  pipeline: SupplyPipeline
  /** Replenishment's order quantity (0 when no reorder is needed). */
  reorderQuantity: number
  /** The order suggestion is dismissed until then (the hold of Replenishment); null or absent: it is not. */
  dismissedUntil?: string | null
  /** What the drafts leave to order; null or absent: not known, and any order on its way or in draft is trusted. */
  orderGap?: SupplyOrderGap | null
}

/** Where each page opens at this SKU. */
export function supplyHref(page: SupplyPage, at: { productId: string; sku: string; shipmentId?: string | null }): string {
  const q = encodeURIComponent
  switch (page) {
    case 'replenishment': return `/fulfillment/replenishment?sku=${q(at.sku)}`
    case 'inbound': return at.shipmentId ? `/fulfillment/inbound?shipment=${q(at.shipmentId)}` : `/fulfillment/inbound?sku=${q(at.sku)}`
    case 'stock': return `/fulfillment/stock?product=${q(at.productId)}`
    case 'outbound': return `/fulfillment/outbound/fba?sku=${q(at.sku)}`
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "18 Dec" (UTC). */
export function supplyDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/**
 * The next step: one sentence and the page that acts. The lane with the worse level acts (own on a tie). Own: an
 * inbound on its way → Inbound; a PO on order → Replenishment (waits); a draft PO → send it; a dismissed suggestion →
 * waits; else draft one. With an order gap those three count only when they are enough: a draft of 1 for a need of 22
 * says "Raise PO-… 1 → 22" (or "Set supplier"), never "Send PO-…". FBA: a plan
 * under way → waits; a draft → finish it; the send capped by own stock → the own pipeline; else send. Over: stop buying.
 */
export function supplyNext(f: SupplyNextFacts): SupplyNext {
  const at = { productId: f.productId, sku: f.sku }
  const go = (words: string, page: SupplyPage, extra: Partial<SupplyNext> & { shipmentId?: string | null } = {}): SupplyNext => ({
    words, page, href: supplyHref(page, { ...at, shipmentId: extra.shipmentId ?? null }), waits: extra.waits ?? false, late: extra.late ?? false,
  })
  if (f.level === 'OK') return { words: f.where.fbaNotRead ? 'Amazon not known' : 'Nothing to do', page: null, href: null, waits: false, late: false }
  const { own, fba } = f.where
  if (f.level === 'OVER') {
    if (f.where.which === 'FBA') return go('Aged at Amazon · removal?', 'outbound')
    if (f.where.which === 'BOTH') return go('Stop buying · review', 'replenishment')
    return go('Slow mover · review', 'stock')
  }

  const gap = f.orderGap ?? null
  const ownStep = (prefix = ''): SupplyNext => {
    const arrives = !gap || gap.arrivalsCover
    const ib = f.pipeline.inbound.first
    if (ib && arrives) {
      const ref = ib.reference ?? 'Inbound'
      const when = ib.late ? `${ib.lateDays} d late` : ib.eta ? `lands ${supplyDay(ib.eta)}` : 'on the way'
      return go(`${prefix}${ref} ${when}`, 'inbound', { shipmentId: ib.shipmentId, waits: true, late: ib.late })
    }
    const po = f.pipeline.po.first
    if (po && !po.draft && arrives) return go(`${prefix}${po.poNumber} on order${po.eta ? ` · lands ${supplyDay(po.eta)}` : ''}`, 'replenishment', { waits: true })
    const draftNumber = gap ? (gap.covered ? gap.draft?.poNumber : null) : po?.draft ? po.poNumber : null
    if (draftNumber) return go(`${prefix}Send ${draftNumber}`, 'replenishment')
    if (f.dismissedUntil) {
      return { ...go(`${prefix}Order dismissed until ${supplyDay(f.dismissedUntil)}`, 'replenishment', { waits: true }), dismissedUntil: f.dismissedUntil }
    }
    if (gap?.raise) return go(`${prefix}Raise ${gap.raise.poNumber} ${gap.raise.from} → ${gap.raise.to}`, 'replenishment')
    if (gap?.noSupplier) return go(`${prefix}Set supplier to order ${gap.ask}`, 'replenishment')
    const units = gap ? gap.ask : f.reorderQuantity
    return go(`${prefix}Draft PO${units > 0 ? ` · ${units}` : ''}`, 'replenishment')
  }
  const fbaActs = fba !== null && isAtRisk(fba.level) && (!isAtRisk(own.level) || supplySeverity(fba.level) < supplySeverity(own.level))
  if (!fbaActs) return ownStep()

  const p = f.pipeline.fba
  if (p.inPlans > 0) return go(`${p.inPlans} in plan to Amazon`, 'outbound', { waits: true })
  if (p.inDrafts > 0) return go(`${p.inDrafts} in a draft to Amazon`, 'outbound')
  if (p.capReason === 'OWN_STOCK') return ownStep('Waits for own stock · ')
  if (p.sendQty !== null && p.sendQty > 0) return go(`Send ${p.sendQty} to Amazon`, 'outbound')
  return go('Plan a send to Amazon', 'outbound')
}
