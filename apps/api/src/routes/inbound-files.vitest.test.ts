/**
 * Inbound › a shipment › Files and History: a file from the computer, a file taken off, and what Quality check decided.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - A file goes where the papers of an order go, stands on the shipment with its kind, name, size and the signed-in person, and an invoice
 *     has no address for a person who may not see what we pay.
 *   - Removing takes the row off once and writes one line in the history (who, which file; never the address). Somebody who may not see
 *     what we pay cannot take off such a paper, but always the one they added themself.
 *   - Without a store, with an empty or too big file, on a shipment in the trash: nothing is stored and the answer says why.
 *   - The history of a shipment holds what Quality check decided: passed or scrapped, how many, from where, by whom and why.
 *   - Two businesses: nobody adds to, removes from or reads the shipment of another one (run with NEXUS_WORKSPACES_ENABLED=1).
 *
 * Real SQL in-process (PGlite), the real routes, the default role Fulfillment. Every name is invented.
 */
import multipart from '@fastify/multipart'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_PERMISSIONS, SYSTEM_ROLES, expandPermissions } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { formulaDatabase } from '../test-support/formula-database.js'
import { profilesOn } from '../test-support/route-golden.js'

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
const store = vi.hoisted(() => ({ on: true, broken: false, put: [] as Array<{ folder: string; resourceType?: string; bytes: number }> }))
vi.mock('../services/cloudinary.service.js', async (original) => ({
  ...(await original<object>()),
  isCloudinaryConfigured: () => store.on,
  uploadBufferToCloudinary: async (bytes: Buffer, o: { folder: string; resourceType?: string }) => {
    if (store.broken) throw new Error('no answer')
    store.put.push({ folder: o.folder, resourceType: o.resourceType, bytes: bytes.length })
    return { url: `https://files.test/${o.folder}/${store.put.length}` }
  },
}))

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const OTHER = { ...BUSINESS, workspaceId: 'if-other-business' }
const db = () => database.client
const PACKER = expandPermissions(SYSTEM_ROLES.FULFILLMENT.permissions)
let rights: Set<string>
let me: string
let business: typeof BUSINESS
/** A shipment of its own for every test: the rows of the history cannot be deleted. */
let ship = ''
let line = ''
let made = 0
let app: FastifyInstance

beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('if-other-business', 'Second business', 'active', 'test', 'if-other-business', now())`)
  await withWorkspace(BUSINESS, async () => {
    await db().userProfile.create({ data: { id: 'if-sara', email: 'sara@test.invalid', displayName: 'Sara Test', passwordHash: 'x' } as never })
    await db().warehouse.create({ data: { id: 'if-wh', code: 'IF-MAIN', name: 'Test main', isDefault: true } as never })
    await db().inboundShipment.create({ data: { id: 'if-bin', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'if-wh', deletedAt: new Date() } as never })
    await db().inboundShipment.create({ data: { id: 'if-next', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'if-wh' } as never })
  })
  app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', (request, _reply, done) => {
    Object.assign(request, { authUser: { id: me }, __rbacResolved: { isOwner: false, permissions: rights } })
    withWorkspace(business, done)
  })
  app.addHook('preSerialization', (await import('../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./inbound-files.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

beforeEach(async () => {
  rights = new Set(ALL_PERMISSIONS); me = 'if-sara'; business = BUSINESS
  store.on = true; store.broken = false; store.put = []
  await withWorkspace(BUSINESS, async () => {
    made += 1; ship = `if-s${made}`; line = `if-l${made}`
    await db().inboundShipment.create({ data: { id: ship, type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'if-wh', reference: 'DDT-IF-1', items: { create: [{ id: line, sku: 'IF-JKT-L', quantityExpected: 12, quantityReceived: 5 }] } } as never })
  })
})

const upload = (name: string, bytes: Buffer, kind = 'PACKING', o: { id?: string; mime?: string } = {}) => app.inject({
  method: 'POST', url: `/api/fulfillment/inbound/${o.id ?? ship}/attachments/upload?kind=${kind}`, headers: { 'content-type': 'multipart/form-data; boundary=x' },
  payload: Buffer.concat([Buffer.from(`--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${o.mime ?? 'application/pdf'}\r\n\r\n`), bytes, Buffer.from('\r\n--x--\r\n')]),
})
const remove = (fileId: string, id = ship) => app.inject({ method: 'DELETE', url: `/api/fulfillment/inbound/${id}/attachments/${fileId}` })
const read = async (id = ship) => (await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${id}` })).json()
const PDF = Buffer.from('%PDF-1.4 test')

describe('a file from the computer', () => {
  it('needs the right to manage deliveries, as every other change of one', () => {
    expect(permissionForRoute('POST', '/api/fulfillment/inbound/:id/attachments/upload')).toBe('inbound.manage')
    expect(permissionForRoute('DELETE', '/api/fulfillment/inbound/:id/attachments/:fileId')).toBe('inbound.manage')
  })
  it('is kept with the papers of the shipment: kind, name, size, who added it', async () => {
    const answer = await upload('packing list 0412.pdf', PDF)
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.json()).toEqual({ id: expect.any(String), kind: 'PACKING', filename: 'packing list 0412.pdf' })
    expect(store.put).toEqual([{ folder: `inbound/${ship}/files`, resourceType: 'raw', bytes: PDF.length }])
    const [file] = (await read()).attachments
    expect(file).toMatchObject({ kind: 'PACKING', filename: 'packing list 0412.pdf', url: `https://files.test/inbound/${ship}/files/1`, contentType: 'application/pdf', sizeBytes: PDF.length, uploadedBy: 'if-sara', uploadedByName: 'Sara Test' })
    await upload('box.jpg', Buffer.from('jpg'), 'photo', { mime: 'image/jpeg' })
    expect(store.put[1].resourceType).toBe('image')
  })
  it('🔴 an invoice has no address for a person who may not see what we pay, not in the answer either', async () => {
    rights = PACKER
    const answer = await upload('invoice.pdf', PDF, 'INVOICE')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.body).not.toContain('files.test')
    expect((await read()).attachments).toMatchObject([{ kind: 'INVOICE', url: null }])
  })
  it('nothing is stored without a store, for an empty file, an unknown kind, or a shipment in the trash; the answer says why', async () => {
    expect((await upload('a.pdf', Buffer.alloc(0))).json()).toMatchObject({ code: 'BAD_INPUT', error: 'This file is empty.' })
    expect((await upload('a.pdf', PDF, 'CONTRACT')).statusCode).toBe(400)
    expect((await upload('a.pdf', PDF, 'PACKING', { id: 'if-bin' })).json()).toMatchObject({ code: 'IN_TRASH' })
    expect((await upload('a.pdf', PDF, 'PACKING', { id: 'if-none' })).statusCode).toBe(404)
    expect((await upload('big.pdf', Buffer.alloc(20 * 1024 * 1024 + 1))).json()).toMatchObject({ code: 'TOO_BIG', error: 'A file may have at most 20 MB.' })
    store.on = false
    expect((await upload('a.pdf', PDF)).json()).toMatchObject({ code: 'STORAGE_OFF' })
    store.on = true; store.broken = true
    expect((await upload('a.pdf', PDF)).json()).toMatchObject({ code: 'STORAGE_FAILED', error: 'The file store did not take the file. Nothing was added. Try again.' })
    expect(store.put).toEqual([])
    expect((await read()).attachments).toEqual([])
  })
})

describe('taking a file off', () => {
  it('goes once, and the history says who took off which file, without its address', async () => {
    const { id } = (await upload('wrong.pdf', PDF)).json()
    const both = await Promise.all([remove(id), remove(id)])
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 404])
    const now = await read()
    expect(now.attachments).toEqual([])
    const lines = now.history.filter((h: { action: string }) => h.action === 'file-removed')
    expect(lines).toMatchObject([{ before: { kind: 'PACKING', filename: 'wrong.pdf' }, by: { id: 'if-sara', name: 'Sara Test' } }])
    expect(JSON.stringify(lines)).not.toContain('files.test')
  })
  it('🔴 a paper that says what we pay stays for a person who may not see that; the one they added themself they take off', async () => {
    const theirs = (await upload('invoice.pdf', PDF, 'INVOICE')).json().id
    rights = PACKER; me = 'if-packer'
    const own = (await upload('mine.pdf', PDF, 'INVOICE')).json().id
    expect((await remove(theirs)).json()).toMatchObject({ code: 'NO_RIGHT' })
    expect((await remove(own)).statusCode).toBe(200)
    expect((await read()).attachments.map((f: { id: string }) => f.id)).toEqual([theirs])
  })
  it('only by the shipment it is on', async () => {
    const { id } = (await upload('a.pdf', PDF)).json()
    expect((await remove(id, 'if-next')).statusCode).toBe(404)
    expect((await read()).attachments).toHaveLength(1)
  })
})

describe('what Quality check decided', () => {
  it('stands on the shipment, newest first, with the person and the reason', async () => {
    await withWorkspace(BUSINESS, async () => {
      await db().inboundQcAction.create({ data: { inboundShipmentItemId: line, action: 'RELEASE', fromBucket: 'HELD', quantity: 3, reason: 'Seams fine', actor: 'if-sara', createdAt: new Date('2026-12-09T09:00:00Z') } as never })
      await db().inboundQcAction.create({ data: { inboundShipmentItemId: line, action: 'SCRAP', fromBucket: 'FAILED', quantity: 1, actor: 'old label', createdAt: new Date('2026-12-09T10:00:00Z') } as never })
    })
    expect((await read()).qcDecisions).toMatchObject([
      { sku: 'IF-JKT-L', action: 'scrapped', from: 'FAILED', quantity: 1, reason: null, by: 'old label', byName: null },
      { sku: 'IF-JKT-L', action: 'passed', from: 'HELD', quantity: 3, reason: 'Seams fine', by: 'if-sara', byName: 'Sara Test' },
    ])
  })
})

describe.runIf(profilesOn())('🔴 two businesses', () => {
  it('nobody adds to, removes from or reads the shipment of another one', async () => {
    const { id } = (await upload('a.pdf', PDF)).json()
    business = OTHER
    expect((await upload('b.pdf', PDF)).statusCode).toBe(404)
    expect((await remove(id)).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${ship}` })).statusCode).toBe(404)
    business = BUSINESS
    expect((await read()).attachments.map((f: { id: string }) => f.id)).toEqual([id])
    expect(store.put).toHaveLength(1)
  })
})
