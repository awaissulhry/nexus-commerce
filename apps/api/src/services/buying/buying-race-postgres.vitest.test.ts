/**
 * Buying — two people press at the same moment, on a REAL multi-connection PostgreSQL: one order, one mail, one turn of the
 * clock. Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it. No mail leaves: the mail
 * service is replaced.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
const post = vi.hoisted(() => ({ out: 0 }))
vi.mock('../email/transport.js', () => ({ sendEmail: vi.fn(async () => { post.out++; await new Promise((r) => setTimeout(r, 60)); return { ok: true, provider: 'resend', dryRun: false, messageId: 'm' } }), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const many = <T>(n: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => inside(() => work(i))))

describe.skipIf(!concurrentDatabaseUrl())(`Buying at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  let supplierId = ''
  const lines = [{ sku: 'TEST-RACE', quantity: 5, unitCostCents: 100 }]
  beforeAll(async () => {
    vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true')
    database = await concurrentDatabase({ maxConnections: 16 })
    supplierId = (await inside(() => database.client.supplier.create({ data: { name: 'Race factory', email: 'race@factory.test' } }))).id
  }, 180_000)
  afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 60_000)

  it('eight presses with one key: one order, and all get it', async () => {
    const { makeOrder } = await import('./make-order.js')
    const got = await many(8, () => makeOrder({ source: 'HAND', supplierId, lines, createKey: 'same-press' }))
    expect(new Set(got.map((g) => g.order.id)).size).toBe(1)
    expect(got.filter((g) => g.made)).toHaveLength(1)
  }, 60_000)

  it('six presses on "Approve and send": one mail, one expected delivery', async () => {
    const [{ makeOrder }, { sendOne }] = await Promise.all([import('./make-order.js'), import('./send-order.js')])
    const { order } = await inside(() => makeOrder({ source: 'HAND', supplierId, lines }))
    post.out = 0
    const got = await many(6, () => sendOne(order.id, { actor: null, mayApprove: false }))
    expect(post.out).toBe(1)
    expect(got.filter((g) => g.outcome === 'SENT').length).toBeGreaterThan(0)
    const after = await inside(() => database.client.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: { inboundShipments: true, mails: true } }))
    expect([after.status, after.inboundShipments.length, after.mails.length]).toEqual(['SUBMITTED', 1, 1])
  }, 60_000)

  it('two servers tick at once: one order for one turn', async () => {
    const { runRepeatClock } = await import('./repeat-orders.js')
    const due = new Date(Date.now() - 60_000)
    await inside(async () => {
      const list = await database.client.poTemplate.create({ data: { name: 'Race list', supplierId, items: { create: [{ sku: 'TEST-RACE', quantityOrdered: 5, unitCostCents: 100 }] } } })
      await database.client.poSchedule.create({ data: { templateId: list.id, cadence: 'WEEKLY', startsAt: due, nextRunAt: due } })
    })
    const now = new Date()
    await many(4, () => runRepeatClock(now))
    expect(await inside(() => database.client.purchaseOrder.count({ where: { source: 'SCHEDULE' } }))).toBe(1)
  }, 60_000)

  it('a cancel and a send at once: never a sent order that is cancelled without a word', async () => {
    const [{ makeOrder }, { sendOne }, { cancelOrder }] = await Promise.all([import('./make-order.js'), import('./send-order.js'), import('./change-order.js')])
    for (let round = 0; round < 3; round++) {
      const { order } = await inside(() => makeOrder({ source: 'HAND', supplierId, lines }))
      await Promise.allSettled([inside(() => sendOne(order.id, { actor: null, mayApprove: false })), inside(() => cancelOrder(order.id, {}, null))])
      const after = await inside(() => database.client.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: { inboundShipments: true, mails: { orderBy: { createdAt: 'asc' } } } }))
      if (after.status === 'CANCELLED') {
        expect(after.inboundShipments.filter((s) => s.status !== 'CANCELLED')).toHaveLength(0)
        const kinds = after.mails.filter((m) => m.mailState === 'SENT').map((m) => m.kind)
        if (kinds.includes('ORDER')) expect(kinds).toContain('CANCEL')
      } else expect(after.status).toBe('SUBMITTED')
    }
  }, 60_000)
})
