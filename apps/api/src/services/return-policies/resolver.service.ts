/**
 * R6.1 — return-policy resolver.
 *
 * Picks the most-specific active ReturnPolicy that applies to a
 * given (channel, marketplace, productType) tuple. Resolution
 * order, in decreasing specificity:
 *
 *   1. (channel, marketplace, productType)
 *   2. (channel, marketplace, NULL)
 *   3. (channel, NULL, productType)
 *   4. (channel, NULL, NULL)
 *   5. EU baseline fallback (windowDays=14, refundDeadlineDays=14)
 *
 * The R0.1 seed populates step 4 for AMAZON / EBAY / SHOPIFY so a
 * resolution always succeeds. The fallback at step 5 is a safety
 * net for channels not in the seed set (Etsy/Woo) or pre-seed
 * environments.
 *
 * The resolver is pure-read; window enforcement (warn / reject) is
 * the caller's responsibility.
 */

import prisma from '../../db.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { returnClocks, type ReturnDue } from '../returns/return-clock.js'
import { goodsOf, moneyOf, type GoodsRow, type MoneyRow } from '../returns/return-facts.js'

export interface ResolvedPolicy {
  id: string | null
  channel: string
  marketplace: string | null
  productType: string | null
  windowDays: number
  refundDeadlineDays: number
  buyerPaysReturn: boolean
  restockingFeePct: number | null
  autoApprove: boolean
  highValueThresholdCents: number | null
  source: 'most_specific' | 'channel_marketplace' | 'channel_only' | 'fallback'
  notes: string | null
}

const EU_BASELINE: Omit<ResolvedPolicy, 'channel' | 'marketplace' | 'productType'> = {
  id: null,
  windowDays: 14,
  refundDeadlineDays: 14,
  buyerPaysReturn: false,
  restockingFeePct: null,
  autoApprove: false,
  highValueThresholdCents: null,
  source: 'fallback',
  notes: 'EU Consumer Rights Directive baseline (no policy row matched)',
}

const POLICY_SELECT = {
  id: true,
  channel: true,
  marketplace: true,
  productType: true,
  windowDays: true,
  refundDeadlineDays: true,
  buyerPaysReturn: true,
  restockingFeePct: true,
  autoApprove: true,
  highValueThresholdCents: true,
  notes: true,
} as const
type PolicyRow = Awaited<ReturnType<typeof policyRows>>[number]
const policyRows = (channel?: string) => prisma.returnPolicy.findMany({ where: { ...(channel ? { channel } : {}), isActive: true }, select: POLICY_SELECT })

interface PolicyInput {
  channel: string
  marketplace?: string | null
  productType?: string | null
}

export async function resolveReturnPolicy(input: PolicyInput): Promise<ResolvedPolicy> {
  return pickPolicy(await policyRows(input.channel.toUpperCase()), input)
}

/** All policies read once, for a list of returns (one read, not one per return). */
export async function returnPolicyReader(): Promise<(input: PolicyInput) => ResolvedPolicy> {
  const rows = await policyRows()
  return (input) => pickPolicy(rows.filter((row) => row.channel === input.channel.toUpperCase()), input)
}

/** The most specific of the channel's active policies. */
function pickPolicy(rows: PolicyRow[], input: PolicyInput): ResolvedPolicy {
  const channel = input.channel.toUpperCase()
  // Amazon returns read before 24 December 2026 hold Amazon's long market id; a policy names "IT".
  const marketplace = input.marketplace ? normalizeMarketplaceCode(input.marketplace, input.marketplace) : null
  const productType = input.productType ?? null

  type Score = { score: number; src: ResolvedPolicy['source']; row: typeof rows[number] }
  const scored: Score[] = []
  for (const row of rows) {
    let score = 0
    let src: ResolvedPolicy['source'] = 'channel_only'
    if (row.marketplace !== null) {
      if (row.marketplace !== marketplace) continue // mismatched specific marketplace
      score += 4
      src = 'channel_marketplace'
    }
    if (row.productType !== null) {
      if (row.productType !== productType) continue
      score += 2
      src = 'most_specific'
    }
    scored.push({ score, src, row })
  }

  if (scored.length === 0) {
    return {
      ...EU_BASELINE,
      channel,
      marketplace,
      productType,
    }
  }
  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  return {
    id: best.row.id,
    channel: best.row.channel,
    marketplace: best.row.marketplace,
    productType: best.row.productType,
    windowDays: best.row.windowDays,
    refundDeadlineDays: best.row.refundDeadlineDays,
    buyerPaysReturn: best.row.buyerPaysReturn,
    restockingFeePct: best.row.restockingFeePct ? Number(best.row.restockingFeePct) : null,
    autoApprove: best.row.autoApprove,
    highValueThresholdCents: best.row.highValueThresholdCents,
    source: best.src,
    notes: best.row.notes,
  }
}

/**
 * Window-eligibility check.
 *
 *   inWindow=true   → request landed inside the return window;
 *                     operator may proceed normally.
 *   inWindow=false  → request landed outside the window; operator
 *                     sees an "outside policy window" banner and
 *                     can override (we never auto-reject — Italian
 *                     law lets the operator extend goodwill).
 */
export interface WindowCheck {
  inWindow: boolean
  daysSinceDelivery: number | null
  windowDays: number
  policy: ResolvedPolicy
  reason?: 'no_delivery_date' | 'outside_window' | 'inside_window'
}

export async function checkReturnWindow(input: {
  channel: string
  marketplace?: string | null
  productType?: string | null
  /** Order delivery date (or purchase date as fallback). Null if
   *  we don't know yet — caller treats as "in window" but with
   *  reason='no_delivery_date' so the UI can prompt. */
  deliveredAt?: Date | null
  /** Optional: when the customer requested the return. Defaults to now. */
  requestedAt?: Date
}): Promise<WindowCheck> {
  const policy = await resolveReturnPolicy(input)
  if (!input.deliveredAt) {
    return {
      inWindow: true,
      daysSinceDelivery: null,
      windowDays: policy.windowDays,
      policy,
      reason: 'no_delivery_date',
    }
  }
  const at = input.requestedAt ?? new Date()
  const ms = at.getTime() - input.deliveredAt.getTime()
  const days = Math.floor(ms / 86_400_000)
  const inWindow = days <= policy.windowDays
  return {
    inWindow,
    daysSinceDelivery: days,
    windowDays: policy.windowDays,
    policy,
    reason: inWindow ? 'inside_window' : 'outside_window',
  }
}

/** What the clocks need of a return (Return.id is not read). */
export interface DeadlineRow extends GoodsRow, MoneyRow {
  channel: string
  marketplace: string | null
  createdAt: Date
  requestedAt: Date | null
  channelRespondBy: Date | null
}

/**
 * The deadline of one return: the clock that ends first (services/returns/return-clock.ts). It starts on the day the
 * buyer told us; when the goods arrived is said apart. `status` and `daysUntilDeadline` are the older names of the same
 * answer.
 */
export interface DeadlineCheck {
  due: ReturnDue | null
  clocks: ReturnDue[]
  toldAt: string
  goodsSentAt: string | null
  goodsArrivedAt: string | null
  daysUntilDeadline: number | null
  refundDeadlineDays: number
  status: 'safe' | 'approaching' | 'overdue'
  policy: ResolvedPolicy
}

export function refundDeadlineOf(row: DeadlineRow, policy: ResolvedPolicy, now: Date = new Date()): DeadlineCheck {
  const toldAt = row.requestedAt ?? row.createdAt
  const receivedAt = row.receivedAt ?? null
  const clocks = returnClocks({
    channel: row.channel, isFbaReturn: row.isFbaReturn, goods: goodsOf(row), money: moneyOf(row),
    toldAt, receivedAt, channelRespondBy: row.channelRespondBy, refundDays: policy.refundDeadlineDays,
  }, now)
  const due = clocks[0] ?? null
  return {
    due,
    clocks,
    toldAt: toldAt.toISOString(),
    goodsSentAt: row.inTransitAt?.toISOString() ?? null,
    goodsArrivedAt: receivedAt?.toISOString() ?? null,
    daysUntilDeadline: due?.daysLeft ?? null,
    refundDeadlineDays: policy.refundDeadlineDays,
    status: due?.state === 'late' ? 'overdue' : due?.state === 'soon' ? 'approaching' : 'safe',
    policy,
  }
}
