/** The rules of the domain "listings" with what each one did last, for Bulk operations › Automation › Listing rules. */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

export interface LastRun { id: string; status: string; dryRun: boolean; startedAt: Date; actionResults: unknown; errorMessage: string | null; /** The product this run looked at. */ sku: string | null }
const skuOf = (data: unknown): string | null => { const sku = ((data as { product?: { sku?: unknown } } | null)?.product)?.sku; return typeof sku === 'string' ? sku : null }
/** What a rule sends to the channels when it runs, read from its steps. */
export function liveChangesOf(actions: unknown): { prices: boolean; stock: boolean; texts: boolean } {
  const kinds = new Set((Array.isArray(actions) ? actions : []).map((a) => (a as { type?: unknown } | null)?.type))
  return { prices: kinds.has('sync_price_to_marketplaces'), stock: kinds.has('sync_inventory_to_marketplaces'), texts: kinds.has('cascade_translate_content') }
}
export async function listListingRules(q: { enabled?: boolean; trigger?: string; limit?: number }) {
  const where: Prisma.AutomationRuleWhereInput = { domain: 'listings', ...(q.enabled === undefined ? {} : { enabled: q.enabled }), ...(q.trigger ? { trigger: q.trigger } : {}) }
  const rules = await prisma.automationRule.findMany({ where, orderBy: [{ enabled: 'desc' }, { updatedAt: 'desc' }], take: Math.min(Math.max(q.limit ?? 100, 1), 500) })
  // One small read for each rule, by the index on rule and time; eight at once.
  const last = new Map<string, LastRun | null>()
  for (let i = 0; i < rules.length; i += 8) await Promise.all(rules.slice(i, i + 8).map(async (r) => {
    const run = await prisma.automationRuleExecution.findFirst({ where: { ruleId: r.id }, orderBy: { startedAt: 'desc' }, select: { id: true, status: true, dryRun: true, startedAt: true, actionResults: true, errorMessage: true, triggerData: true } })
    last.set(r.id, run && (({ triggerData, ...rest }) => ({ ...rest, sku: skuOf(triggerData) }))(run))
  }))
  return rules.map((r) => ({ ...r, changes: liveChangesOf(r.actions), lastRun: last.get(r.id) ?? null }))
}
