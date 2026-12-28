/**
 * One table of price rules: `RepricingRule`. The rules of `PricingRule` ("pricing rules", suggestions for the price engine)
 * are copied into it once, under the same id, and switched OFF: they never changed or suggested a price anybody saw, so a
 * person switches them on. Runs twice without harm and counts. Nothing else reads or writes `PricingRule`
 * (`pricing-writers.guard.vitest.test.ts`).
 */
import type { Prisma, PricingRule } from '@prisma/client'
import prisma from '../../../db.js'
import type { RuleKind, RuleParams } from './rules.js'

export const MATCH_AMAZON = 'built-in:match-amazon'

export const OLD_TYPES = ['MATCH_LOW', 'PERCENTAGE_BELOW', 'COST_PLUS_MARGIN', 'FIXED_PRICE', 'DYNAMIC_MARGIN'] as const
export type OldType = (typeof OLD_TYPES)[number]
/** What the old settings were called. */
export interface OldSettings { type: string; parameters: Record<string, unknown>; minMarginPercent: number | null; maxMarginPercent: number | null }
export type StoredParams = RuleParams & { before?: OldSettings }

const number = (value: unknown) => { const n = Number(value); return value !== null && value !== undefined && value !== '' && Number.isFinite(n) ? n : null }
/** An old rule in the words of the new ones. */
export function fromOld(old: OldSettings): { strategy: RuleKind; params: StoredParams } {
  const p = old.parameters
  const say = (strategy: RuleKind, params: RuleParams) => ({ strategy, params: { ...params, ...(old.minMarginPercent ? { leaveAtLeast: old.minMarginPercent } : {}), before: old } })
  switch (old.type) {
    case 'PERCENTAGE_BELOW': return say('beat_lowest', { percent: number(p.percentageBelow) ?? number(p.percent) ?? 0 })
    case 'COST_PLUS_MARGIN': return say('cost_plus', { percent: number(p.marginPercent) ?? 100 })
    case 'DYNAMIC_MARGIN': return say('cost_plus', { percent: number(p.targetMargin) ?? number(p.baseMargin) ?? 100 })
    case 'FIXED_PRICE': return say('fixed_price', { amountCents: Math.round((number(p.fixedPrice) ?? 0) * 100) })
    default: return say('beat_lowest', { percent: 0 })
  }
}
/** And back, for the old routes and Claude's tools, which still speak the old words. */
export function toOld(rule: { strategy: string; params: unknown }): OldSettings {
  const params = (rule.params ?? {}) as StoredParams
  if (params.before) return params.before
  const none = { minMarginPercent: null, maxMarginPercent: null }
  switch (rule.strategy) {
    case 'beat_lowest': return params.percent ? { type: 'PERCENTAGE_BELOW', parameters: { percentageBelow: params.percent }, ...none } : { type: 'MATCH_LOW', parameters: {}, ...none }
    case 'cost_plus': return { type: 'COST_PLUS_MARGIN', parameters: { marginPercent: params.percent ?? 100 }, ...none }
    case 'fixed_price': return { type: 'FIXED_PRICE', parameters: { fixedPrice: (params.amountCents ?? 0) / 100 }, ...none }
    default: return { type: rule.strategy.toUpperCase(), parameters: Object.fromEntries(Object.entries(params)), ...none }
  }
}

type Old = PricingRule & { products: Array<{ productId: string }>; variations: Array<{ variation: { productId: string } | null }> }
export async function copyOldRules(): Promise<{ found: number; copied: number }> {
  const lost = await prisma.$queryRaw<Array<{ id: string }>>`SELECT p.id FROM "PricingRule" p WHERE NOT EXISTS (SELECT 1 FROM "RepricingRule" r WHERE r."copiedFrom" = p.id) LIMIT 1000`
  if (!lost.length) return { found: 0, copied: 0 }
  const rows = (await prisma.pricingRule.findMany({
    where: { id: { in: lost.map((r) => r.id) } },
    include: { products: { select: { productId: true } }, variations: { select: { variation: { select: { productId: true } } } } },
  })) as unknown as Old[]
  const { count } = await prisma.repricingRule.createMany({
    skipDuplicates: true,
    data: rows.map((r): Prisma.RepricingRuleCreateManyInput => {
      const old = fromOld({ type: r.type, parameters: (r.parameters ?? {}) as Record<string, unknown>, minMarginPercent: number(r.minMarginPercent), maxMarginPercent: number(r.maxMarginPercent) })
      return {
        id: r.id, copiedFrom: r.id, name: r.name, notes: r.description, channel: 'MANY', enabled: false, strategy: old.strategy, params: old.params as Prisma.InputJsonValue, place: r.priority,
        productIds: [...new Set([...r.products.map((p) => p.productId), ...r.variations.flatMap((v) => v.variation?.productId ?? [])])], createdAt: r.createdAt,
        // It was switched off by a person before: it stays in the list, off.
      }
    }),
  })
  return { found: rows.length, copied: count }
}

/**
 * "Match Amazon" on a listing was a robot of its own: the snapshot repricer wrote one cent under the cheapest seller. It is
 * a rule in the list like the others now, and it only suggests. It appears by itself when a listing has that setting.
 */
export async function haveMatchAmazon(): Promise<void> {
  const known = await prisma.repricingRule.findFirst({ where: { copiedFrom: MATCH_AMAZON }, select: { id: true } })
  if (known) return
  if (!(await prisma.channelListing.findFirst({ where: { pricingRule: 'MATCH_AMAZON', followMasterPrice: true }, select: { id: true } }))) return
  await prisma.repricingRule.createMany({ skipDuplicates: true, data: [{ copiedFrom: MATCH_AMAZON, name: 'Match Amazon', channel: 'MANY', strategy: 'match_amazon', enabled: true, params: {}, place: 50 }] })
}
