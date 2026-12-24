/**
 * The parcel waits (order-wait.ts) against a label being bought, on a REAL multi-connection PostgreSQL.
 *
 * Asking "does it wait?" and then claiming the label are two steps: a wait that commits between them would be passed by, and
 * a label bought for a parcel the buyer may still change. Both sides lock the order's row, so one of them always loses:
 * either the label is claimed and the wait answers LABEL_BUYING, or the wait stands and the claim answers ORDER_WAITS.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'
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
})
