/**
 * O.16 — Shipping rules applier.
 *
 * applyShippingRules(orderContext) walks the active ShippingRule rows
 * in priority order ASC, runs each rule's conditions against the
 * order context, and returns the merged actions of the FIRST match.
 *
 * Why first-match (not all-match): operators reason about rules as
 * "use UPS for FR — but heavy goes DHL". That's two rules in priority
 * order. Aggregating actions across rules gets confusing fast and
 * Linnworks/Veeqo/ShipStation all use first-match semantics.
 *
 * Conditions schema (all optional; missing = "don't filter"):
 *   channel, marketplace, destinationCountry, weightGramsMin/Max,
 *   orderTotalCentsMin/Max, itemCountMin/Max, isPrime, hasHazmat,
 *   skuMatch, orderTags (ids of Tag: the order has any of them)
 *
 * Actions schema (all optional; missing = "don't override"):
 *   preferCarrierCode, preferServiceCode, requireSignature,
 *   requireInsurance, insuranceCents, packagingId, holdForReview,
 *   addLabel, useExtras
 *
 * Callers: bulk-create-shipments, a new address (ship-to-edit) and the re-run on open
 * shipments (rerun.service.ts). The context is built in one place (order-facts.ts
 * loadRuleContexts); the returned actions override the shipment defaults
 * (carrier, service) before the row is created.
 *
 * Bumps ShippingRule.lastFiredAt + triggerCount on a match — best-
 * effort, not in the same transaction as shipment-create (we don't
 * want a rule-counter write to fail a shipment).
 */

import prisma from '../../db.js'

export interface RuleOrderContext {
  channel: string
  marketplace: string | null
  destinationCountry: string | null
  weightGrams: number | null
  orderTotalCents: number | null
  itemCount: number
  isPrime: boolean | null
  hasHazmat: boolean
  skus: string[]
  /** The tags of the order (Tag ids). Left out = not read: a rule that asks for a tag does not match. */
  tagIds?: string[]
}

export interface RuleConditions {
  channel?: string[]
  marketplace?: string[]
  destinationCountry?: string[]
  weightGramsMin?: number
  weightGramsMax?: number
  orderTotalCentsMin?: number
  orderTotalCentsMax?: number
  itemCountMin?: number
  itemCountMax?: number
  isPrime?: boolean
  hasHazmat?: boolean
  skuMatch?: { mode: 'any' | 'all'; skus: string[] }
  /** Tag ids: the order has at least one of them. A tag that is deleted since matches no order. */
  orderTags?: string[]
}

export interface RuleActions {
  preferCarrierCode?: string
  preferServiceCode?: string
  requireSignature?: boolean
  requireInsurance?: boolean
  insuranceCents?: number
  packagingId?: string
  holdForReview?: boolean
  addLabel?: string
  /** A person switched the outputs beside carrier, service and hold on for this rule (fulfillment/label-extras.ts). Absent = only saved. */
  useExtras?: boolean
}

export interface AppliedRule {
  ruleId: string
  ruleName: string
  actions: RuleActions
}

/** True if every condition in `c` matches `ctx`. Missing fields = pass. */
export function matchConditions(c: RuleConditions, ctx: RuleOrderContext): boolean {
  if (c.channel?.length && !c.channel.includes(ctx.channel)) return false
  if (c.marketplace?.length && (!ctx.marketplace || !c.marketplace.includes(ctx.marketplace))) return false
  if (c.destinationCountry?.length) {
    if (!ctx.destinationCountry || !c.destinationCountry.includes(ctx.destinationCountry)) return false
  }
  if (typeof c.weightGramsMin === 'number') {
    if (ctx.weightGrams == null || ctx.weightGrams < c.weightGramsMin) return false
  }
  if (typeof c.weightGramsMax === 'number') {
    if (ctx.weightGrams == null || ctx.weightGrams > c.weightGramsMax) return false
  }
  if (typeof c.orderTotalCentsMin === 'number') {
    if (ctx.orderTotalCents == null || ctx.orderTotalCents < c.orderTotalCentsMin) return false
  }
  if (typeof c.orderTotalCentsMax === 'number') {
    if (ctx.orderTotalCents == null || ctx.orderTotalCents > c.orderTotalCentsMax) return false
  }
  if (typeof c.itemCountMin === 'number' && ctx.itemCount < c.itemCountMin) return false
  if (typeof c.itemCountMax === 'number' && ctx.itemCount > c.itemCountMax) return false
  if (typeof c.isPrime === 'boolean' && ctx.isPrime !== c.isPrime) return false
  if (typeof c.hasHazmat === 'boolean' && ctx.hasHazmat !== c.hasHazmat) return false
  if (c.skuMatch?.skus?.length) {
    const ctxSet = new Set(ctx.skus.map((s) => s.toUpperCase()))
    const required = c.skuMatch.skus.map((s) => s.toUpperCase())
    if (c.skuMatch.mode === 'all') {
      if (!required.every((s) => ctxSet.has(s))) return false
    } else {
      if (!required.some((s) => ctxSet.has(s))) return false
    }
  }
  if (c.orderTags?.length && !c.orderTags.some((id) => ctx.tagIds?.includes(id))) return false
  return true
}

/** A rule as the walk reads it. */
export interface WalkRule { id: string; name: string; conditions: unknown; actions: unknown }

/** The active rules in the order they are checked. */
export const activeShippingRules = (): Promise<WalkRule[]> => prisma.shippingRule.findMany({
  where: { isActive: true },
  orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  select: { id: true, name: true, conditions: true, actions: true },
})

/** Pure: the first rule whose conditions match, with its actions; null = none does. */
export function firstMatch(rules: readonly WalkRule[], ctx: RuleOrderContext): AppliedRule | null {
  const rule = rules.find((r) => matchConditions((r.conditions ?? {}) as RuleConditions, ctx))
  return rule ? { ruleId: rule.id, ruleName: rule.name, actions: (rule.actions ?? {}) as RuleActions } : null
}

/**
 * The carrier and the service a new shipment gets: the rule's, or the default carrier with no service. A service without a
 * carrier is ignored (the editor says so).
 */
export function serviceOfRule(applied: AppliedRule | null): { carrierCode: string; serviceCode: string | null } {
  const carrierCode = applied?.actions.preferCarrierCode
  return carrierCode ? { carrierCode, serviceCode: applied.actions.preferServiceCode ?? null } : { carrierCode: 'SENDCLOUD', serviceCode: null }
}

/** The rule's counter ("Matched 14 times"): never in the way of the shipment, so nobody waits for it. */
export function countRuleMatch(ruleId: string, times = 1): void {
  void prisma.shippingRule
    .update({ where: { id: ruleId }, data: { lastFiredAt: new Date(), triggerCount: { increment: times } } })
    .catch(() => {
      /* don't break shipment-create on a counter blip */
    })
}

/**
 * Walk active rules ASC by priority, return the first match's
 * actions. Bumps the matched rule's lastFiredAt + triggerCount in a
 * fire-and-forget update (we don't await — a counter write failing
 * shouldn't block shipment creation).
 */
export async function applyShippingRules(
  ctx: RuleOrderContext,
): Promise<AppliedRule | null> {
  const applied = firstMatch(await activeShippingRules(), ctx)
  if (applied) countRuleMatch(applied.ruleId)
  return applied
}

export const __test = { matchConditions }
