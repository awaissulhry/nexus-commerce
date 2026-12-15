/**
 * FBA v3 FB-14 — the proof store.
 *
 *   add      kind / mime / size checked (400 REFUSED, 413 TOO_LARGE), the plan must exist (404); a scale reading may come
 *            without a photo; keepUntil = + 18 months; the same bytes twice on one plan → the first row (duplicate), one
 *            upload; on another plan → its own row; no file store → 503 STORAGE_OFF and nothing kept.
 *   list     by plan, shipment, box, kind; a deleted row only with includeDeleted.
 *   delete   a signed-in person only (403); soft, one audit row; again → 409 DELETED; held by a claim → 409 HELD.
 *   purge    only rows past keepUntil that no claim holds lose the file; the row stays; a second run does nothing; a
 *            store that refuses leaves the row for the next run.
 *
 * Real SQL (PGlite with the production schema and row-level security); the file store is a fake.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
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
const audit = vi.hoisted(() => ({ write: vi.fn(async () => undefined) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: audit }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const NOW = new Date('2026-12-14T10:21:00.000Z')
const jpeg = (text: string) => ({ buffer: Buffer.from(text), filename: 'box-5.jpg', mime: 'image/jpeg' })
const pdf = (text: string) => ({ buffer: Buffer.from(text), filename: 'labels.pdf', mime: 'application/pdf' })

function fakeStorage() {
  let n = 0
  const store = {
    on: true,
    failRemove: false,
    files: new Map<string, string>(),
    removed: [] as string[],
    configured: () => store.on,
    put: vi.fn(async (buffer: Buffer, options: { folder: string; mime: string }) => {
      const key = `${options.folder}/f${++n}`
      store.files.set(key, buffer.toString())
      return { key, url: `https://files.example.test/${key}` }
    }),
    remove: vi.fn(async (key: string) => {
      if (store.failRemove) throw new Error('store down')
      store.files.delete(key)
      store.removed.push(key)
    }),
  }
  return store
}

let svc: typeof import('./proof-files.service.js')
const ids = { plan: '', other: '' }
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number } } }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.plan = (await db().fbaInboundPlanV2.create({ data: { name: 'IT restock 12-15' } })).id
    ids.other = (await db().fbaInboundPlanV2.create({ data: { name: 'DE restock' } })).id
  })
  svc = await import('./proof-files.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  await inside(() => db().fbaProofFile.deleteMany({}))
})

describe('add', () => {
  it('keeps a box photo with its box, product, uploader and keepUntil 18 months on', async () => {
    const storage = fakeStorage()
    const added = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', boxRef: 'FBAxxxU000005', productId: 'p-blk-l', shipmentId: 'FBA15K2XQ7RM', takenAt: '2026-12-14T10:20:00.000Z', note: 'open', file: jpeg('photo-1') }, marco, { now: NOW, storage }))
    expect(added.duplicate).toBe(false)
    expect(added.proof).toMatchObject({
      planId: ids.plan, kind: 'BOX_PHOTO', boxRef: 'FBAxxxU000005', productId: 'p-blk-l', shipmentId: 'FBA15K2XQ7RM', mime: 'image/jpeg', bytes: 7,
      uploadedBy: 'marco@example.test', note: 'open', held: false, takenAt: '2026-12-14T10:20:00.000Z',
      keepUntil: '2028-06-14T10:21:00.000Z', createdAt: NOW.toISOString(), deletedAt: null, purgedAt: null,
    })
    expect(added.proof.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(added.proof.url).toBe(`https://files.example.test/fba-proof/${LEGACY_WORKSPACE_ID}/${ids.plan}/f1`)
    expect(storage.put).toHaveBeenCalledTimes(1)
  })

  it('the same bytes twice on one plan: the first row, one upload; on another plan: its own row', async () => {
    const storage = fakeStorage()
    const first = await inside(() => svc.addProof(ids.plan, { kind: 'LABEL_PDF', file: pdf('labels') }, marco, { now: NOW, storage }))
    const again = await inside(() => svc.addProof(ids.plan, { kind: 'LABEL_PDF', file: pdf('labels') }, marco, { now: NOW, storage }))
    expect(again).toEqual({ proof: first.proof, duplicate: true })
    expect(storage.put).toHaveBeenCalledTimes(1)
    const elsewhere = await inside(() => svc.addProof(ids.other, { kind: 'LABEL_PDF', file: pdf('labels') }, marco, { now: NOW, storage }))
    expect(elsewhere.duplicate).toBe(false)
    expect(elsewhere.proof.id).not.toBe(first.proof.id)
  })

  it('a scale reading without a photo; weightGrams only with SCALE_WEIGHT', async () => {
    const storage = fakeStorage()
    const weighed = await inside(() => svc.addProof(ids.plan, { kind: 'SCALE_WEIGHT', boxRef: '5', weightGrams: '16900' }, marco, { now: NOW, storage }))
    expect(weighed.proof).toMatchObject({ kind: 'SCALE_WEIGHT', weightGrams: 16_900, url: null, sha256: null })
    expect(storage.put).not.toHaveBeenCalled()
    expect(await caught(() => inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', weightGrams: 100, file: jpeg('x') }, marco, { now: NOW, storage })))).toMatchObject({ code: 'REFUSED', httpStatus: 400 })
    expect(await caught(() => inside(() => svc.addProof(ids.plan, { kind: 'SCALE_WEIGHT' }, marco, { now: NOW, storage })))).toMatchObject({ code: 'REFUSED' })
  })

  it('refuses a wrong kind, a wrong file type, an empty or too large file, a wrong date — and a plan that is not there', async () => {
    const storage = fakeStorage()
    const add = (planId: string, input: Parameters<typeof svc.addProof>[1]) => caught(() => inside(() => svc.addProof(planId, input, marco, { now: NOW, storage })))
    expect(await add(ids.plan, { kind: 'SELFIE', file: jpeg('x') })).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('BOX_PHOTO') })
    expect(await add(ids.plan, { kind: 'LABEL_PDF', file: jpeg('x') })).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('application/pdf') })
    expect(await add(ids.plan, { kind: 'BOX_PHOTO', file: { buffer: Buffer.alloc(0), filename: 'a.jpg', mime: 'image/jpeg' } })).toMatchObject({ code: 'REFUSED' })
    expect(await add(ids.plan, { kind: 'BOX_PHOTO', file: { buffer: Buffer.alloc(svc.FBA_PROOF_MAX_BYTES + 1), filename: 'a.jpg', mime: 'image/jpeg' } })).toMatchObject({ code: 'TOO_LARGE', httpStatus: 413 })
    expect(await add(ids.plan, { kind: 'BOX_PHOTO', takenAt: 'yesterday', file: jpeg('x') })).toMatchObject({ code: 'REFUSED' })
    expect(await add(ids.plan, { kind: 'BOX_PHOTO', takenAt: '2026-12-20T00:00:00.000Z', file: jpeg('x') })).toMatchObject({ code: 'REFUSED', message: 'takenAt is in the future' })
    expect(await add('no-such-plan', { kind: 'BOX_PHOTO', file: jpeg('x') })).toMatchObject({ code: 'NOT_FOUND', httpStatus: 404 })
    expect(storage.put).not.toHaveBeenCalled()
    expect(await inside(() => db().fbaProofFile.count())).toBe(0)
  })

  it('no file store on this server: 503 STORAGE_OFF, nothing kept', async () => {
    const storage = fakeStorage()
    storage.on = false
    expect(await caught(() => inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('x') }, marco, { now: NOW, storage })))).toMatchObject({ code: 'STORAGE_OFF', httpStatus: 503 })
    expect(await inside(() => db().fbaProofFile.count())).toBe(0)
  })
})

describe('list and read', () => {
  it('by plan, shipment, box and kind; deleted rows only when asked; 404 for no plan', async () => {
    const storage = fakeStorage()
    const a = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', boxRef: '5', shipmentId: 'S1', file: jpeg('a') }, marco, { now: NOW, storage }))
    await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', boxRef: '6', shipmentId: 'S1', file: jpeg('b') }, marco, { now: NOW, storage }))
    await inside(() => svc.addProof(ids.plan, { kind: 'CARRIER_PROOF', shipmentId: 'S2', file: pdf('pod') }, marco, { now: NOW, storage }))
    await inside(() => svc.addProof(ids.other, { kind: 'BOX_PHOTO', file: jpeg('c') }, marco, { now: NOW, storage }))

    const all = await inside(() => svc.listProof(ids.plan))
    expect(all).toMatchObject({ planId: ids.plan, keepMonths: 18, kinds: svc.FBA_PROOF_KINDS })
    expect(all.proof).toHaveLength(3)
    expect((await inside(() => svc.listProof(ids.plan, { shipmentId: 'S1' }))).proof.map((p) => p.boxRef)).toEqual(['5', '6'])
    expect((await inside(() => svc.listProof(ids.plan, { boxRef: '5' }))).proof.map((p) => p.id)).toEqual([a.proof.id])
    expect((await inside(() => svc.listProof(ids.plan, { kind: 'CARRIER_PROOF' }))).proof.map((p) => p.shipmentId)).toEqual(['S2'])
    expect(await caught(() => inside(() => svc.listProof(ids.plan, { kind: 'NOPE' })))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => inside(() => svc.listProof('no-such-plan')))).toMatchObject({ code: 'NOT_FOUND' })

    await inside(() => svc.deleteProof(a.proof.id, {}, marco, NOW))
    expect((await inside(() => svc.listProof(ids.plan))).proof).toHaveLength(2)
    expect((await inside(() => svc.listProof(ids.plan, { includeDeleted: '1' }))).proof).toHaveLength(3)

    expect(await inside(() => svc.readProof(a.proof.id))).toMatchObject({ id: a.proof.id, url: a.proof.url, deletedBy: 'marco@example.test' })
    expect(await caught(() => inside(() => svc.readProof('nope')))).toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('delete', () => {
  it('a signed-in person, soft, one audit row; again 409 DELETED; the same bytes may then be kept again', async () => {
    const storage = fakeStorage()
    const kept = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('a') }, marco, { now: NOW, storage }))
    expect(await caught(() => inside(() => svc.deleteProof(kept.proof.id, {}, { actor: 'fba-proof', userId: null }, NOW)))).toMatchObject({ code: 'FORBIDDEN', httpStatus: 403 })

    const gone = await inside(() => svc.deleteProof(kept.proof.id, { reason: 'wrong box' }, marco, NOW))
    expect(gone).toMatchObject({ deletedAt: NOW.toISOString(), deletedBy: 'marco@example.test', deleteReason: 'wrong box', url: kept.proof.url })
    expect(audit.write).toHaveBeenCalledTimes(1)
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-marco', entityType: 'FbaProofFile', entityId: kept.proof.id, action: 'delete_fba_proof' }))
    expect(storage.remove).not.toHaveBeenCalled()

    expect(await caught(() => inside(() => svc.deleteProof(kept.proof.id, {}, marco, NOW)))).toMatchObject({ code: 'DELETED', httpStatus: 409 })
    expect(await caught(() => inside(() => svc.deleteProof('nope', {}, marco, NOW)))).toMatchObject({ code: 'NOT_FOUND' })
    expect(audit.write).toHaveBeenCalledTimes(1)

    const again = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('a') }, marco, { now: NOW, storage }))
    expect(again.duplicate).toBe(false)
  })

  it('a row a claim holds: 409 HELD, nothing changes', async () => {
    const storage = fakeStorage()
    const kept = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('a') }, marco, { now: NOW, storage }))
    await inside(() => db().fbaProofFile.update({ where: { id: kept.proof.id }, data: { heldBy: 'claim:c-1' } }))
    expect(await caught(() => inside(() => svc.deleteProof(kept.proof.id, {}, marco, NOW)))).toMatchObject({ code: 'HELD', httpStatus: 409 })
    expect(await inside(() => svc.readProof(kept.proof.id))).toMatchObject({ held: true, heldBy: 'claim:c-1', deletedAt: null })
    expect(audit.write).not.toHaveBeenCalled()
  })
})

describe('purge (the retention cron)', () => {
  it('only rows past keepUntil that no claim holds lose their file; rows stay; a second run does nothing', async () => {
    const storage = fakeStorage()
    const old = new Date('2025-01-01T00:00:00.000Z')
    const expired = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('old') }, marco, { now: old, storage }))
    const expiredHeld = await inside(() => svc.addProof(ids.plan, { kind: 'CARRIER_PROOF', file: pdf('old-pod') }, marco, { now: old, storage }))
    const expiredDeleted = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('old-2') }, marco, { now: old, storage }))
    const expiredReading = await inside(() => svc.addProof(ids.plan, { kind: 'SCALE_WEIGHT', weightGrams: 1000 }, marco, { now: old, storage }))
    const fresh = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('new') }, marco, { now: NOW, storage }))
    await inside(() => db().fbaProofFile.update({ where: { id: expiredHeld.proof.id }, data: { heldBy: 'claim:c-1' } }))
    await inside(() => svc.deleteProof(expiredDeleted.proof.id, { reason: 'blurry' }, marco, old))

    const run = await inside(() => svc.purgeExpiredProof({ now: NOW, storage }))
    expect(run).toEqual({ scanned: 3, purged: 3, failed: 0 })
    expect(storage.removed.sort()).toEqual([expired.proof, expiredDeleted.proof].map((p) => p.url!.replace('https://files.example.test/', '')).sort())

    const read = (id: string) => inside(() => svc.readProof(id))
    expect(await read(expired.proof.id)).toMatchObject({ purgedAt: NOW.toISOString(), url: null, deletedAt: NOW.toISOString(), deletedBy: 'retention', deleteReason: 'RETENTION' })
    expect(await read(expiredDeleted.proof.id)).toMatchObject({ purgedAt: NOW.toISOString(), deletedBy: 'marco@example.test', deleteReason: 'blurry' })
    expect(await read(expiredReading.proof.id)).toMatchObject({ purgedAt: NOW.toISOString(), weightGrams: 1000 })
    expect(await read(expiredHeld.proof.id)).toMatchObject({ purgedAt: null, url: expiredHeld.proof.url, deletedAt: null })
    expect(await read(fresh.proof.id)).toMatchObject({ purgedAt: null, deletedAt: null })
    expect(await inside(() => db().fbaProofFile.count())).toBe(5)

    expect(await inside(() => svc.purgeExpiredProof({ now: NOW, storage }))).toEqual({ scanned: 0, purged: 0, failed: 0 })
    expect(storage.remove).toHaveBeenCalledTimes(2)
  })

  it('a store that refuses leaves the row as it was, for the next run', async () => {
    const storage = fakeStorage()
    const kept = await inside(() => svc.addProof(ids.plan, { kind: 'BOX_PHOTO', file: jpeg('old') }, marco, { now: new Date('2025-01-01T00:00:00.000Z'), storage }))
    storage.failRemove = true
    expect(await inside(() => svc.purgeExpiredProof({ now: NOW, storage }))).toEqual({ scanned: 1, purged: 0, failed: 1 })
    expect(await inside(() => svc.readProof(kept.proof.id))).toMatchObject({ purgedAt: null, url: kept.proof.url, deletedAt: null, deletedBy: null })
    storage.failRemove = false
    expect(await inside(() => svc.purgeExpiredProof({ now: NOW, storage }))).toEqual({ scanned: 1, purged: 1, failed: 0 })
  })
})
