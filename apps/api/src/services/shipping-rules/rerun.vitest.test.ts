/**
 * Shipping rules on real SQL (PGlite with the production schema): the order's tag as a condition, what a rule hands on to the label, and
 * "Re-run on open shipments". Invented ids only; no carrier and no channel is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { firstMatch, matchConditions, serviceOfRule, type RuleConditions, type RuleOrderContext } from './applier.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../outbound-events.service.js', () => ({ publishOutboundEvent: vi.fn() }))

const OTHER = 'test-business-two'
const as = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, business = LEGACY_WORKSPACE_ID) => withWorkspace(as(business), work)
const db = () => database.client as any
const ADDRESS = { AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '47838', CountryCode: 'IT' }
let seq = 0

const ctx = (over: Partial<RuleOrderContext> = {}): RuleOrderContext => ({
  channel: 'EBAY', marketplace: 'IT', destinationCountry: 'IT', weightGrams: 1200, orderTotalCents: 5000, itemCount: 1, isPrime: null, hasHazmat: false, skus: ['TEST-A'], tagIds: [], ...over,
})

async function shipment(over: { tags?: string[]; order?: Record<string, unknown>; shipment?: Record<string, unknown>; business?: string } = {}) {
  seq += 1
  return inside(async () => {
    const order = await db().order.create({ data: {
      id: `test-rr-o${seq}`, channel: 'EBAY', channelOrderId: `TEST-RR-${seq}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '50.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test',
      shippingAddress: ADDRESS, purchaseDate: new Date('2026-12-20T10:00:00Z'), items: { create: [{ sku: 'TEST-A', quantity: 1, price: '50.00' }] }, ...over.order,
    } })
    for (const tagId of over.tags ?? []) await db().orderTag.create({ data: { orderId: order.id, tagId } })
    return db().shipment.create({ data: { id: `test-rr-s${seq}`, orderId: order.id, carrierCode: 'SENDCLOUD', status: 'DRAFT', ...over.shipment } })
  }, over.business)
}
const rule = (name: string, conditions: unknown, actions: unknown, priority = 10, business?: string) => inside<{ id: string }>(() => db().shippingRule.create({ data: { name, conditions, actions, priority } }), business)

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
})
afterAll(async () => { await database?.close?.() })
beforeEach(async () => {
  for (const business of [LEGACY_WORKSPACE_ID, OTHER]) {
    await inside(async () => {
      await db().shipment.deleteMany({}); await db().orderTag.deleteMany({}); await db().order.deleteMany({}); await db().shippingRule.deleteMany({}); await db().tag.deleteMany({}); await db().orderRoutingRule.deleteMany({}); await db().warehouse.deleteMany({})
    }, business)
  }
})

describe('the tag of an order as a condition', () => {
  it('matches an order that has one of the tags, and no other order', () => {
    const c: RuleConditions = { orderTags: ['t-gift', 't-vip'] }
    expect(matchConditions(c, ctx({ tagIds: ['t-vip', 't-x'] }))).toBe(true)
    expect(matchConditions(c, ctx({ tagIds: ['t-x'] }))).toBe(false)
    expect(matchConditions(c, ctx({ tagIds: [] }))).toBe(false)
    expect(matchConditions(c, ctx({ tagIds: undefined }))).toBe(false)
  })

  it('a rule without a tag decides exactly as before, whatever tags the order has', () => {
    const before: RuleConditions[] = [
      {}, { channel: ['EBAY'] }, { channel: ['AMAZON'] }, { marketplace: ['IT', 'DE'] }, { destinationCountry: ['SM'] }, { weightGramsMin: 1000, weightGramsMax: 2000 }, { weightGramsMin: 5000 },
      { orderTotalCentsMin: 10_000 }, { orderTotalCentsMax: 10_000 }, { itemCountMin: 2 }, { itemCountMax: 3 }, { isPrime: true }, { hasHazmat: false }, { skuMatch: { mode: 'any', skus: ['test-a'] } }, { skuMatch: { mode: 'all', skus: ['TEST-A', 'TEST-B'] } }, { orderTags: [] },
    ]
    const orders = [ctx(), ctx({ channel: 'AMAZON', isPrime: true, itemCount: 4, skus: ['TEST-A', 'TEST-B'] }), ctx({ destinationCountry: 'SM', weightGrams: null, orderTotalCents: 90_000, hasHazmat: true })]
    // What the code before the tag answered for the same rules and orders, written down once (28 December 2026).
    const was = [
      [true, true, false, true, false, true, false, false, true, false, true, false, true, true, false, true],
      [true, false, true, true, false, true, false, false, true, true, false, true, true, true, true, true],
      [true, true, false, true, true, false, false, true, false, false, true, false, false, true, false, true],
    ]
    orders.forEach((order, i) => {
      expect(before.map((c) => matchConditions(c, order))).toEqual(was[i])
      expect(before.map((c) => matchConditions(c, { ...order, tagIds: ['t-vip'] })), 'with a tag on the order').toEqual(was[i])
    })
  })

  it('a new shipment gets the service of the rule whose tag its order has', async () => {
    const tag = await inside<{ id: string }>(() => db().tag.create({ data: { name: 'Express' } }))
    await rule('Express orders', { orderTags: [tag.id] }, { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test Express' })
    const make = async (id: string, tagged: boolean) => {
      await db().order.create({ data: { id, channel: 'EBAY', channelOrderId: id, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Test Buyer', customerEmail: 'b@example.test', shippingAddress: ADDRESS, items: { create: [{ sku: 'TEST-A', quantity: 1, price: '10.00' }] } } })
      if (tagged) await db().orderTag.create({ data: { orderId: id, tagId: tag.id } })
    }
    await inside(async () => {
      await make('test-rr-with', true); await make('test-rr-without', false)
      const { bulkCreateShipments } = await import('../fulfillment/shipment.service.js')
      const answer = await bulkCreateShipments({ orderIds: ['test-rr-with', 'test-rr-without'] }, console as never)
      expect(answer.body.created).toBe(2)
      const made = await db().shipment.findMany({ select: { orderId: true, serviceCode: true } })
      expect(Object.fromEntries(made.map((s: any) => [s.orderId, s.serviceCode]))).toEqual({ 'test-rr-with': 'Test Express', 'test-rr-without': null })
    })
  })
})

describe('what a rule hands on beside carrier and service', () => {
  it('a rule saved before gives nothing to a shipment; one that a person switched on does', async () => {
    const { extrasOfRule, amazonLabelOptions } = await import('../fulfillment/label-extras.js')
    const actions = { requireSignature: true, requireInsurance: true, insuranceCents: 45_000, packagingId: 'Big box', addLabel: 'Fragile' }
    expect(extrasOfRule({ ruleName: 'R', actions })).toBeNull()
    const x = extrasOfRule({ ruleName: 'R', actions: { ...actions, useExtras: true } })
    expect(x).toEqual({ signature: true, insuredCents: 45_000, pack: 'Big box', note: 'Fragile', rule: 'R' })
    expect(amazonLabelOptions(x, null)).toEqual({ deliveryExperience: 'DeliveryConfirmationWithSignature', declaredValue: { currencyCode: 'EUR', amount: 450 } })
    expect(amazonLabelOptions(null, { requireSignature: true }), 'the older switch of the carrier never reached a label').toBeUndefined()
    expect(amazonLabelOptions(null, { signatureOnLabels: true })).toEqual({ deliveryExperience: 'DeliveryConfirmationWithSignature' })
    expect(extrasOfRule({ ruleName: 'R', actions: { useExtras: true, requireInsurance: true } }), 'insurance without a sum').toBeNull()
  })
})

describe('Re-run on open shipments', () => {
  const service = async () => import('./rerun.service.js')
  const ticksOf = (rows: any[]) => rows.map((r) => ({ shipmentId: r.shipmentId, version: r.version, to: { carrierCode: r.to.carrierCode, serviceCode: r.to.serviceCode, warehouseId: r.to.warehouse?.id ?? null, extras: r.to.extras } }))

  it('lists what would change, from and to and why, and writes nothing', async () => {
    await rule('GLS for eBay', { channel: ['EBAY'] }, { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test GLS', holdForReview: true })
    const s = await shipment()
    await shipment({ order: { channel: 'SHOPIFY' } })
    const { rerunPreview } = await service()
    const seen = await inside(() => rerunPreview())
    expect(seen).toMatchObject({ looked: 2, same: 1, left: { byHand: 0, ownCourier: 0, held: 0 }, more: false })
    expect(seen.rows).toHaveLength(1)
    expect(seen.rows[0]).toMatchObject({ shipmentId: s.id, from: { carrierCode: 'SENDCLOUD', serviceCode: null }, to: { carrierCode: 'SENDCLOUD', serviceCode: 'Test GLS' }, rule: 'GLS for eBay', alsoHolds: true })
    await inside(async () => {
      expect(await db().shipment.findUnique({ where: { id: s.id }, select: { serviceCode: true, status: true, version: true } })).toEqual({ serviceCode: null, status: 'DRAFT', version: 1 })
      expect(await db().shippingRule.findFirst({ select: { triggerCount: true } })).toEqual({ triggerCount: 0 })
    })
  })

  it('never lists a parcel with a label, one that left, one on hold, one whose order waits, our own courier, or a service that a person chose', async () => {
    await rule('GLS for all', {}, { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test GLS' })
    const hour = new Date(Date.now() + 3_600_000)
    for (const over of [
      { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/label.pdf' }, { labelUrl: 'https://example.test/label.pdf' }, { sendcloudParcelId: 'test-parcel' }, { labelAttemptId: 'test-attempt', labelAttemptAt: new Date() }, { status: 'SHIPPED' }, { status: 'DELIVERED' },
      { status: 'ON_HOLD', heldAt: new Date(), heldReason: 'Test' }, { deletedAt: new Date() }, { carrierCode: 'MANUAL' }, { serviceCode: '12', serviceName: 'Test Express' },
    ]) await shipment({ shipment: over })
    await shipment({ order: { status: 'CANCELLED' } })
    await shipment({ order: { shipSnoozeKind: 'HOLD', shipSnoozedUntil: hour, shipByDate: new Date(Date.now() + 9 * 3_600_000) } })
    const chosen = await shipment()
    const { rerunPreview } = await service()
    await inside(async () => {
      const { setShipmentService } = await import('../fulfillment/shipment.service.js')
      expect((await setShipmentService(chosen.id, { carrierCode: 'SENDCLOUD', serviceCode: 'typed-by-hand' }, console as never)).status).toBe(200)
      const seen = await rerunPreview()
      expect(seen.rows).toEqual([])
      expect(seen.left).toEqual({ byHand: 2, ownCourier: 1, held: 2 })
    })
  })

  it('writes what was ticked and nothing else; a second press and an old page change nothing', async () => {
    const r = await rule('GLS for all', {}, { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test GLS', requireSignature: true, useExtras: true })
    const [a, b, c] = [await shipment(), await shipment(), await shipment()]
    const { rerunPreview, rerunApply, RERUN_MOVED, RERUN_OTHER_NOW } = await service()
    await inside(async () => {
      const ticks = ticksOf((await rerunPreview()).rows).filter((t) => t.shipmentId !== c.id)
      // Somebody weighs one of them meanwhile.
      await db().shipment.update({ where: { id: b.id }, data: { version: { increment: 1 } } })
      expect(await rerunApply(ticks)).toEqual({ changed: [a.id], skipped: [{ shipmentId: b.id, reason: RERUN_MOVED }] })
      const rows = await db().shipment.findMany({ orderBy: { id: 'asc' }, select: { id: true, serviceCode: true, labelExtras: true } })
      expect(rows).toEqual([{ id: a.id, serviceCode: 'Test GLS', labelExtras: { signature: true, rule: 'GLS for all' } }, { id: b.id, serviceCode: null, labelExtras: null }, { id: c.id, serviceCode: null, labelExtras: null }])
      expect((await rerunApply(ticks)).changed, 'the same press again').toEqual([])
      const old = ticksOf((await rerunPreview()).rows)
      await db().shippingRule.update({ where: { id: r.id }, data: { actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test BRT' } } })
      expect((await rerunApply(old)).skipped.map((s) => s.reason), 'the rule changed after the look').toEqual([RERUN_OTHER_NOW, RERUN_OTHER_NOW])
      expect(await db().auditLog.count({ where: { action: 'rules-rerun' } })).toBe(1)
    })
  })

  it('a warehouse changes only while nothing is picked, and never when a person chose it', async () => {
    const [north, south] = await inside(async () => [await db().warehouse.create({ data: { code: 'T-N', name: 'North', country: 'IT', isDefault: true } }), await db().warehouse.create({ data: { code: 'T-S', name: 'South', country: 'IT' } })])
    const free = await shipment({ shipment: { warehouseId: north.id } })
    await shipment({ shipment: { warehouseId: north.id, status: 'PICKED' } })
    const byPerson = await shipment({ shipment: { warehouseId: north.id } })
    await inside(async () => {
      await db().routingDecision.create({ data: { orderId: byPerson.orderId, warehouseId: north.id, method: 'explicit' } })
      const { rerunPreview, rerunApply } = await service()
      expect((await rerunPreview()).rows, 'no routing rule: the default stays').toEqual([])
      await db().orderRoutingRule.create({ data: { name: 'eBay from the south', channel: 'EBAY', warehouseId: south.id, priority: 1 } })
      const { rows } = await rerunPreview()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ shipmentId: free.id, from: { warehouse: { code: 'T-N' } }, to: { warehouse: { code: 'T-S' } }, warehouseWhy: { method: 'rule', rule: 'eBay from the south' } })
      expect((await rerunApply(ticksOf(rows))).changed).toEqual([free.id])
      expect((await db().shipment.findUnique({ where: { id: free.id } })).warehouseId).toBe(south.id)
    })
  })

  it('two businesses never see or change each other\'s shipments', async () => {
    await rule('GLS for all', {}, { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test GLS' })
    const theirs = await shipment({ business: OTHER })
    const { rerunPreview, rerunApply } = await service()
    await inside(async () => {
      expect((await rerunPreview()).looked).toBe(0)
      expect((await rerunApply([{ shipmentId: theirs.id, version: 1, to: { carrierCode: 'SENDCLOUD', serviceCode: 'Test GLS', warehouseId: null, extras: null } }])).changed).toEqual([])
    })
    expect((await inside(() => rerunPreview(), OTHER)).rows, 'their own rules are none').toEqual([])
  })
})

it('the default when no rule matches, and a service without a carrier is ignored', () => {
  expect(serviceOfRule(firstMatch([], ctx()))).toEqual({ carrierCode: 'SENDCLOUD', serviceCode: null })
  expect(serviceOfRule({ ruleId: 'r', ruleName: 'R', actions: { preferServiceCode: 'Test GLS' } })).toEqual({ carrierCode: 'SENDCLOUD', serviceCode: null })
})
