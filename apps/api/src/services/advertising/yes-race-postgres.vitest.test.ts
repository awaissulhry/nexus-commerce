/**
 * One question, many hands at once, on a real PostgreSQL with more than one connection (PGlite has one, so nothing can overlap there):
 * two people say yes, one says yes and one no, the rule looks again while a yes is on its way, and Nexus looks for yeses left behind.
 * Whatever the order: one answer, one step of the bid and of the budget. A yes needs one connection, as every ads write.
 * Runs with NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { OPEN, amazonMock, closeWorld, db, dbMock, gateMock, inside, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const { applySuggestion, dismissSuggestion } = await import('./ads-suggestion-decide.service.js')
const { ACTION_HANDLERS } = await import('../automation-rule.service.js')
await import('./automation-action-handlers.js')
const { inPress } = await import('./person-window.js')
const { settleLeftCards } = await import('./yes-taken.js')
const { stampOf } = await import('./yes-shown.js')

const RULE = 'c0123456789abcdefghijklmn', wait = (ms: number) => new Promise((d) => setTimeout(d, ms))
const raise = { type: 'bid_apply', op: 'incPct', value: 20, adTargetId: 't1' }, more = { type: 'budget_apply', op: 'incPct', value: 20, campaignId: 'c' }, top = { type: 'placement_apply', op: 'incAbs', value: 20, campaignId: 'c', placement: 'PLACEMENT_TOP' }
const CARDS = { bid: [raise, 'AD_TARGET', 't1'], budget: [more, 'CAMPAIGN', 'c'], place: [top, 'CAMPAIGN', 'c'] } as const
type Id = keyof typeof CARDS
const IDS = Object.keys(CARDS) as Id[]
/** A look of the rule, as ads-suggestions.service.ts writes it. */
const look = (id: Id) => inside(async () => {
  const [action, entityType, entityId] = CARDS[id], r = await (ACTION_HANDLERS[action.type] as any)(action, {}, { dryRun: true, ruleId: RULE }), proposedAction = { ...action, ...(r.output ?? {}) }
  if (!(await db().adsRuleSuggestion.updateMany({ where: { id, status: 'pending' }, data: { proposedAction, lastSeenAt: new Date() } })).count) await db().adsRuleSuggestion.createMany({ data: [{ id, ruleId: RULE, ruleName: 'Test rule', marketplace: 'IT', entityType, entityId, entityName: entityId, proposedAction, proposedKey: id, status: 'pending' }], skipDuplicates: true })
})
const SAW = { bid: { now: 35, next: 42 }, budget: { now: 2000, next: 2400 }, place: { now: 0, next: 20 } }
const yes = (id: Id, who: string, shown: boolean) => inside(async () => { const card = await db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } }); return inPress({ stopWindow: 'person' }, `user:${who}`, () => applySuggestion(id, shown ? { shown: { ...SAW[id], stamp: stampOf(card, true) } } : {}, 'operator', { person: `user:${who}`, stopWindow: 'person' })) })
const no = (id: Id) => inside(() => dismissSuggestion(id, 'operator'))
/** What Nexus holds, and what waits for Amazon (a place is written there when its turn comes). */
const now = (id: Id): Promise<number> => inside(async () => id === 'bid' ? (await db().adTarget.findUniqueOrThrow({ where: { id: 't1' } })).bidCents : id === 'budget' ? Math.round(Number((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dailyBudget) * 100)
  : Number((await db().adMutation.findFirst({ where: { field: 'PLACEMENT_TOP', state: 'PENDING' }, orderBy: { createdAt: 'desc' } }))?.intendedValue ?? 0))
const lines = () => inside(() => db().outboundSyncQueue.count({}))
const status = (id: Id) => inside(async () => (await db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } })).status)
const fresh = async () => {
  await resetWorld(); world.gate = () => OPEN
  await inside(async () => { await db().adsRuleSuggestion.deleteMany({}); await db().automationRule.create({ data: { id: RULE, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } as never }) })
  for (const id of IDS) await look(id)
}

describe.skipIf(!concurrentDatabaseUrl())('one question, many hands at once', () => {
  vi.setConfig({ testTimeout: 300_000 })
  beforeAll(async () => { world.database = await concurrentDatabase({ maxConnections: 8 }) }, 180_000)
  afterAll(closeWorld, 60_000)
  beforeEach(fresh)

  it('two people say yes, 0 to 117 ms apart, 40 rounds: one step each, and the other hears that it is answered', async () => {
    for (let k = 0; k < 40; k++) {
      await fresh()
      const r = await Promise.all(IDS.flatMap((id) => [yes(id, 'u-1', k % 2 === 0), wait(k * 3).then(() => yes(id, 'u-2', k % 4 < 2))]))
      for (const [i, id] of IDS.entries()) {
        const two = [r[2 * i]!, r[2 * i + 1]!]
        expect([two.filter((x) => x.ok).length, await now(id), await status(id)], `round ${k}, ${id}: ${two.map((x) => x.error ?? 'yes').join(' | ')}`).toEqual([1, SAW[id].next, 'applied'])
      }
      expect(await lines(), `round ${k}`).toBe(3)
    }
  })
  it('one says yes and one no, 24 rounds: the question says what became of the bid', async () => {
    for (let k = 0; k < 24; k++) {
      await fresh()
      const said = await Promise.all(IDS.map(async (id) => { const [a, b] = await Promise.all([wait((k % 3) * 4).then(() => yes(id, 'u-1', k % 2 === 0)), wait((k % 8) * 3).then(() => no(id))]); return [id, a.ok, b.ok] as const }))
      for (const [id, a, b] of said) expect([a !== b, await status(id), await now(id)], `round ${k}, ${id}`).toEqual([true, a ? 'applied' : 'dismissed', a ? SAW[id].next : SAW[id].now])
    }
  })
  it('the rule looks again, and Nexus looks for yeses left behind, while a yes is on its way, 24 rounds: one step', async () => {
    for (let k = 0; k < 24; k++) {
      await fresh()
      const [r] = await Promise.all([Promise.all(IDS.map((id) => yes(id, 'u-1', true))), ...IDS.map((id) => wait(k * 2).then(() => look(id))), wait(k).then(() => inside(() => settleLeftCards()))])
      for (const [i, id] of IDS.entries()) expect([r[i]!.ok || r[i]!.changed != null, await now(id), await status(id)], `round ${k}, ${id}: ${r[i]!.error ?? 'yes'}`).toEqual(r[i]!.ok ? [true, SAW[id].next, 'applied'] : [true, SAW[id].now, 'pending'])
    }
  })
  it('taken for left behind while it is still at it: either it was done, or it waits again, never both', async () => {
    for (let k = 0; k < 16; k++) {
      await fresh()
      const [r] = await Promise.all([yes('bid', 'u-1', true), wait(k * 3).then(() => inside(() => settleLeftCards(new Date(Date.now() + 10 * 60_000))))]), at = await status('bid'), is = await now('bid')
      expect([at, is], `round ${k}: ${r.error ?? 'yes'}`).toEqual(is === 42 ? ['applied', 42] : ['pending', 35])
    }
  })
})

describe.skipIf(!concurrentDatabaseUrl())('a yes and its one connection', () => {
  vi.setConfig({ testTimeout: 60_000 })
  beforeAll(async () => { world.database = await concurrentDatabase({ maxConnections: 1 }) }, 180_000)
  afterAll(closeWorld, 60_000)
  it('a pool of one: a bid, a budget and a place are answered, and nobody waits for a second one', async () => {
    await fresh()
    for (const id of IDS) expect([(await yes(id, 'u-1', true)).ok, await now(id)], id).toEqual([true, SAW[id].next])
  })
})
