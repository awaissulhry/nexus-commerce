/**
 * The rules of before ("pricing rules": match low, a percent below, cost plus …) in their old words, for the old routes and
 * for Claude's `set-pricing-rule` / `pricing-rules`. They live in the ONE table of rules, `RepricingRule`, beside the rules
 * of Pricing › Auto-pricing (`auto/`); `auto/old-rules.ts` copied them. A rule only suggests a price.
 *
 *   listPricingRules              GET /api/pricing-rules
 *   listPricingRulesForVariation  GET /api/pricing-rules/variation/:variationId
 *   createPricingRule             POST /api/pricing-rules
 *   updatePricingRule             PUT /api/pricing-rules/:id
 *   deactivatePricingRule         DELETE /api/pricing-rules/:id
 *   readRepricerStatus            GET /api/pricing/repricer-status
 * A refusal is a PricingRuleError with the status and the sentence the route answers with.
 */
import type { Prisma, RepricingRule } from '@prisma/client'
import prisma from '../../db.js'
import { copyOldRules, fromOld, OLD_TYPES, toOld, type OldSettings } from './auto/old-rules.js'
import { KINDS, type RuleKind } from './auto/rules.js'

/** A rule in the words of before: what the old routes and Claude's tools speak. */
export interface PricingRuleView {
  id: string; name: string; type: string; description: string | null; priority: number
  minMarginPercent: string | null; maxMarginPercent: string | null; parameters: Record<string, unknown>
  isActive: boolean; productIds: string[]; createdAt: Date; updatedAt: Date
}
const text = (value: number | null) => (value === null ? null : String(value))
function view(r: RepricingRule): PricingRuleView {
  const old = toOld(r)
  return {
    id: r.id, name: r.name ?? KINDS[r.strategy as RuleKind]?.name ?? r.strategy, type: old.type, description: r.notes, priority: r.place, minMarginPercent: text(old.minMarginPercent), maxMarginPercent: text(old.maxMarginPercent),
    parameters: old.parameters, isActive: r.enabled, productIds: r.productIds, createdAt: r.createdAt, updatedAt: r.updatedAt,
  }
}

/** GET /api/pricing-rules — the rules of Pricing › Auto-pricing that are for many products, the first one first. */
export async function listPricingRules(): Promise<PricingRuleView[]> {
  await copyOldRules()
  const rules = await prisma.repricingRule.findMany({ where: { productId: null, removedAt: null }, orderBy: [{ place: 'asc' }, { createdAt: 'asc' }] })
  return rules.map(view)
}

/** One rule, also one that was taken away. */
export async function pricingRule(id: string): Promise<PricingRuleView | null> {
  await copyOldRules()
  const rule = await prisma.repricingRule.findFirst({ where: { id, productId: null } })
  return rule && view(rule)
}

/** GET /api/pricing-rules/variation/:variationId — the rules that are on and name the product of one old variation. */
export async function listPricingRulesForVariation(variationId: string) {
  const variation = await prisma.productVariation.findUnique({ where: { id: variationId }, select: { productId: true } })
  if (!variation) return []
  return (await listPricingRules()).filter((r) => r.isActive && r.productIds.includes(variation.productId))
}

/** GET /api/pricing/repricer-status — the repricer switches this process sees, and its latest five ticks. */
export async function readRepricerStatus() {
  const recent = await prisma.auditLog.findMany({
    where: { entityType: 'RepricerRun' },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      id: true,
      entityId: true,
      action: true,
      after: true,
      createdAt: true,
    },
  })
  // Server can't reliably read the env vars on the client without
  // exposing them, but it CAN tell the client what state THIS process
  // sees — and that's what matters for "is the cron firing?".
  const liveMode = process.env.NEXUS_REPRICER_LIVE === '1'
  const cronEnabled = process.env.NEXUS_ENABLE_PRICING_CRON === '1'
  const thresholdPct = Math.max(
    0,
    Number(process.env.NEXUS_REPRICER_THRESHOLD_PCT ?? '1'),
  )
  return {
    config: { cronEnabled, liveMode, thresholdPct },
    ticks: recent.map((r) => {
      const after = (r.after ?? {}) as any
      return {
        runId: r.entityId,
        action: r.action,
        occurredAt: r.createdAt,
        liveMode: after.liveMode ?? false,
        snapshotsScanned: after.snapshotsScanned ?? 0,
        enqueued: after.enqueued ?? 0,
        dryRunWouldEnqueue: after.dryRunWouldEnqueue ?? 0,
        skippedSubThreshold: after.skippedSubThreshold ?? 0,
        durationMs: after.durationMs ?? 0,
      }
    }),
  }
}

// ── 08 S12 — the writes ─────────────────────────────────────────────────────────────────────────────────

export const PRICING_RULE_TYPES = OLD_TYPES
const VALID_TYPES = new Set<string>(PRICING_RULE_TYPES)

export class PricingRuleError extends Error {
  constructor(readonly status: 400 | 404, message: string) {
    super(message)
    this.name = 'PricingRuleError'
  }
}

export interface PricingRuleInput {
  name?: string
  type?: string
  description?: string
  priority?: number
  minMarginPercent?: number | null
  maxMarginPercent?: number | null
  parameters?: Record<string, unknown>
  productIds?: string[]
  variationIds?: string[]
  isActive?: boolean
}

/**
 * The old routes: a list of products that is there and empty is refused. The table keeps "all products" as an empty list, so a caller
 * that lost its list made one rule for every product. Left out: all products (a new rule), or as it was (a change).
 */
export function refuseEmptyProducts(body: Pick<PricingRuleInput, 'productIds' | 'variationIds'>): void {
  if ([body.productIds, body.variationIds].some((ids) => ids !== undefined && !ids?.length) && !body.productIds?.length && !body.variationIds?.length) {
    throw new PricingRuleError(400, 'This rule names no product. Name the products, or leave the list out for all of them.')
  }
}

const settingsOf = (r: PricingRuleView): OldSettings => ({ type: r.type, parameters: r.parameters, minMarginPercent: r.minMarginPercent === null ? null : Number(r.minMarginPercent), maxMarginPercent: r.maxMarginPercent === null ? null : Number(r.maxMarginPercent) })
const record = (r: PricingRuleView) => ({ name: r.name, type: r.type, priority: r.priority, minMarginPercent: r.minMarginPercent, maxMarginPercent: r.maxMarginPercent, parameters: r.parameters, isActive: r.isActive, productIds: r.productIds })
const audit = (tx: Prisma.TransactionClient, action: string, id: string, before: object | null, after: object, metadata?: object) =>
  tx.auditLog.create({ data: { entityType: 'RepricingRule', entityId: id, action, before: before as never, after: after as Prisma.InputJsonValue, ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}) } })

/** Create a rule with its audit row, in one transaction. It is on: it suggests prices from the next look, never changes one. */
export async function createPricingRule(body: PricingRuleInput): Promise<PricingRuleView> {
  if (!body.name || typeof body.name !== 'string') throw new PricingRuleError(400, 'name is required')
  if (!body.type || !VALID_TYPES.has(body.type)) {
    throw new PricingRuleError(400, `type must be one of ${[...VALID_TYPES].join(', ')}`)
  }
  const variations = body.variationIds?.length ? await prisma.productVariation.findMany({ where: { id: { in: body.variationIds } }, select: { productId: true } }) : []
  // Sizes that Nexus does not find are no product, never every product.
  if (body.variationIds?.length && !variations.length && !body.productIds?.length) throw new PricingRuleError(400, 'Nexus does not find these sizes. No rule was made.')
  const { strategy, params } = fromOld({ type: body.type, parameters: body.parameters ?? {}, minMarginPercent: body.minMarginPercent ?? null, maxMarginPercent: body.maxMarginPercent ?? null })
  return prisma.$transaction(async (tx) => {
    const created = view(await tx.repricingRule.create({ data: {
      channel: 'MANY', strategy, params: params as Prisma.InputJsonValue, name: body.name, notes: body.description ?? null, place: Number.isFinite(body.priority) ? Number(body.priority) : 100, enabled: true,
      productIds: [...new Set([...(body.productIds ?? []), ...variations.map((v) => v.productId)])],
    } }))
    await audit(tx, 'create_rule', created.id, null, record(created))
    return created
  })
}

/** Update a rule's fields (partial), with before and after on its audit row, in one transaction. */
export async function updatePricingRule(id: string, body: PricingRuleInput): Promise<PricingRuleView> {
  if (body.type !== undefined && !VALID_TYPES.has(body.type)) throw new PricingRuleError(400, `type must be one of ${[...VALID_TYPES].join(', ')}`)
  const before = await pricingRule(id)
  if (!before) throw new PricingRuleError(404, 'rule not found')
  const old = settingsOf(before)
  const changed = body.type !== undefined || body.parameters !== undefined || body.minMarginPercent !== undefined || body.maxMarginPercent !== undefined
  const next = changed ? fromOld({ type: body.type ?? old.type, parameters: body.parameters ?? old.parameters, minMarginPercent: body.minMarginPercent === undefined ? old.minMarginPercent : body.minMarginPercent, maxMarginPercent: body.maxMarginPercent === undefined ? old.maxMarginPercent : body.maxMarginPercent }) : null
  // A rule made on the new page (win the Buy Box …) has no old type: its settings are changed there.
  if (next && !VALID_TYPES.has(body.type ?? old.type)) throw new PricingRuleError(400, 'This rule is of a kind that is changed in Pricing, Auto-pricing.')
  return prisma.$transaction(async (tx) => {
    const updated = view(await tx.repricingRule.update({ where: { id }, data: {
      ...(body.name !== undefined ? { name: body.name } : {}), ...(body.description !== undefined ? { notes: body.description } : {}), ...(body.priority !== undefined && Number.isFinite(body.priority) ? { place: Number(body.priority) } : {}),
      ...(next ? { strategy: next.strategy, params: next.params as Prisma.InputJsonValue } : {}), ...(body.isActive !== undefined ? { enabled: body.isActive, ...(body.isActive ? { removedAt: null } : {}) } : {}), ...(body.productIds !== undefined ? { productIds: [...new Set(body.productIds)] } : {}),
    } }))
    await audit(tx, 'update_rule', id, record(before), record(updated))
    return updated
  })
}

/** DELETE of the old route: the rule is switched off and stays in the list. */
export async function deactivatePricingRule(id: string): Promise<PricingRuleView> {
  const before = await pricingRule(id)
  if (!before) throw new PricingRuleError(404, 'rule not found')
  return prisma.$transaction(async (tx) => {
    const updated = view(await tx.repricingRule.update({ where: { id }, data: { enabled: false } }))
    await audit(tx, 'update_rule', id, { isActive: before.isActive }, { isActive: false }, { ruleName: before.name })
    return updated
  })
}
