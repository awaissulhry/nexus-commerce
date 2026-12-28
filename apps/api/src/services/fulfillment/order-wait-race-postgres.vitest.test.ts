/**
 * The parcel waits (order-wait.ts) against a label being bought, on a REAL multi-connection PostgreSQL.
 *
 * Asking "does it wait?" and then claiming the label are two steps: a wait that commits between them would be passed by, and
 * a label bought for a parcel the buyer may still change. Both sides lock the order's row, so one of them always loses:
 * either the label is claimed and the wait answers LABEL_BUYING, or the wait stands and the claim answers ORDER_WAITS.
 * The same for a cancel that is asked at the channel (order-cancellation/cancel-tries.ts): never a label for an order the
 * channel may be cancelling.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { claimTry } from '../order-cancellation/cancel-tries.js'
import { claimLabelAttempt } from './label-attempt.js'
import { setOrderWait } from './order-wait.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})

const business = { workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!concurrentDatabaseUrl())(`a wait against a label (needs ${CONCURRENT_PG_ENV})`, () => {
  const order = () => inside(async () => {
    const id = randomUUID()
    await database.client.order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: `TEST-${id.slice(0, 8)}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Prova Persona', customerEmail: 'prova@example.test', shippingAddress: {}, shipByDate: new Date(Date.now() + 26 * 3_600_000) } as never })
    const { id: shipmentId } = await database.client.shipment.create({ data: { orderId: id, carrierCode: 'SENDCLOUD', status: 'PACKED' } as never })
    return { id, shipmentId }
  })
  const ask = (orderId: string, slow = 0) => inside(async () => {
    const prisma = (await import('../../db.js')).default
    return prisma.$transaction(async (tx) => {
      const answer = await setOrderWait(tx as never, { orderId, kind: 'SIZE_CHECK', actor: 'test' })
      if (slow) await new Promise((resolve) => setTimeout(resolve, slow))
      return answer
    })
  })
  const claim = (shipmentId: string) => inside(() => claimLabelAttempt(shipmentId, 'SENDCLOUD'))
  const state = (o: { id: string; shipmentId: string }) => inside(async () => ({
    waits: (await database.client.order.findUniqueOrThrow({ where: { id: o.id } })).shipSnoozeKind === 'SIZE_CHECK',
    buying: (await database.client.shipment.findUniqueOrThrow({ where: { id: o.shipmentId } })).labelAttemptId !== null,
  }))

  beforeAll(async () => { process.env.NEXUS_WORKSPACES_ENABLED = '1'; database = await concurrentDatabase({ maxConnections: 16 }) }, 180_000)
  afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })

  it('the wait is written but not committed yet: the label waits for it, then it is refused', async () => {
    const o = await order()
    const asking = ask(o.id, 400)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await claim(o.shipmentId)).toMatchObject({ ok: false, refusal: { code: 'ORDER_WAITS' } })
    expect(await asking).toMatchObject({ ok: true })
    expect(await state(o)).toEqual({ waits: true, buying: false })
  })

  it('🔴 forty times at the same moment: always exactly one of the two, and the loser says why', async () => {
    const seen = { waits: 0, buying: 0 }
    for (let round = 0; round < 40; round++) {
      const o = await order()
      // Each side gets the head start in turn.
      const first = round % 2 ? { claimed: claim(o.shipmentId), asked: ask(o.id) } : { asked: ask(o.id), claimed: claim(o.shipmentId) }
      const [asked, claimed] = await Promise.all([first.asked, first.claimed])
      const now = await state(o)
      expect(now.waits).toBe(!now.buying)
      expect(asked.ok).toBe(now.waits)
      expect(claimed.ok).toBe(now.buying)
      if (asked.ok === false) expect(asked.code).toBe('LABEL_BUYING')
      if (claimed.ok === false) expect(claimed.refusal).toMatchObject({ code: 'ORDER_WAITS' })
      seen[now.waits ? 'waits' : 'buying']++
    }
    expect(seen.waits + seen.buying).toBe(40)
  }, 60_000)

  it('🔴 a cancel and a label at the same moment, forty times: always exactly one of the two', async () => {
    const seen = { cancel: 0, buying: 0 }
    const askCancel = (orderId: string) => inside(() => claimTry({ orderId, channel: 'AMAZON', reason: 'Out of stock', channelReason: 'NoInventory', actor: null }))
    for (let round = 0; round < 40; round++) {
      const o = await order()
      const first = round % 2 ? { claimed: claim(o.shipmentId), asked: askCancel(o.id) } : { asked: askCancel(o.id), claimed: claim(o.shipmentId) }
      const [asked, claimed] = await Promise.all([first.asked, first.claimed])
      const stops = (await inside(() => database.client.order.findUniqueOrThrow({ where: { id: o.id }, select: { cancelOpen: true } }))).cancelOpen
      expect(asked.kind === 'MINE').toBe(!claimed.ok)
      expect(stops).toBe(claimed.ok ? null : 'ASKED')
      if (asked.kind === 'NO') expect(asked.words).toMatch(/A label is being bought/)
      if (claimed.ok === false) expect(claimed.refusal).toMatchObject({ code: 'CANCEL_OPEN' })
      seen[claimed.ok ? 'buying' : 'cancel']++
    }
    expect(seen.cancel + seen.buying).toBe(40)
  }, 60_000)

  it('two presses at the same moment, twenty times: one try is open, and the database allows no second one', async () => {
    for (let round = 0; round < 20; round++) {
      const { id } = await order()
      const claims = await Promise.all(['AMAZON', 'AMAZON', 'AMAZON'].map((channel) => inside(() => claimTry({ orderId: id, channel: channel as 'AMAZON', reason: 'x', channelReason: null, actor: null }))))
      expect(claims.map((c) => c.kind).sort()).toEqual(['MINE', 'OPEN', 'OPEN'])
      await expect(inside(() => database.client.channelCancel.create({ data: { orderId: id, openOrderId: id, channel: 'AMAZON', reason: 'x' } }))).rejects.toMatchObject({ code: 'P2002' })
    }
  }, 60_000)
})
