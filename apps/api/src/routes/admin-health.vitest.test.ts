/**
 * GET /admin/health is open without a sign-in (permissions-manifest.ts): the whole internet can ask it.
 *
 * 🔴 WHAT THIS GUARDS (27 December 2026). It told four numbers of faults in the products to everybody, and read every product of every
 * business for each question. Nobody outside needs them: it says whether Nexus works, and nothing else. The numbers stand in
 * GET /admin/validation/report, for a person with the right `admin.view`. The release and the server ask /api/health/ready.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const database = vi.hoisted(() => ({ works: true }))
vi.mock('../db.js', () => ({ default: { $queryRaw: vi.fn(async () => { if (!database.works) throw new Error('connect ECONNREFUSED 10.0.0.7:5432'); return [{ one: 1 }] }) } }))
const validate = vi.hoisted(() => vi.fn(async () => ({ isValid: false, orphanedVariants: 0, inconsistentThemes: 12, missingAttributes: 7, invalidChannelListings: 3, issues: [] })))
vi.mock('../services/sync/data-validation.service.js', async (original) => ({ ...(await original<object>()), DataValidationService: class { validateAllProducts = validate } }))

import { PUBLIC, permissionForRoute } from '../lib/auth/permissions-manifest.js'

let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  await app.register((await import('./admin.js')).adminRoutes)
  await app.ready()
}, 120_000)
afterAll(async () => { await app.close() })

it('🔴 says that Nexus works, and no number of faults', async () => {
  expect(permissionForRoute('GET', '/admin/health')).toBe(PUBLIC)
  const answer = await app.inject('/admin/health')
  expect([answer.statusCode, answer.json()]).toEqual([200, { status: 'healthy' }])
  expect(answer.headers['cache-control']).toBe('no-store')
  expect(validate).not.toHaveBeenCalled()
})

it('says that it does not work when the database does not answer, without the address of the database', async () => {
  database.works = false
  try {
    const answer = await app.inject('/admin/health')
    expect([answer.statusCode, answer.json()]).toEqual([503, { status: 'unhealthy' }])
  } finally { database.works = true }
})

it('the numbers stay where a person with the right reads them', async () => {
  expect(permissionForRoute('GET', '/admin/validation/report')).toBe('admin.view')
  expect((await app.inject('/admin/validation/report')).json()).toMatchObject({ data: { inconsistentThemes: 12, missingAttributes: 7, invalidChannelListings: 3 } })
})
