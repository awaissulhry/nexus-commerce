/**
 * A press of a person on a real PostgreSQL with more than one connection (PGlite has one, so nothing can overlap there): the
 * stop and the worker at the same moment, a rule and a person at the same moment, a press while its lines are still being
 * queued, and a press of ten thousand lines. Amazon is a map (test-support/low-bid-world.ts). Runs with
 * NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs). Every name is made up.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { amazonMock, atAmazon, closeWorld, db, dbMock, gateMock, inside, nexus, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { bulkUpdateAdTargetBids, stopPress, updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { closePress, inPress, personsWindow } = await import('./person-window.js')
const { recordPress } = await import('./press-record.js')
const { stopLeftPresses } = await import('./left-presses.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')

const PERSON = 'user:u-1' as const, RULE = 'automation:c0123456789abcdefghijklmn' as const
const drain = () => inside(() => drainAdsSyncOnce(500))
const statuses = async () => Object.fromEntries((await inside(() => db().outboundSyncQueue.groupBy({ by: ['syncStatus'], _count: true }))).map((r) => [r.syncStatus, r._count]))
/** One press over these bids; answers its id. */
const press = (entries: Array<{ adTargetId: string; bidCents: number }>) => inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => {
  const id = personsWindow()!.press.id
  await bulkUpdateAdTargetBids({ entries, actor: PERSON, manual: true, stopWindow: 'person' })
  return id
}))
const due = (at: Date) => inside(() => db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { holdUntil: at } }))

describe.skipIf(!concurrentDatabaseUrl())('a press, many hands at once', () => {
  vi.setConfig({ testTimeout: 300_000 })
  beforeAll(async () => { world.database = await concurrentDatabase({ maxConnections: 8 }) }, 180_000)
  afterAll(closeWorld, 60_000)
  beforeEach(resetWorld)

  it('the stop and two workers at the last moment: all of it was stopped, or all of it is sent; never half, never twice', async () => {
    let stopped = 0, sent = 0
    for (let round = 0; round < 30; round++) {
      await resetWorld()
      const id = await press([{ adTargetId: 't1', bidCents: 50 }, { adTargetId: 't2', bidCents: 70 }])
      await due(new Date(Date.now() + 12))
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
      const [answer] = await Promise.all([wait(round % 14).then(() => inside(() => stopPress(id))), wait(12).then(drain), wait(13).then(drain)])
      // Two workers on one bid: one of them puts it off for a moment, and it goes with the next look.
      for (let look = 0; look < 5 && !answer.ok && world.sent.length < 2; look++) {
        await inside(() => db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { holdUntil: new Date(Date.now() - 1_000), nextRetryAt: null } })); await drain()
      }
      await drain()
      const now = await nexus()
      if (answer.ok) { stopped++; expect([answer.count, world.sent, now.t1, now.t2]).toEqual([2, [], [35, null], [60, null]]); expect(await statuses()).toEqual({ CANCELLED: 2 }) }
      else { sent++; expect(answer.error).toBe('one_has_left'); expect(await statuses()).toEqual({ SUCCESS: 2 }); expect(atAmazon()).toMatchObject({ t1: 50, t2: 70 }); expect(world.sent).toHaveLength(2); expect([now.t1, now.t2]).toEqual([[50, null], [70, null]]) }
    }
    console.log(`[person-press] stopped ${stopped}, sent ${sent}`)
    expect(stopped + sent).toBe(30)
  })

  it('a person and a rule write the same bid at the same moment, in any order: the person\'s bid is what arrives', async () => {
    for (let round = 0; round < 25; round++) {
      await resetWorld()
      const person = () => inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { bidCents: 20 }, actor: PERSON, manual: true }))
      const rule = () => inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { bidCents: 55 }, actor: RULE }))
      const [p] = await Promise.all(round % 2 ? [person(), rule(), rule()] : [person(), rule()]); expect(p.ok).toBe(true)
      await due(new Date(Date.now() - 1_000)); await drain(); await drain()
      expect([atAmazon().t2, (await nexus()).t2]).toEqual([20, [20, null]])
    }
  })

  it('a stop at any moment while the lines are being queued: every line goes back, and none is added after it', async () => {
    let early = 0
    for (let round = 0; round < 25; round++) {
      await resetWorld()
      await inside(() => db().adTarget.createMany({ data: Array.from({ length: 12 }, (_, k) => ({ id: `b${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${k}`, externalTargetId: `X-b${k}`, bidCents: 50 })) as never }))
      let began = (_id: string) => undefined as void; const id = new Promise<string>((done) => { began = done })
      const pressed = inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => {
        began(personsWindow()!.press.id)
        return bulkUpdateAdTargetBids({ entries: Array.from({ length: 12 }, (_, k) => ({ adTargetId: `b${k}`, bidCents: 60 })), actor: PERSON, manual: true, stopWindow: 'person' })
      }))
      const pressId = await id; await new Promise((done) => setTimeout(done, round * 14))
      const [stopped, out] = await Promise.all([inside(() => stopPress(pressId)), pressed])
      expect(stopped.ok).toBe(true); expect(stopped.count).toBe(out.applied); if (out.applied < 12) early++
      expect(await inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'PENDING' } }))).toBe(0)
      expect(await inside(() => db().adTarget.count({ where: { id: { startsWith: 'b' }, bidCents: 50 } }))).toBe(12)
      await drain(); expect(world.sent).toEqual([])
    }
    console.log(`[person-press] stopped before the last line: ${early} of 25`); expect(early).toBeGreaterThan(0)
  })

  it('one id, sent twice at once, is one press; a press that closes while it is taken for left behind is one or the other', async () => {
    const press = (id: string) => ({ id, by: PERSON, openUntil: new Date(Date.now() + 3_600_000), waiting: [], stopUntil: null })
    expect((await Promise.all(Array.from({ length: 6 }, () => inside(() => recordPress(press('press_same')))))).sort()).toEqual(['new', 'used', 'used', 'used', 'used', 'used'])
    for (let round = 0; round < 12; round++) {
      await resetWorld()
      let left = Promise.resolve({ stopped: 0 })
      await inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => {
        await bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 50 }, { adTargetId: 't2', bidCents: 70 }], actor: PERSON, manual: true, stopWindow: 'person' })
        await db().adPress.updateMany({ where: { id: personsWindow()!.press.id }, data: { aliveAt: new Date(Date.now() - 3_600_000) } })
        left = inside(() => stopLeftPresses()); await new Promise((done) => setTimeout(done, round))
      }))
      const { stopped } = await left, now = await nexus()
      expect([await statuses(), now.t1, now.t2]).toEqual(stopped ? [{ CANCELLED: 2 }, [35, null], [60, null]] : [{ PENDING: 2 }, [50, null], [70, null]])
    }
  })

  it('a stop and its press at the same moment: the press is refused as stopped, or it is there and stopped; never one that goes on', async () => {
    const who = { id: 'u-1', may: () => true }, wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
    let first = 0
    for (let round = 0; round < 40; round++) {
      const press = { id: randomUUID(), by: PERSON, openUntil: new Date(Date.now() + 3_600_000), waiting: [], stopUntil: null }
      const [answer, record] = await Promise.all([wait(round % 5).then(() => inside(() => stopPress(press.id, who))), wait((round * 7) % 30).then(() => inside(() => recordPress(press)))])
      expect(answer).toMatchObject({ ok: true, count: 0 }); expect(['new', 'stopped']).toContain(record); if (record === 'stopped') first++
      expect(await inside(() => db().adPress.count({ where: { id: press.id, stoppedAt: { not: null } } }))).toBe(1)
    }
    console.log(`[person-press] the stop was first ${first} of 40`)
  })
  it('a yes that is marked while it is stopped: a question that reads as answered has something behind it', async () => {
    const { applySuggestion } = await import('./ads-suggestion-decide.service.js'), ruleId = RULE.split(':')[1]!
    let taken = 0
    for (let round = 0; round < 25; round++) {
      await resetWorld()
      await inside(async () => {
        await db().adsRuleSuggestion.deleteMany({}); await db().automationRule.create({ data: { id: ruleId, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } as never })
        for (const [t, value] of [['t1', 0.5], ['t2', 0.7]] as const) await db().adsRuleSuggestion.create({ data: { id: `q-${t}`, ruleId, ruleName: 'Test rule', marketplace: 'IT', entityType: 'AD_TARGET', entityId: t, proposedAction: { type: 'bid_apply', op: 'set', value, adTargetId: t }, proposedKey: t } as never })
      })
      let opened = (_id: string) => undefined as void; const open = new Promise<string>((done) => { opened = done })
      const pressed = inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => { opened(personsWindow()!.press.id); await Promise.all(['q-t1', 'q-t2'].map((id) => applySuggestion(id, {}, PERSON, { stopWindow: 'person' }))) }))
      const id = await open; await new Promise((done) => setTimeout(done, round * 12)); const answer = await inside(() => stopPress(id)); await pressed
      expect(answer).toMatchObject({ ok: true }); taken += answer.count
      const { PENDING = 0 } = await statuses(), now = await nexus()
      expect([PENDING, now.t1, now.t2, await inside(() => db().adsRuleSuggestion.count({ where: { status: 'applied' } }))]).toEqual([0, [35, null], [60, null], 0])
    }
    console.log(`[person-press] lines taken back ${taken}`); expect(taken).toBeGreaterThan(0)
  })
  it('while a press is still being queued, a worker takes none of its lines; two stops of one press at once take it back once', async () => {
    const id = await inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => {
      const mine = personsWindow()!.press
      await bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 50 }], actor: PERSON, manual: true, stopWindow: 'person' }); await drain(); expect(world.sent).toEqual([])
      await bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't2', bidCents: 70 }], actor: PERSON, manual: true, stopWindow: 'person' }); await drain(); expect(world.sent).toEqual([])
      return mine.id
    }))
    const both = await Promise.all([inside(() => stopPress(id)), inside(() => stopPress(id))])
    expect(both.map((r) => r.ok).sort()).toEqual([false, true]); expect((await nexus()).t1).toEqual([35, null]); expect((await nexus()).t2).toEqual([60, null])
  })

  it('ten thousand lines: one time for all when it closes, and one stop takes them all back', async () => {
    const N = 10_000
    const mine = { id: 'press_big', by: PERSON, openUntil: new Date(Date.now() + 3_600_000), waiting: [] as Array<{ id: string; syncType: string }>, stopUntil: null as Date | null }
    // As the bulk leaves them: the bid in Nexus, its queue row, its typed row, its log and its history line.
    await inside(async () => {
      const run = (sql: string, ...values: unknown[]) => db().$executeRawUnsafe(sql, ...values)
      const ws = (await db().adTarget.findUniqueOrThrow({ where: { id: 't1' }, select: { workspaceId: true } })).workspaceId
      const each = (n: number) => Array.from({ length: n }, (_, k) => k)
      await db().adTarget.createMany({ data: each(N).map((k) => ({ id: `b${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${k}`, externalTargetId: `X-b${k}`, bidCents: 60 })) as never })
      await run(`INSERT INTO "OutboundSyncQueue" (id, "workspaceId", "targetChannel", "syncStatus", "syncType", payload, "holdUntil", "updatedAt")
        SELECT 'q' || k, $1, 'AMAZON', 'PENDING', 'AD_BID_UPDATE', jsonb_build_object('entityType', 'AD_TARGET', 'entityId', 'b' || k, 'actor', 'user:u-1', 'manual', true, 'pressId', 'press_big', 'fieldChanges', '[]'::jsonb), $2, now() FROM generate_series(0, ${N - 1}) k`, ws, mine.openUntil)
      await db().adMutation.createMany({ data: each(N).map((k) => ({ entityType: 'AD_TARGET', entityId: `b${k}`, field: 'bid', previousValue: '50', intendedValue: '60', state: 'PENDING', actor: PERSON, changeSetId: 'press_big', outboundQueueId: `q${k}`, holdUntil: mine.openUntil, idempotencyKey: `q${k}:bid` })) })
      await db().advertisingActionLog.createMany({ data: each(N).map((k) => ({ userId: PERSON, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: `b${k}`, payloadBefore: { bidCents: 50 }, payloadAfter: { bidCents: 60 }, outboundQueueId: `q${k}`, amazonResponseStatus: 'PENDING' })) as never })
      await db().campaignBidHistory.createMany({ data: each(N).map((k) => ({ entityType: 'AD_TARGET', entityId: `b${k}`, campaignId: 'c', field: 'bid', oldValue: '50', newValue: '60', changedBy: PERSON })) })
      mine.waiting = each(N).map((k) => ({ id: `q${k}`, syncType: 'AD_BID_UPDATE' }))
    })
    let t = performance.now(); await inside(() => closePress(mine)); const closed = performance.now() - t
    expect(await inside(() => db().outboundSyncQueue.groupBy({ by: ['holdUntil'], _count: true }))).toEqual([{ holdUntil: mine.stopUntil, _count: N }]); expect(world.jobs).toHaveLength(N)
    t = performance.now(); const answer = await inside(() => stopPress('press_big')); const took = performance.now() - t
    console.log(`[person-press] ${N} lines: closed in ${Math.round(closed)} ms, stopped in ${Math.round(took)} ms`)
    // How long it takes is only printed: what counts, still waiting or not, is decided with the lines locked, at its start.
    expect(answer).toMatchObject({ ok: true, count: N })
    expect(await inside(() => db().adTarget.count({ where: { id: { startsWith: 'b' }, bidCents: 50 } }))).toBe(N); expect(await inside(() => db().campaignBidHistory.count())).toBe(0)
    expect(await inside(() => db().adMutation.groupBy({ by: ['state'], _count: true }))).toEqual([{ state: 'CANCELLED', _count: N }])
  })
})
