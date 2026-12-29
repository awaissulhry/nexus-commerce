/** The list of listing rules: only its own domain, what each rule sends, and its newest run. PGlite; every name is invented. */
import { afterAll, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); state.db = await formulaDatabase(); return { default: state.db.client } })
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { listListingRules, liveChangesOf } from './rule-list.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
afterAll(async () => { await state.db?.close() })
it('🔴 every listing rule with its last run; a rule of another part is not in it', () => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
  const make = (name: string, domain: string, enabled: boolean, type: string) => prisma.automationRule.create({ data: { name, domain, trigger: 'price_diverged', enabled, actions: [{ type }] } })
  const price = await make('Price', 'listings', true, 'sync_price_to_marketplaces'); await make('Never ran', 'listings', false, 'log_only'); await make('Other', 'bulk-operations', true, 'log_only')
  for (const [day, status, sku] of [[1, 'FAILED', 'T-1'], [3, 'SUCCESS', 'T-2'], [2, 'NO_MATCH', 'T-3']] as const) await prisma.automationRuleExecution.create({ data: { ruleId: price.id, triggerData: { product: { sku } }, actionResults: [], dryRun: false, status, startedAt: new Date(Date.UTC(2026, 11, day)) } })
  const rules = await listListingRules({})
  expect(rules.map((r) => [r.name, r.enabled, r.lastRun?.status ?? null, r.lastRun?.sku ?? null])).toEqual([['Price', true, 'SUCCESS', 'T-2'], ['Never ran', false, null, null]])
  expect(rules[0].changes).toEqual({ prices: true, stock: false, texts: false }); expect(rules[0].lastRun).not.toHaveProperty('triggerData')
  expect((await listListingRules({ enabled: false })).map((r) => r.name)).toEqual(['Never ran']); expect(liveChangesOf('x')).toEqual({ prices: false, stock: false, texts: false })
}))
