/**
 * FBA v3 FB-14 — the routes under /api/fba/inbound/plans/:planId/proof and /api/fba/inbound/proof/:id.
 *
 *   permission  every route maps to `inbound.manage`; an inventory viewer is refused (403) and the service never runs.
 *   upload      multipart: the fields before the file reach the service with the bytes, filename and type; JSON for a
 *               scale reading; a form with no file part → 400; 201 for a new row, 200 for the same bytes again.
 *   double      the POST and the DELETE are keyed: one Idempotency-Key runs once, a resend replays the answer.
 *   errors      a thrown FbaProofError answers its status (400 / 404 / 409 / 413 / 503) with { ok: false, code, error }.
 *   who         the session user, never a body field.
 *
 * Real SQL (PGlite: the command receipts), the real route plugin, multipart and hooks; the service is a spy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { FEATURES as F } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn(async () => undefined) }))
vi.mock('../services/fba-automation/proof-files.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/fba-automation/proof-files.service.js')>()
  return { FbaProofError: real.FbaProofError, addProof: vi.fn(), listProof: vi.fn(), readProof: vi.fn(), deleteProof: vi.fn() }
})

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { FbaProofError, addProof, deleteProof, listProof, readProof } from '../services/fba-automation/proof-files.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inboundManage].join(',')
const VIEWER = [F.inventoryView].join(',')
const WHO = { actor: 'marco@example.test', userId: 'u-marco' }
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': MANAGER, ...headers } })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}

/** A multipart body: the fields, then (optionally) one file part. */
function form(fields: Record<string, string>, file?: { name?: string; filename: string; type: string; content: string }) {
  const boundary = '----fb14proof'
  const parts = Object.entries(fields).map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
  if (file) parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${file.name ?? 'file'}"; filename="${file.filename}"\r\nContent-Type: ${file.type}\r\n\r\n${file.content}\r\n`)
  return { payload: `${parts.join('')}--${boundary}--\r\n`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1 } })
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-marco', email: 'marco@example.test', roleKeys: [] } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./fba-proof.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

describe('fba proof routes', () => {
  it('every route is inbound.manage; an inventory viewer is refused and the service never runs', async () => {
    expect(permissionForRoute('GET', '/api/fba/inbound/plans/:planId/proof')).toBe(F.inboundManage)
    expect(permissionForRoute('POST', '/api/fba/inbound/plans/:planId/proof')).toBe(F.inboundManage)
    expect(permissionForRoute('GET', '/api/fba/inbound/proof/:id')).toBe(F.inboundManage)
    expect(permissionForRoute('DELETE', '/api/fba/inbound/proof/:id')).toBe(F.inboundManage)
    const viewer = { 'x-test-permissions': VIEWER }
    expect((await call('GET', '/api/fba/inbound/plans/p-1/proof', undefined, viewer)).status).toBe(403)
    expect((await call('POST', '/api/fba/inbound/plans/p-1/proof', { kind: 'SCALE_WEIGHT', weightGrams: 1 }, viewer)).status).toBe(403)
    expect((await call('GET', '/api/fba/inbound/proof/x', undefined, viewer)).status).toBe(403)
    expect((await call('DELETE', '/api/fba/inbound/proof/x', {}, viewer)).status).toBe(403)
    expect(addProof).not.toHaveBeenCalled()
    expect(deleteProof).not.toHaveBeenCalled()
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fba/inbound/plans/:planId/proof')
    expect(METHOD_COMMAND_SCOPE_ROUTES).toContain('DELETE /api/fba/inbound/proof/:id')
  })

  it('GET list and GET one answer the service; the query reaches it', async () => {
    vi.mocked(listProof).mockResolvedValueOnce({ planId: 'p-1', proof: [], kinds: [], keepMonths: 18 } as never)
    expect(await call('GET', '/api/fba/inbound/plans/p-1/proof?boxRef=5&kind=BOX_PHOTO')).toEqual({ status: 200, body: { planId: 'p-1', proof: [], kinds: [], keepMonths: 18 } })
    expect(listProof).toHaveBeenCalledWith('p-1', { boxRef: '5', kind: 'BOX_PHOTO' })
    vi.mocked(readProof).mockResolvedValueOnce({ id: 'pf-1', url: 'https://files.example.test/a' } as never)
    expect(await call('GET', '/api/fba/inbound/proof/pf-1')).toEqual({ status: 200, body: { id: 'pf-1', url: 'https://files.example.test/a' } })
  })

  it('POST multipart: the fields and the file reach the service; 201 new, 200 the same bytes again', async () => {
    vi.mocked(addProof).mockResolvedValueOnce({ proof: { id: 'pf-1' }, duplicate: false } as never)
    const body = form({ kind: 'BOX_PHOTO', boxRef: '5', productId: 'p-blk-l', note: 'open', uploadedBy: 'someone-else' }, { filename: 'box-5.jpg', type: 'image/jpeg', content: 'JPEGBYTES' })
    expect(await call('POST', '/api/fba/inbound/plans/p-1/proof', body.payload, body.headers)).toEqual({ status: 201, body: { proof: { id: 'pf-1' }, duplicate: false } })
    const [planId, input, who] = vi.mocked(addProof).mock.calls[0]
    expect(planId).toBe('p-1')
    expect(who).toEqual(WHO)
    expect(input).toMatchObject({ kind: 'BOX_PHOTO', boxRef: '5', productId: 'p-blk-l', note: 'open', file: { filename: 'box-5.jpg', mime: 'image/jpeg' } })
    expect(input).not.toHaveProperty('uploadedBy')
    expect(input.file!.buffer.toString()).toBe('JPEGBYTES')

    vi.mocked(addProof).mockResolvedValueOnce({ proof: { id: 'pf-1' }, duplicate: true } as never)
    expect((await call('POST', '/api/fba/inbound/plans/p-1/proof', body.payload, body.headers)).status).toBe(200)
  })

  it('POST JSON: a scale reading without a photo; a form with no file part → 400 and no service call', async () => {
    vi.mocked(addProof).mockResolvedValueOnce({ proof: { id: 'pf-2' }, duplicate: false } as never)
    expect((await call('POST', '/api/fba/inbound/plans/p-1/proof', { kind: 'SCALE_WEIGHT', boxRef: '5', weightGrams: 16900 })).status).toBe(201)
    expect(vi.mocked(addProof).mock.calls[0][1]).toEqual({ kind: 'SCALE_WEIGHT', boxRef: '5', weightGrams: 16900, shipmentId: undefined, productId: undefined, takenAt: undefined, note: undefined })

    const noFile = form({ kind: 'BOX_PHOTO' })
    expect(await call('POST', '/api/fba/inbound/plans/p-1/proof', noFile.payload, noFile.headers)).toEqual({ status: 400, body: { ok: false, code: 'REFUSED', error: 'Send a multipart form with one file part named "file"' } })
    const wrongName = form({ kind: 'BOX_PHOTO' }, { name: 'photo', filename: 'a.jpg', type: 'image/jpeg', content: 'x' })
    expect((await call('POST', '/api/fba/inbound/plans/p-1/proof', wrongName.payload, wrongName.headers)).body).toMatchObject({ code: 'REFUSED', error: 'The file part is named "file"' })
    expect(addProof).toHaveBeenCalledTimes(1)
  })

  it('one Idempotency-Key uploads once and deletes once: a resend replays the answer', async () => {
    vi.mocked(addProof).mockResolvedValue({ proof: { id: 'pf-3' }, duplicate: false } as never)
    const body = form({ kind: 'LABEL_PDF' }, { filename: 'labels.pdf', type: 'application/pdf', content: '%PDF' })
    const first = await call('POST', '/api/fba/inbound/plans/p-1/proof', body.payload, { ...body.headers, 'idempotency-key': 'proof-up-1' })
    expect(first.status).toBe(201)
    expect(await call('POST', '/api/fba/inbound/plans/p-1/proof', body.payload, { ...body.headers, 'idempotency-key': 'proof-up-1' })).toEqual(first)
    expect(addProof).toHaveBeenCalledTimes(1)

    vi.mocked(deleteProof).mockResolvedValueOnce({ id: 'pf-3', deletedAt: '2026-12-14T10:00:00.000Z' } as never)
    const gone = await call('DELETE', '/api/fba/inbound/proof/pf-3', { reason: 'wrong box' }, { 'idempotency-key': 'proof-del-1' })
    expect(gone).toEqual({ status: 200, body: { id: 'pf-3', deletedAt: '2026-12-14T10:00:00.000Z' } })
    expect(deleteProof).toHaveBeenCalledWith('pf-3', { reason: 'wrong box' }, WHO)
    expect(await call('DELETE', '/api/fba/inbound/proof/pf-3', { reason: 'wrong box' }, { 'idempotency-key': 'proof-del-1' })).toEqual(gone)
    expect(deleteProof).toHaveBeenCalledTimes(1)
  })

  it('a refusal keeps its status: 400, 404, 409 HELD / DELETED, 413, 503', async () => {
    const refusals: Array<[FbaProofError, number]> = [
      [new FbaProofError('REFUSED', 'LABEL_PDF takes application/pdf'), 400],
      [new FbaProofError('NOT_FOUND', 'No FBA plan p-9'), 404],
      [new FbaProofError('TOO_LARGE', 'The file is 21.0 MB; at most 20 MB'), 413],
      [new FbaProofError('STORAGE_OFF', 'The file store is not set up'), 503],
    ]
    for (const [error, status] of refusals) {
      vi.mocked(addProof).mockRejectedValueOnce(error)
      expect(await call('POST', '/api/fba/inbound/plans/p-9/proof', { kind: 'SCALE_WEIGHT', weightGrams: 1 })).toEqual({ status, body: { ok: false, code: error.code, error: error.message } })
    }
    vi.mocked(deleteProof).mockRejectedValueOnce(new FbaProofError('HELD', 'A claim needs this proof (claim:c-1): it cannot be deleted'))
    expect(await call('DELETE', '/api/fba/inbound/proof/pf-1', {})).toEqual({ status: 409, body: { ok: false, code: 'HELD', error: 'A claim needs this proof (claim:c-1): it cannot be deleted' } })
    vi.mocked(deleteProof).mockRejectedValueOnce(new FbaProofError('DELETED', 'Someone deleted this proof first'))
    expect((await call('DELETE', '/api/fba/inbound/proof/pf-1', {})).body).toMatchObject({ code: 'DELETED' })
    vi.mocked(listProof).mockRejectedValueOnce(new FbaProofError('NOT_FOUND', 'No FBA plan p-9'))
    expect((await call('GET', '/api/fba/inbound/plans/p-9/proof')).status).toBe(404)
  })
})
