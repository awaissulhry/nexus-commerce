/**
 * The papers of a delivery (Inbound › a shipment › Files) and what we pay.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - An invoice of the supplier on a delivery opened for everybody who may see deliveries, also for a person who may not see what we pay.
 *     The name and the kind stay on the list, the address does not leave the server.
 *   - The same rule as the papers of an order (services/buying/order-files.ts): a packing list, a photo, a customs paper open for everybody.
 *   - Nobody without that right opens such a file by giving it another kind: a file of a delivery has no address that changes it.
 *
 * Real SQL in-process (PGlite), the real routes, the default role Fulfillment. Every name is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS, FIELDS, SYSTEM_ROLES, expandPermissions } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const db = () => database.client
const PACKER = expandPermissions(SYSTEM_ROLES.FULFILLMENT.permissions)
let rights: Set<string> = new Set(ALL_PERMISSIONS)
let app: FastifyInstance

beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  database = await formulaDatabase()
  await withWorkspace(BUSINESS, async () => {
    await db().warehouse.create({ data: { id: 'fm-wh', code: 'FM-MAIN', name: 'Test main', isDefault: true } as never })
    await db().inboundShipment.create({ data: { id: 'fm-s1', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'fm-wh', reference: 'DDT-FM-1', items: { create: [{ id: 'fm-l1', sku: 'FM-JKT-L', quantityExpected: 12, quantityReceived: 0 }] } } as never })
    // 'invoice': an older page or another program can have written the kind in small letters.
    for (const kind of ['INVOICE', 'invoice', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL', 'PACKING', 'CUSTOMS', 'ASN', 'PHOTO', 'OTHER']) {
      await db().inboundShipmentAttachment.create({ data: { inboundShipmentId: 'fm-s1', kind, url: `https://files.test/${kind}.pdf`, filename: `${kind}.pdf` } as never })
    }
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    Object.assign(request, { authUser: { id: 'u-test' }, __rbacResolved: { isOwner: false, permissions: rights } })
    withWorkspace(BUSINESS, done)
  })
  app.addHook('preSerialization', (await import('../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

type File = { id: string; kind: string; filename: string | null; url: string | null }
const files = async (who: Set<string>): Promise<File[]> => {
  rights = who
  const answer = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/fm-s1' })
  expect(answer.statusCode, answer.body).toBe(200)
  return answer.json().attachments
}
const closed = (list: File[]) => list.filter((f) => f.url === null).map((f) => f.kind).sort()

describe('🔴 a paper of a delivery that says what we pay', () => {
  it('a person with the role Fulfillment sees that it is there, and gets no address of it', async () => {
    const list = await files(PACKER)
    expect(list).toHaveLength(11)
    expect(closed(list)).toEqual(['CONTRACT', 'EMAIL', 'INVOICE', 'PROFORMA', 'QUOTE', 'invoice'])
    expect(list.every((f) => f.filename === `${f.kind}.pdf`)).toBe(true)
    expect(list.find((f) => f.kind === 'PACKING')!.url).toBe('https://files.test/PACKING.pdf')
  })
  it('a person who may see what we pay opens every one', async () => {
    expect(closed(await files(new Set([...PACKER, FIELDS.financialsSuppliersView])))).toEqual([])
    expect(closed(await files(expandPermissions([...PACKER, FIELDS.financialsView])))).toEqual([])
  })
  it('nobody opens it by giving it another kind: the file of a delivery has no address that changes it', async () => {
    const [invoice] = (await files(PACKER)).filter((f) => f.kind === 'INVOICE')
    for (const method of ['PATCH', 'PUT', 'POST'] as const) {
      expect((await app.inject({ method, url: `/api/fulfillment/inbound/fm-s1/attachments/${invoice.id}`, payload: { kind: 'OTHER' } })).statusCode).toBe(404)
    }
    expect(closed(await files(PACKER))).toContain('INVOICE')
  })
})
