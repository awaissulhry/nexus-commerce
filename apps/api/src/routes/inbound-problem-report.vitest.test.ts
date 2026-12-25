/** The report of the problems of a delivery: every problem once, from the business itself, in the language of the supplier. Real SQL (PGlite) and the real route. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})
/** Null: the owner. */
const person: { rights: string[] | null } = { rights: null }
const drawn = vi.hoisted(() => ({ inputs: [] as any[] }))
vi.mock('../services/inbound-discrepancy-pdf.service.js', () => ({ renderInboundDiscrepancyPdf: vi.fn(async (input: unknown) => { drawn.inputs.push(input); return Buffer.from('%PDF-test') }) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
let app: FastifyInstance
let shipmentId = ''
beforeAll(async () => {
  database = await formulaDatabase()
  await withWorkspace(BUSINESS, async () => {
    const db = database.client as any
    await db.brandSettings.create({ data: { companyName: 'Test Racing', addressLines: ['Test Road 1', '10000 Testville'] } })
    const warehouse = await db.warehouse.create({ data: { code: 'TST', name: 'Main', isDefault: true } })
    const supplier = await db.supplier.create({ data: { name: 'Fornitore Prova', country: 'IT' } })
    const po = await db.purchaseOrder.create({ data: { poNumber: 'PO-T-1', supplierId: supplier.id, warehouseId: warehouse.id, status: 'SUBMITTED' } })
    const product = await db.product.create({ data: { sku: 'T-M', name: 'Test jacket M', basePrice: 10 } })
    const shipment = await db.inboundShipment.create({ data: { type: 'SUPPLIER', status: 'RECEIVING', reference: 'IN-1', warehouseId: warehouse.id, purchaseOrderId: po.id, items: { create: [{ sku: 'T-M', productId: product.id, quantityExpected: 50 }] } }, include: { items: true } })
    shipmentId = shipment.id
    await db.inboundDiscrepancy.create({ data: { inboundShipmentId: shipment.id, inboundShipmentItemId: shipment.items[0].id, reasonCode: 'SHORT_SHIP', quantityImpact: -15, costImpactCents: 45_000, reportedAt: new Date('2026-12-20') } })
    await db.inboundDiscrepancy.create({ data: { inboundShipmentId: shipment.id, reasonCode: 'LATE_ARRIVAL', reportedAt: new Date('2026-12-21') } })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as any).authUser = { id: 'u-test' }; (request as any).__rbacResolved = { isOwner: !person.rights, permissions: new Set(person.rights ?? ALL_PERMISSIONS) }; withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close?.() })

it('🔴 a problem of one line is claimed once, by the business, in the language of its supplier', async () => {
  const answer = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${shipmentId}/discrepancies/report.pdf` })
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  const [input] = drawn.inputs
  expect(input.discrepancies.map((d: any) => [d.reasonCode, d.sku, d.costImpactCents])).toEqual([['SHORT_SHIP', 'T-M', 45_000], ['LATE_ARRIVAL', null, null]])
  expect(input).toMatchObject({ language: 'it', brand: { name: 'Test Racing', addressLines: ['Test Road 1', '10000 Testville'] }, shipment: { supplierName: 'Fornitore Prova' } })
})

it('🔴 a paper goes past the filter of the answers: a person without the money right gets the problems and no cost (25 December 2026)', async () => {
  drawn.inputs.length = 0
  person.rights = ALL_PERMISSIONS.filter((right) => !right.startsWith('financials.'))
  try {
    await withWorkspace(BUSINESS, () => (database.client as any).inboundDiscrepancy.create({ data: { inboundShipmentId: shipmentId, reasonCode: 'COST_VARIANCE', expectedValue: '700', actualValue: '713.77', costImpactCents: 1377, reportedAt: new Date('2026-12-22') } }))
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
    const answer = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${shipmentId}/discrepancies/report.pdf` })
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    const problems = drawn.inputs[0].discrepancies as any[]
    expect(problems.map((d) => [d.reasonCode, d.quantityImpact, d.costImpactCents])).toEqual([['SHORT_SHIP', -15, null], ['LATE_ARRIVAL', null, null], ['COST_VARIANCE', null, null]])
    expect(JSON.stringify(problems)).not.toMatch(/700|713\.77/)
  } finally { person.rights = null; vi.unstubAllEnvs() }
})
