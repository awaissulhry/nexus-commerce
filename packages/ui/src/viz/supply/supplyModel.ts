/**
 * The supply parts' rules (FBA v3 board X01 "SupplyStrip parts"): pure, tested in Node. Everything here reads a
 * `SupplyStatus` (`@nexus/shared/supply-status`, filled by the server, FB-3) and says what to draw; nothing computes
 * a level again, and nothing reads, writes or sends. Never an Amazon FBA quantity.
 *
 * - Tones (Addendum 1): Out and Critical red — Out SOLID, so the two differ by more than colour — Low amber, OK green,
 *   Over blue. Always with the word.
 * - Dots: always the same five stages left to right, PO → Inbound → Own stock → FBA send → At Amazon; the row is an
 *   image whose words are its name ("Pipeline: PO nothing, Inbound late, …").
 * - Cover (S cell line 1): the lane(s) that set the level first ("own 0 · FBA 4 d"); an FBA-only level adds own cover
 *   only while at risk (board X01 §2).
 * - Card lanes (M card): own = Suggestion → PO → Inbound → In stock; Amazon = Proposal → Plan → Shipped → At Amazon.
 */
import {
  isAtRisk,
  supplyDay,
  supplyHref,
  supplyOtherPoolsWords,
  type SupplyLaneStatus,
  type SupplyLevel,
  type SupplyPage,
  type SupplyStatus,
} from '@nexus/shared/supply-status'

import type { SupplyLabels } from './SupplyLabels'

/* ── tones ───────────────────────────────────────────────────────────────────────────────────── */

export type SupplyTone = 'danger' | 'warning' | 'success' | 'info'

export const SUPPLY_LEVEL_TONE: Readonly<Record<SupplyLevel, SupplyTone>> = Object.freeze({
  OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'success', OVER: 'info',
})

/** The pill's word. With the SKU's Amazon number not read the level is our own stock's alone, and says so: "Own · Out". */
export const supplyLevelWord = (status: SupplyStatus, words: SupplyLabels): string =>
  status.where.fbaNotRead ? `${words.where.OWN} · ${words.levels[status.level]}` : words.levels[status.level]

/** Out is drawn filled (solid); every other level is a tint. */
export const isSolidLevel = (level: SupplyLevel): boolean => level === 'OUT'

/** The ladder bar's part tones (board X05 / X09 "Supply status" StageBar). */
export const SUPPLY_BAR_TONE = Object.freeze({ OUT: 'bad', CRITICAL: 'bad', LOW: 'warn', OK: 'good', OVER: 'seq-3' } as const)

/* ── dots ────────────────────────────────────────────────────────────────────────────────────── */

export type SupplyStage = 'po' | 'inbound' | 'own' | 'send' | 'amazon'
export const SUPPLY_STAGES: readonly SupplyStage[] = ['po', 'inbound', 'own', 'send', 'amazon']

export type SupplyDotState = 'none' | 'has' | 'late' | 'out' | 'crit' | 'low' | 'ok' | 'over' | 'unknown'
export const SUPPLY_DOT_STATES: readonly SupplyDotState[] = ['none', 'has', 'late', 'out', 'crit', 'low', 'ok', 'over', 'unknown']

const LEVEL_DOT: Readonly<Record<SupplyLevel, SupplyDotState>> = { OUT: 'out', CRITICAL: 'crit', LOW: 'low', OK: 'ok', OVER: 'over' }
export const levelDot = (level: SupplyLevel): SupplyDotState => LEVEL_DOT[level]

export interface SupplyDot {
  stage: SupplyStage
  state: SupplyDotState
}

const pos = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)

/** The five dots of one SKU, from its pipeline and lanes. */
export function supplyDots(status: SupplyStatus): SupplyDot[] {
  const { po, inbound, fba } = status.pipeline
  const ib = inbound.first
  return [
    { stage: 'po', state: pos(po.onOrderUnits) + pos(po.draftUnits) > 0 || po.first ? 'has' : 'none' },
    { stage: 'inbound', state: ib?.late ? 'late' : pos(inbound.units) > 0 || ib ? 'has' : 'none' },
    { stage: 'own', state: levelDot(status.where.own.level) },
    { stage: 'send', state: pos(fba.inPlans) + pos(fba.inDrafts) + pos(fba.inTransit) > 0 ? 'has' : 'none' },
    { stage: 'amazon', state: status.where.fba ? levelDot(status.where.fba.level) : status.where.fbaNotRead ? 'unknown' : 'none' },
  ]
}

/** "Pipeline: PO nothing, Inbound late, Own stock out, FBA send nothing, At Amazon critical". */
export function supplyDotsName(dots: readonly SupplyDot[], words: SupplyLabels): string {
  return `${words.pipeline}: ${dots.map((d) => `${words.stages[d.stage]} ${words.dots[d.state]}`).join(', ')}`
}

/** One dot's title: "PO: nothing". */
export const supplyDotTitle = (dot: SupplyDot, words: SupplyLabels): string => `${words.stages[dot.stage]}: ${words.dots[dot.state]}`

/* ── numbers ─────────────────────────────────────────────────────────────────────────────────── */

/** Whole days for a cell ("4 d"); under one day but above 0 is "<1 d"; not known is null. */
export function coverDaysText(days: number | null | undefined): string | null {
  if (typeof days !== 'number' || !Number.isFinite(days)) return null
  if (days > 0 && days < 1) return '<1 d'
  return `${Math.max(0, Math.round(days))} d`
}

/** "1.2" (one decimal, no trailing ".0"). */
export function speedText(speed: number): string {
  const n = Number.isFinite(speed) ? Math.max(0, speed) : 0
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)))
}

/** A lane in a cell: "own 0" when Out, "own 4 d", or units when nothing sells ("own 3 u"). */
function laneCover(lane: SupplyLaneStatus, prefix: string): string {
  if (lane.level === 'OUT') return `${prefix} 0`
  const d = coverDaysText(lane.coverDays)
  return d ? `${prefix} ${d}` : `${prefix} ${Math.max(0, lane.units)} u`
}

export interface SupplyCoverOptions {
  /** Amazon's stock could not be read: own-only cover gets " · FBA ?" (board X01 §3). */
  fbaUnread?: boolean
}

/** Line 1's cover words of an S cell (board X01 §2). */
export function supplyCoverText(status: SupplyStatus, words: SupplyLabels, opts: SupplyCoverOptions = {}): string {
  const { own, fba, which } = status.where
  const ownP = words.own.toLowerCase()
  const fbaP = words.where.FBA
  // The read gave THIS SKU no number to trust: said in words; a read that failed for all keeps the board's "FBA ?".
  const unread = status.where.fbaNotRead ? ` · ${fbaP} ${words.dots.unknown}` : opts.fbaUnread ? ` · ${fbaP} ?` : ''
  // No sales on a lone own lane: "3 u · no sales" (the unit fallback, board X01 §3).
  if (which === 'OWN' && own.level !== 'OUT' && coverDaysText(own.coverDays) === null) {
    return `${Math.max(0, own.units)} u · ${words.noSales}${status.where.fbaNotRead ? unread : ''}`
  }
  if (which === 'OWN' || !fba) return `${laneCover(own, ownP)}${unread}`
  if (which === 'FBA') return isAtRisk(status.level) ? `${laneCover(fba, fbaP)} · ${laneCover(own, ownP)}` : laneCover(fba, fbaP)
  return `${laneCover(own, ownP)} · ${laneCover(fba, fbaP)}`
}

/* ── the next step ───────────────────────────────────────────────────────────────────────────── */

export interface SupplyNextView {
  words: string
  href: string | null
  page: SupplyPage | null
  pageName: string | null
  late: boolean
  waits: boolean
}

export function supplyNextView(status: SupplyStatus, words: SupplyLabels): SupplyNextView {
  const n = status.next
  const page = n.href ? n.page : null
  return { words: n.words, href: page ? n.href : null, page, pageName: page ? words.pages[page] : null, late: n.late, waits: n.waits }
}

/* ── the M card's lanes ──────────────────────────────────────────────────────────────────────── */

export type SupplyNodeState = 'done' | 'now' | 'todo' | 'late' | 'bad'

export interface SupplyCardNode {
  label: string
  /** The words under the name; a string with "\n" breaks the line. */
  detail: string
  state: SupplyNodeState
  /** A link to the page that holds this step ("Open in Inbound"). */
  href?: string | null
  linkWords?: string
}

export interface SupplyCardLane {
  key: 'OWN' | 'FBA'
  /** "Own · IT-MAIN" (drawn in capitals). */
  name: string
  /** The lane's level; null when there is none to show (not sold on FBA, or Amazon stock not read): no pill. */
  level: SupplyLevel | null
  /** Beside the pill: "0 sellable", "4 d · 11 u", "not sold on FBA". */
  cover: string
  /** Tone of the cover words when they warn ("Amazon stock not read"). */
  coverTone?: 'warning'
  /** Under: "1.2 a day". */
  sub?: string
  /** FB-3e — Amazon lane only, one muted line under it: "+40 at Amazon DE · +12 at Amazon FR" (facts, not judged). */
  others?: string
  nodes: SupplyCardNode[]
}

export interface SupplyCardLaneOptions {
  ownName?: string
  fbaName?: string
  /** Why there is no FBA lane: the SKU is not sold through FBA (default), or Amazon's stock could not be read. */
  fbaMissing?: 'not-sold' | 'not-read'
}

const LEVEL_NODE: Readonly<Record<SupplyLevel, SupplyNodeState>> = { OUT: 'bad', CRITICAL: 'bad', LOW: 'late', OK: 'done', OVER: 'late' }

function laneStatusWords(lane: SupplyLaneStatus, words: SupplyLabels): string {
  if (lane.level === 'OUT') return words.sellable0
  const d = coverDaysText(lane.coverDays)
  return d ? `${d} · ${words.units(Math.max(0, lane.units))}` : `${words.units(Math.max(0, lane.units))} · ${words.noSales}`
}

const subOf = (lane: SupplyLaneStatus, words: SupplyLabels) => (lane.speed > 0 ? words.aDay(speedText(lane.speed)) : undefined)

/** The two lanes of the M card, from the status alone. A host may replace any lane's words or nodes. */
export function supplyCardLanes(status: SupplyStatus, words: SupplyLabels, opts: SupplyCardLaneOptions = {}): SupplyCardLane[] {
  const at = { productId: status.productId, sku: status.sku }
  const { own, fba } = status.where
  const { po, inbound, fba: send } = status.pipeline
  const day = (iso: string | null | undefined) => (iso ? supplyDay(iso) : null)

  const ownNodes: SupplyCardNode[] = []
  const poFirst = po.first
  ownNodes.push(
    !isAtRisk(own.level)
      ? { label: words.suggestion, detail: words.noneNeeded, state: 'done' }
      : poFirst || inbound.first
        ? { label: words.suggestion, detail: poFirst ? words.inPo(poFirst.poNumber) : '—', state: 'done' }
        : { label: words.suggestion, detail: words.reorderNeeded, state: 'now' },
  )
  if (poFirst) {
    const lands = day(poFirst.eta)
    ownNodes.push({
      label: poFirst.poNumber,
      detail: poFirst.draft ? words.draft(pos(po.draftUnits)) : [words.onOrder(pos(po.onOrderUnits)), lands ? words.lands(lands) : null].filter(Boolean).join(' · '),
      state: poFirst.draft ? 'now' : 'done',
      href: supplyHref('replenishment', at),
      linkWords: words.openPo,
    })
  } else ownNodes.push({ label: words.po, detail: words.noneOpen, state: 'todo' })
  const ib = inbound.first
  if (ib) {
    const lands = day(ib.eta)
    ownNodes.push({
      label: ib.reference ?? words.inbound,
      detail: [words.units(pos(inbound.units)), ib.late ? words.late(ib.lateDays) : lands ? words.lands(lands) : null].filter(Boolean).join(' · '),
      state: ib.late ? 'late' : 'now',
      href: supplyHref('inbound', { ...at, shipmentId: ib.shipmentId }),
      linkWords: words.openInbound,
    })
  } else ownNodes.push({ label: words.inbound, detail: '—', state: 'todo' })
  ownNodes.push({
    label: words.inStock,
    detail: own.level === 'OUT' ? words.sellable0 : [String(Math.max(0, own.units)), own.level === 'OVER' && own.speed > 0 ? words.aDay(speedText(own.speed)) : null].filter(Boolean).join(' · '),
    state: LEVEL_NODE[own.level],
  })

  const ownLane: SupplyCardLane = {
    key: 'OWN', name: opts.ownName ?? words.own, level: own.level, cover: laneStatusWords(own, words), sub: subOf(own, words), nodes: ownNodes,
  }

  let fbaLane: SupplyCardLane
  const empty = (label: string): SupplyCardNode => ({ label, detail: '—', state: 'todo' })
  // One SKU not read: Nexus's own plans and sends are still known, only the stock at Amazon is not.
  if (!fba && !status.where.fbaNotRead) {
    const notRead = opts.fbaMissing === 'not-read'
    fbaLane = {
      key: 'FBA', name: opts.fbaName ?? words.amazon, level: null,
      cover: notRead ? words.fbaNotRead : words.notSoldOnFba, coverTone: notRead ? 'warning' : undefined,
      nodes: [empty(words.proposal), empty(words.plan), empty(words.shipped), empty(words.atAmazon)],
    }
  } else {
    const outbound = supplyHref('outbound', at)
    const proposal: SupplyCardNode =
      send.capReason === 'OWN_STOCK'
        ? { label: words.proposal, detail: words.capped, state: 'late', href: outbound, linkWords: words.openProposal }
        : send.sendQty !== null && send.sendQty > 0
          ? { label: words.proposal, detail: words.toSend(send.sendQty), state: 'now', href: outbound, linkWords: words.openProposal }
          : empty(words.proposal)
    const planUnits = pos(send.inPlans)
    const draftUnits = pos(send.inDrafts)
    const plan: SupplyCardNode = planUnits > 0
      ? { label: words.plan, detail: words.inPlan(planUnits), state: 'now' }
      : draftUnits > 0 ? { label: words.plan, detail: words.inDraft(draftUnits), state: 'now' } : empty(words.plan)
    const transit = pos(send.inTransit)
    const shipped: SupplyCardNode = transit > 0 ? { label: words.shipped, detail: words.onTheWay(transit), state: 'now' } : empty(words.shipped)
    if (!fba) {
      return [ownLane, {
        key: 'FBA', name: opts.fbaName ?? words.amazon, level: null, cover: status.where.fbaNotRead!, coverTone: 'warning',
        nodes: [proposal, plan, shipped, { label: words.atAmazon, detail: words.dots.unknown, state: 'todo' }],
      }]
    }
    const others = supplyOtherPoolsWords(fba.otherPools)
    const atAmazon: SupplyCardNode = { label: words.atAmazon, detail: laneStatusWords(fba, words), state: LEVEL_NODE[fba.level] }
    fbaLane = {
      key: 'FBA', name: opts.fbaName ?? words.amazon, level: fba.level, cover: laneStatusWords(fba, words), sub: subOf(fba, words),
      ...(others ? { others } : {}),
      nodes: [proposal, plan, shipped, atAmazon],
    }
  }
  return [ownLane, fbaLane]
}

/** The ads line (read only); null when the server cannot read it. */
export function supplyAdsWords(status: SupplyStatus, words: SupplyLabels): string | null {
  if (!status.ads) return null
  return status.ads.loweredForStock ? words.adsLowered(status.ads.since ? supplyDay(status.ads.since) : null) : words.adsNormal
}

/* ── the ladder bar ──────────────────────────────────────────────────────────────────────────── */

export type SupplyCounts = Partial<Record<SupplyLevel, number | null | undefined>>

export function supplyCountsTotal(counts: SupplyCounts): number {
  return (Object.values(counts) as Array<number | null | undefined>).reduce<number>((sum, n) => sum + pos(n), 0)
}

/** Whole percent of the total (0 when the total is 0). */
export function supplyCountPct(counts: SupplyCounts, level: SupplyLevel): number {
  const total = supplyCountsTotal(counts)
  return total > 0 ? Math.round((pos(counts[level]) / total) * 100) : 0
}

/** Count the levels of a list (a page that has the rows can build its bar from them). */
export function countSupplyLevels(levels: ReadonlyArray<SupplyLevel | null | undefined>): Record<SupplyLevel, number> {
  const out: Record<SupplyLevel, number> = { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0, OVER: 0 }
  for (const l of levels) if (l && l in out) out[l] += 1
  return out
}
