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
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async () => { post.out++; await new Promise((r) => setTimeout(r, 60)); return { ok: true, provider: 'resend', dryRun: false, messageId: 'm' } }), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const many = <T>(n: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => inside(() => work(i))))

describe.skipIf(!concurrentDatabaseUrl())(`Buying at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  let supplierId = ''
  const lines = [{ sku: 'TEST-RACE', quantity: 5, unitCostCents: 100 }]
  beforeAll(async () => {
    vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
    database = await concurrentDatabase({ maxConnections: 16 })
    await inside(() => database.client.brandSettings.create({ data: { contactEmail: 'office@racing.test' } }))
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

  it('a late rate, by four servers at once: the pieces get their cost once, with one line of history', async () => {
    const { ensureDeliveryRate, settleLayerCosts } = await import('../supply/goods-cost.js')
    const db = database.client
    const made = await inside(async () => {
      const place = await db.stockLocation.create({ data: { code: 'RACE', name: 'Race place', type: 'WAREHOUSE' } as never })
      const product = await db.product.create({ data: { sku: 'RACE-YEN', name: 'Test race goods', basePrice: 10, costPrice: 5 } as never })
      const shipment = await db.inboundShipment.create({ data: { type: 'SUPPLIER', status: 'RECEIVED', reference: 'race-yen', currencyCode: 'JPY', items: { create: [{ sku: 'RACE-YEN', productId: product.id, quantityExpected: 6, quantityReceived: 6, unitCostCents: 100_000 }] } } as never, include: { items: true } })
      const move = await db.stockMovement.create({ data: { productId: product.id, change: 6, balanceAfter: 6, reason: 'INBOUND_RECEIVED', referenceType: 'InboundShipment', referenceId: shipment.id, locationId: place.id } as never })
      await db.inboundReceipt.create({ data: { inboundShipmentItemId: (shipment as unknown as { items: Array<{ id: string }> }).items[0].id, quantity: 6, stockMovementId: move.id } })
      await db.stockCostLayer.create({ data: { productId: product.id, locationId: place.id, unitCost: '5.0000', unitsReceived: 6, unitsRemaining: 6, receivedAt: new Date(), stockMovementId: move.id, costUnsure: 'NO_RATE' } as never })
      await db.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'JPY', rate: 160, asOf: new Date(new Date().toISOString().slice(0, 10)) } })
      return { product: product.id, shipment: shipment.id }
    })
    const got = await many(4, (i) => (i % 2 ? ensureDeliveryRate(made.shipment).then(() => settleLayerCosts()) : settleLayerCosts()))
    expect(got.reduce((n, g) => n + g.layers, 0)).toBe(1)
    await inside(async () => {
      const layer = await db.stockCostLayer.findFirstOrThrow({ where: { productId: made.product } })
      expect([Number(layer.unitCost), layer.costUnsure]).toEqual([6.25, null])
      expect(await db.auditLog.count({ where: { entityId: made.shipment, action: 'cost-set' } })).toBe(1)
      expect(await db.auditLog.count({ where: { entityId: made.shipment, action: 'costs' } })).toBe(1)
      expect((await db.product.findUniqueOrThrow({ where: { id: made.product } })).weightedAvgCostCents).toBe(625)
    })
  }, 60_000)

  it('"They were dollars" pressed by two people at once: said once, and nothing is turned twice', async () => {
    const { sayOldPrices } = await import('./old-prices.js')
    const db = database.client
    const id = await inside(async () => {
      const supplier = await db.supplier.create({ data: { name: 'Race dollar factory', defaultCurrency: 'USD' } as never })
      const product = await db.product.create({ data: { sku: 'RACE-USD', name: 'Test race dollar', basePrice: 10 } as never })
      await db.supplierProduct.create({ data: { supplierId: supplier.id, productId: product.id, costCents: 4000, currencyCode: 'EUR' } as never })
      await db.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: new Date(new Date().toISOString().slice(0, 10)) } })
      return supplier.id
    })
    const said = await Promise.allSettled([1, 2, 3].map(() => inside(() => sayOldPrices(id, { is: 'euro', count: 1 }, null))))
    expect(said.filter((s) => s.status === 'fulfilled')).toHaveLength(1)
    expect(await inside(() => db.supplierProduct.findFirstOrThrow({ where: { supplierId: id } }))).toMatchObject({ costCents: 5000, currencyCode: 'USD' })
  }, 60_000)
})
