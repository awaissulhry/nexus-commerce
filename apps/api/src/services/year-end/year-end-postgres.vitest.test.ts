/**
 * The end of a year on a REAL PostgreSQL, where two connections work at the same time: everything that is kept is of one view of the
 * database, and two who keep the year at once leave one. Invented goods; Amazon is never called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, between: null as null | (() => Promise<unknown>) }))
vi.mock('@nexus/database', () => ({ default: new Proxy({}, { get: (_t, key) => { const client = state.db?.client; if (!client) throw new Error(`no database (read "${String(key)}")`); const value = client[key]; return typeof value === 'function' ? value.bind(client) : value } }) }))
vi.mock('./amazon-own.js', () => ({ askAmazonOwn: async () => null }))
// Between the first read (the value) and the rest, somebody sells on another connection.
vi.mock('../year-end-check.js', async (original) => {
  const real = await original<typeof import('../year-end-check.js')>()
  return { ...real, readYearEndCheck: async (...args: Parameters<typeof real.readYearEndCheck>) => { await state.between?.(); return real.readYearEndCheck(...args) } }
})

import prisma from '../../db.js'
import { catchUpYearEnd } from '../../jobs/year-end-snapshot.job.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { snapshotYearEndValuation, YearKeptError } from '../year-end-snapshot.service.js'
import type { YearEndFiles } from './year-end-moment.js'

const OTHER = 'year-end-other-business'
const as = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const inside = as(LEGACY_WORKSPACE_ID), other = as(OTHER)
const LAST = new Date().getUTCFullYear() - 1

describe.skipIf(!concurrentDatabaseUrl())(`The end of a year (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "createdAt", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, '2020-01-01', now())`, [OTHER])
    await state.db.pool.query(`UPDATE "Workspace" SET "createdAt" = '2020-01-01' WHERE id = $1`, [LEGACY_WORKSPACE_ID])
    for (const [scope, units] of [[inside, 10], [other, 4]] as const) {
      await scope(async () => {
        const place = await prisma.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'MAIN', name: 'Main' } })
        const p = await prisma.product.create({ data: { sku: 'YE-1', name: 'Test glove', basePrice: 1, costPrice: 5 } })
        await prisma.stockLevel.create({ data: { productId: p.id, locationId: place.id, quantity: units, available: units, reserved: 0 } })
        await prisma.stockMovement.create({ data: { productId: p.id, locationId: place.id, change: units, balanceAfter: units, reason: 'MANUAL_ADJUSTMENT', createdAt: new Date(`${LAST}-03-01T10:00:00Z`) } })
        await prisma.stockCostLayer.create({ data: { productId: p.id, locationId: place.id, unitCost: 5, unitsReceived: units, unitsRemaining: units } })
      })
    }
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)
  beforeEach(async () => { state.between = null; for (const scope of [inside, other]) await scope(async () => { await prisma.yearEndSnapshot.deleteMany({}); await prisma.auditLog.deleteMany({ where: { entityType: 'YearEndSnapshot' } }); await prisma.cronRun.deleteMany({}) }) })
  const kept = (scope = inside) => scope(() => prisma.yearEndSnapshot.findMany({}))

  it('🔴 a sale that is booked while Nexus reads is in none of the lists', async () => {
    let sold = 0
    state.between = async () => {
      if (sold++) return
      await inside(async () => {
        const [p, place] = [await prisma.product.findFirstOrThrow({ where: { sku: 'YE-1' } }), await prisma.stockLocation.findFirstOrThrow({ where: { code: 'MAIN' } })]
        await prisma.stockLevel.updateMany({ where: { productId: p.id }, data: { quantity: 9, available: 9 } })
        await prisma.stockCostLayer.updateMany({ where: { productId: p.id }, data: { unitsRemaining: 9 } })
        await prisma.stockMovement.create({ data: { productId: p.id, locationId: place.id, change: -1, balanceAfter: 9, reason: 'ORDER_PLACED' } })
      })
    }
    await inside(() => snapshotYearEndValuation(LAST, { once: true }))
    const [row] = await kept()
    const files = row.files as unknown as YearEndFiles
    expect(sold).toBe(1)
    expect([row.totalUnits, (row.layerCheck as any).products, files.pieces, files.layers[0].units, files.movedSince]).toEqual([
      10, [expect.objectContaining({ shelf: 10, layers: 10 })], [{ sku: 'YE-1', place: 'MAIN', units: 10, since: 0, explained: true }], 10, 0,
    ])
    await inside(async () => { await prisma.stockLevel.updateMany({ data: { quantity: 10, available: 10 } }); await prisma.stockCostLayer.updateMany({ data: { unitsRemaining: 10 } }); await prisma.stockMovement.deleteMany({ where: { change: -1 } }) })
  }, 60_000)

  it('🔴 two schedulers and a person at once: one year is kept, once, and nothing was written over', async () => {
    const look = () => inside(() => catchUpYearEnd(new Date(`${LAST + 1}-01-01T00:05:00Z`)))
    const person = () => inside(() => snapshotYearEndValuation(LAST, { by: 'person', once: true })).then(() => 'kept', (error) => (error instanceof YearKeptError ? 'refused' : String(error)))
    // Nobody writes before all three have read.
    let here = 0, go = () => {}
    const all = new Promise<void>((done) => { go = done })
    state.between = async () => { if (++here === 3) go(); await all }
    const [, , said] = await Promise.all([look(), look(), person()])
    expect(['kept', 'refused']).toContain(said)
    const rows = await kept()
    expect(rows).toHaveLength(1)
    expect(rows[0].savedBy).toBe(said === 'kept' ? 'person' : 'system')
    expect(await inside(() => prisma.auditLog.count({ where: { entityType: 'YearEndSnapshot' } }))).toBe(0)
    // Who came second was told that the year is kept, not that something broke.
    expect((await inside(() => prisma.cronRun.findMany({ where: { jobName: 'year-end-snapshot' }, select: { status: true } }))).map((r) => r.status)).toEqual(['SUCCESS', 'SUCCESS'])
  }, 60_000)

  it('🔴 two businesses at the same moment: each row holds its own pieces', async () => {
    await Promise.all([inside(() => snapshotYearEndValuation(LAST, { once: true })), other(() => snapshotYearEndValuation(LAST, { once: true }))])
    expect([await kept(), await kept(other)].map((rows) => rows.map((r) => [r.workspaceId, r.totalUnits, (r.files as unknown as YearEndFiles).pieces[0].units]))).toEqual([[[LEGACY_WORKSPACE_ID, 10, 10]], [[OTHER, 4, 4]]])
  }, 60_000)
})
