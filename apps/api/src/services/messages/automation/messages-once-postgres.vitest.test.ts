/**
 * Automatic messages on a REAL multi-connection PostgreSQL: the scheduler can run twice at the same moment (a deploy, a
 * lease that ended), and a person can press "Pause all" or Send in between. Still: one question per order, one wait, never
 * more than the daily limit, and after a pause nothing planned, no draft and no parcel held.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
import { planAutomatic } from './planner.js'
import { runDue } from './runner.js'
import { createRule, pauseAll, resumeAll, setMode } from './rule-store.js'
import { settleRuns } from './run-store.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const HOUR = 3_600_000
/** Noon of a working day: the hours of the night are not the subject here. */
const NOW = new Date('2026-04-10T10:00:00.000Z')
const LATER = new Date(NOW.getTime() + HOUR / 2)
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const times = <T>(count: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: count }, (_, i) => work(i)))

describe.skipIf(!concurrentDatabaseUrl())(`one question per order (needs ${CONCURRENT_PG_ENV})`, () => {
  const orders = (count: number, address: Record<string, string> = {}) => inside(() => times(count, async () => {
    const id = randomUUID()
    await db().order.create({ data: {
      id, channel: 'SHOPIFY', channelOrderId: `TEST-${id.slice(0, 8)}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Prova Persona', customerEmail: `${id}@example.test`, paidAt: NOW, createdAt: NOW, purchaseDate: NOW, shipByDate: new Date(NOW.getTime() + 48 * HOUR),
      shippingAddress: { AddressLine1: 'Via Prova 1', City: 'Provaville', PostalCode: '00100', CountryCode: 'IT', Phone: '1', ...address }, items: { create: [{ sku: 'T-M', productId: 'once-m', quantity: 1, price: '20.00' }] },
    } as never })
    return id
  }))
  const runs = () => inside(() => db().messageRuleRun.findMany({ select: { orderId: true, kind: true, state: true, reason: true } }))
  const held = () => inside(() => db().order.count({ where: { shipSnoozeRunId: { not: null } } }))
  const messages = () => inside(() => db().buyerMessage.findMany({ select: { runId: true, orderId: true, status: true } }))

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    await inside(async () => {
      await db().product.create({ data: { id: 'once-line', sku: 'ONCE', name: 'Giacca Prova', basePrice: '20.00', isParent: true, productType: 'OUTERWEAR' } as never })
      await db().product.create({ data: { id: 'once-m', sku: 'ONCE-M', name: 'Giacca Prova M', basePrice: '20.00', parentId: 'once-line', productType: 'OUTERWEAR', variantAttributes: { Size: 'M' } } as never })
    })
  }, 180_000)
  afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })
  beforeEach(() => inside(async () => {
    await db().order.deleteMany({})
    await db().messageRule.deleteMany({})
    await db().messageSettings.deleteMany({})
    await setMode({ mode: 'DRAFT' }, 'test')
    await createRule({ kind: 'SIZE_CHECK', isOn: true, dailyCap: 500, scope: { types: ['OUTERWEAR'] } }, 'test')
  }))

  it('🔴 four planners and four runners at once over 30 orders: one run, one wait and one draft each', async () => {
    const ids = await orders(30)
    await times(4, () => inside(() => planAutomatic(NOW)))
    expect((await runs()).map((r) => r.orderId).sort()).toEqual([...ids].sort())
    expect(await held()).toBe(30)
    await times(4, () => inside(() => runDue(LATER)))
    const drafts = await messages()
    expect(drafts).toHaveLength(30)
    expect(new Set(drafts.map((m) => m.orderId)).size).toBe(30)
    expect((await runs()).every((r) => r.state === 'DRAFT')).toBe(true)
  }, 60_000)

  it('🔴 the address and the size at the same moment: exactly one of the two is asked', async () => {
    await inside(() => createRule({ kind: 'ADDRESS_CHECK', isOn: true }, 'test'))
    await orders(20, { AddressLine1: 'Via Prova' })
    await times(4, () => inside(() => planAutomatic(NOW)))
    const all = await runs()
    expect(all).toHaveLength(40)
    const asked = all.filter((r) => r.state === 'PLANNED')
    expect(new Set(asked.map((r) => r.orderId)).size).toBe(20)
    expect(asked).toHaveLength(20)
    expect(all.filter((r) => r.state !== 'PLANNED').every((r) => r.reason === 'ASKED_ALREADY')).toBe(true)
    expect(await held()).toBe(20)
  }, 60_000)

  it('🔴 the daily limit of 5 holds with six runners and 12 due messages', async () => {
    await inside(() => db().messageRule.updateMany({ data: { dailyCap: 5 } }))
    for (let round = 0; round < 6; round++) {
      await inside(() => db().order.deleteMany({}))
      await orders(12)
      await inside(() => planAutomatic(NOW))
      // Half of them read the list the other way round: they stand at different orders when the last place is taken.
      const ids = (await inside(() => db().messageRuleRun.findMany({ orderBy: { id: 'asc' }, select: { id: true } }))).map((r) => r.id)
      const turn = (way: 1 | -1) => inside(() => Promise.all(ids.map((id, i) => db().messageRuleRun.updateMany({ where: { id, state: 'PLANNED' }, data: { plannedFor: new Date(NOW.getTime() + way * i * 1000) } }))))
      await turn(1)
      const first = times(3, () => inside(() => runDue(LATER)))
      await turn(-1)
      await Promise.all([first, times(3, () => inside(() => runDue(LATER)))])
      expect(await messages(), `round ${round}`).toHaveLength(5)
      expect((await runs()).filter((r) => r.state === 'DRAFT')).toHaveLength(5)
    }
  }, 60_000)

  it('🔴 "Pause all" in the middle of planning and writing: nothing is left planned, no draft stands, no parcel is held', async () => {
    for (let round = 0; round < 12; round++) {
      await inside(async () => { await db().order.deleteMany({}); await resumeAll('test') })
      await orders(10)
      if (round % 2) await inside(() => planAutomatic(NOW))
      const pause = (async () => { await new Promise((resolve) => setTimeout(resolve, round * 8)); await inside(() => pauseAll('test')) })()
      await Promise.all([pause, ...(round % 2 ? [inside(() => runDue(LATER)), inside(() => runDue(LATER))] : [inside(() => planAutomatic(NOW)), inside(() => planAutomatic(NOW))]), inside(() => settleRuns(LATER))])
      expect((await runs()).filter((r) => ['PLANNED', 'DRAFT'].includes(r.state)), `round ${round}`).toEqual([])
      expect([await held(), (await messages()).length], `round ${round}`).toEqual([0, 0])
    }
  }, 120_000)
})
