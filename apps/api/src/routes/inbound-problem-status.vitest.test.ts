/**
 * Problems — a status change cannot overwrite another one (409), and the bulk status change (N8).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - PATCH with fromStatus: two changes from the same status → the first wins, the second gets 409 STATUS_CHANGED with
 *     `current`, and the row keeps the first change (no lost update).
 *   - PATCH without fromStatus still works (old callers); a bad fromStatus is a 400.
 *   - Bulk: a stale row is skipped with its current status, the others change; a repeat is harmless; an unknown id is
 *     skipped with current null; all problems decided → the received shipment moves to RECONCILED.
 *   - Bulk refuses an empty list, more than 200 rows, and rows without fromStatus.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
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
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'ps-wh', code: 'PS-MAIN', name: 'Test main', isDefault: true } as never })
    for (const id of ['one', 'bulk']) {
      await db().inboundShipment.create({
        data: {
          id: `ps-${id}`, type: 'SUPPLIER', status: 'RECEIVED', warehouseId: 'ps-wh', reference: `TEST-PS-${id}`,
          items: { create: [{ sku: `PS-${id}`, quantityExpected: 2, quantityReceived: 2, quantityPassed: 2 }] },
        } as never,
      })
    }
    const problem = (id: string, inboundShipmentId: string, status = 'REPORTED') =>
      db().inboundDiscrepancy.create({ data: { id, inboundShipmentId, reasonCode: 'DAMAGED', status } as never })
    await problem('ps-p1', 'ps-one')
    await problem('ps-p2', 'ps-one')
    await problem('ps-b1', 'ps-bulk')
    await problem('ps-b2', 'ps-bulk')
    await problem('ps-b3', 'ps-bulk', 'ACKNOWLEDGED')
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const patch = (did: string, payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/api/fulfillment/inbound/discrepancies/${did}`, payload })
const bulk = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/fulfillment/inbound/discrepancies/bulk-status', payload })
const statusOf = async (id: string) => (await scoped(() => db().inboundDiscrepancy.findUnique({ where: { id } })))?.status
const shipStatus = async (id: string) => (await scoped(() => db().inboundShipment.findUnique({ where: { id } })))?.status

describe('Problems — no lost update on a status change', () => {
  it('🔴 two changes from the same status: the first wins, the second gets 409 with current', async () => {
    const first = await patch('ps-p1', { status: 'RESOLVED', fromStatus: 'REPORTED', resolutionNotes: 'Credit note' })
    expect(first.statusCode, first.body).toBe(200)
    const second = await patch('ps-p1', { status: 'WAIVED', fromStatus: 'REPORTED' })
    expect(second.statusCode, second.body).toBe(409)
    expect(second.json()).toMatchObject({ code: 'STATUS_CHANGED', current: 'RESOLVED' })
    // IB-6: the sentence names the status in the page's words, never the code.
    expect(second.json().error).toBe('This problem changed to Resolved since you opened it. Reload to see the change.')
    expect(await statusOf('ps-p1')).toBe('RESOLVED')
  })

  it('without fromStatus it works as before; a bad fromStatus is a 400', async () => {
    const res = await patch('ps-p2', { status: 'ACKNOWLEDGED' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ id: 'ps-p2', status: 'ACKNOWLEDGED' })
    expect((await patch('ps-p2', { status: 'RESOLVED', fromStatus: 'NOPE' })).statusCode).toBe(400)
  })
})

describe('Problems — bulk status (N8)', () => {
  it('🔴 a stale row is skipped with its current status; the others change; unknown id is skipped', async () => {
    // Someone disputed b2 after the list was read.
    await scoped(() => db().inboundDiscrepancy.update({ where: { id: 'ps-b2' }, data: { status: 'DISPUTED' } }))
    const res = await bulk({
      status: 'RESOLVED', resolutionNotes: 'Replaced',
      rows: [{ id: 'ps-b1', fromStatus: 'REPORTED' }, { id: 'ps-b2', fromStatus: 'REPORTED' }, { id: 'ps-b3', fromStatus: 'ACKNOWLEDGED' }, { id: 'ps-none', fromStatus: 'REPORTED' }],
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({ changed: ['ps-b1', 'ps-b3'], skipped: [{ id: 'ps-b2', current: 'DISPUTED' }, { id: 'ps-none', current: null }] })
    expect(await statusOf('ps-b1')).toBe('RESOLVED')
    expect(await statusOf('ps-b2')).toBe('DISPUTED')
    // Every problem is decided now (RESOLVED / DISPUTED) → the received shipment is reconciled.
    expect(await shipStatus('ps-bulk')).toBe('RECONCILED')
  })

  it('🔴 a repeated click is harmless: rows already at the target count as changed', async () => {
    const res = await bulk({ status: 'RESOLVED', rows: [{ id: 'ps-b1', fromStatus: 'REPORTED' }] })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({ changed: ['ps-b1'], skipped: [] })
  })

  it('refuses an empty list, more than 200 rows, rows without fromStatus and a bad status', async () => {
    expect((await bulk({ status: 'RESOLVED', rows: [] })).statusCode).toBe(400)
    expect((await bulk({ status: 'RESOLVED', rows: Array.from({ length: 201 }, (_, n) => ({ id: `x${n}`, fromStatus: 'REPORTED' })) })).statusCode).toBe(400)
    expect((await bulk({ status: 'RESOLVED', rows: [{ id: 'ps-b1' }] })).statusCode).toBe(400)
    expect((await bulk({ status: 'DONE', rows: [{ id: 'ps-b1', fromStatus: 'REPORTED' }] })).statusCode).toBe(400)
  })
})
