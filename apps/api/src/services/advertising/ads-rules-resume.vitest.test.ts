/**
 * Switching rules on again after "all off" takes each rule through the check of the level dial. It used to switch every rule
 * on at the level it had, also one that may not stand on Auto (no proof yet), and one that a person had switched off.
 * On a real PostgreSQL (PGlite).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) as unknown }) }
})
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const rule = (name: string, over: object) => database.client.automationRule.create({
  data: { name, domain: 'advertising', trigger: 'SCHEDULE', conditions: [], actions: [{ type: 'adjust_ad_budget', percent: -10 }], enabled: false, dryRun: false, autonomyLevel: 'PROPOSE', ...over } as never, select: { id: true },
})
const now = async (id: string) => { const r = await inside(() => database.client.automationRule.findUniqueOrThrow({ where: { id }, select: { enabled: true, autonomyLevel: true, dryRun: true } })); return [r.enabled, r.autonomyLevel, r.dryRun] }

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() }, 30_000)
beforeEach(() => inside(async () => { await database.client.advertisingActionLog.deleteMany({}); await database.client.automationRule.deleteMany({}) }))

describe('switching ads rules on again', () => {
  it('Ask me and Watch come back; Auto without proof and a rule that was off stay off, each with its reason', async () => {
    const { resumeAdsRules } = await import('./ads-rule-crud.service.js')
    const [ask, watch, auto, off] = await inside(() => Promise.all([rule('Asks', {}), rule('Watches', { autonomyLevel: 'OBSERVE' }), rule('Alone', { autonomyLevel: 'AUTO' }), rule('Was off', { autonomyLevel: 'OFF' })]))
    const out = await inside(() => resumeAdsRules([ask!.id, watch!.id, auto!.id, off!.id, 'nobody'], 'user:ada' as never))
    expect(out.resumed).toBe(2)
    expect(new Map(out.refused.map((r) => [r.ruleId, r.error]))).toEqual(new Map([['nobody', 'not_found'], [auto!.id, 'gate_not_open'], [off!.id, 'was_off']]))
    expect(await Promise.all([ask!.id, watch!.id, auto!.id, off!.id].map(now))).toEqual([[true, 'PROPOSE', true], [true, 'OBSERVE', true], [false, 'AUTO', false], [false, 'OFF', false]])
    const log = await inside(() => database.client.advertisingActionLog.findMany({ select: { userId: true, actionType: true, entityId: true } }))
    expect(log.map((l) => l.entityId).sort()).toEqual([ask!.id, watch!.id].sort())
    expect(new Set(log.map((l) => `${l.userId} ${l.actionType}`))).toEqual(new Set(['user:ada set_rule_autonomy']))
  })
  it('a rule that is on already is left as it is', async () => {
    const { resumeAdsRules } = await import('./ads-rule-crud.service.js')
    const on = await inside(() => rule('Runs', { enabled: true, autonomyLevel: 'AUTO', dryRun: false }))
    expect(await inside(() => resumeAdsRules([on.id], 'user:ada' as never))).toEqual({ ok: true, resumed: 0, refused: [] })
    expect(await now(on.id)).toEqual([true, 'AUTO', false])
  })
})
