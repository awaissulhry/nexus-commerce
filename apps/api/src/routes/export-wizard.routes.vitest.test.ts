/**
 * EXP-1 — the export routes: the person who makes an export is the signed-in person (never the body), and the
 * download answers 403 with plain words to a person who may not see a money column the file holds.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'

const COSTS = FIELDS.financialsCostsView
const COLUMNS = [{ id: 'sku', label: 'SKU' }, { id: 'costPrice', label: 'Cost price' }]
const jobs = new Map<string, Record<string, unknown>>()

const prismaMock = {
  exportJob: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const job = { id: 'job1', workspaceId: 'w1', createdAt: new Date(), status: 'PENDING', withheldColumns: [], rowCount: 0, bytes: 0, ...data }
      jobs.set('job1', job)
      return job
    },
    // Honours `select`, as Prisma does: the list's select never names the file.
    findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
      const job = jobs.get(where.id)
      if (!job || !select) return job ?? null
      return Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, job[key] ?? null]))
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const job = { ...jobs.get(where.id), ...data }
      jobs.set(where.id, job)
      return job
    },
  },
  product: { findMany: async () => [{ sku: 'A', costPrice: 12.5 }] },
  userProfile: { findUnique: async () => null, findMany: async () => [] },
  scheduledExport: { findMany: async () => [] },
}
vi.mock('../db.js', () => ({ default: prismaMock }))

let viewer: ResolvedPermissions | undefined
let app: FastifyInstance
beforeAll(async () => {
  const { default: routes } = await import('./export-wizard.routes.js')
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.__rbacResolved = viewer
    request.authUser = { id: 'u1' } as never
  })
  await app.register(routes, { prefix: '/api' })
})
afterAll(async () => { await app.close() })

const ENV = ['NEXUS_RBAC_MODE', 'NEXUS_WORKSPACES_ENABLED'] as const
let saved: Record<string, string | undefined> = {}
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]))
  process.env.NEXUS_RBAC_MODE = 'enforce'
  delete process.env.NEXUS_WORKSPACES_ENABLED
  jobs.clear()
  jobs.set('done', {
    id: 'done', workspaceId: 'w1', jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS,
    withheldColumns: [], status: 'COMPLETED', rowCount: 1, bytes: 20, createdAt: new Date(),
    artifactBase64: Buffer.from('SKU,Cost price\nA,12.50\n').toString('base64'),
  })
})
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

describe('GET /api/export-jobs/:id/download', () => {
  it('a downloader who may see costs gets the file', async () => {
    viewer = { isOwner: false, permissions: new Set([COSTS]) }
    const res = await app.inject({ method: 'GET', url: '/api/export-jobs/done/download' })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('12.50')
  })

  it('a downloader who may not see costs gets 403 with plain words and the missing right', async () => {
    viewer = { isOwner: false, permissions: new Set(['products.export']) }
    const res = await app.inject({ method: 'GET', url: '/api/export-jobs/done/download' })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toMatchObject({ error: 'download_refused', missing: [COSTS] })
    expect(res.body).not.toContain('12.50')
  })

  it('an old file without a column list is refused for a downloader without the rights', async () => {
    viewer = { isOwner: false, permissions: new Set(['products.export']) }
    jobs.set('done', { ...jobs.get('done'), columns: null })
    const res = await app.inject({ method: 'GET', url: '/api/export-jobs/done/download' })
    expect(res.statusCode).toBe(403)
  })
})

describe('GET /api/export-jobs/:id and POST /api/export-jobs', () => {
  it('the get never carries the file', async () => {
    viewer = { isOwner: true, permissions: new Set() }
    const res = await app.inject({ method: 'GET', url: '/api/export-jobs/done' })
    expect(res.statusCode).toBe(200)
    expect(res.json().job).not.toHaveProperty('artifactBase64')
  })

  it('the creator is the signed-in person, never a value in the body', async () => {
    viewer = { isOwner: false, permissions: new Set(['products.export']) }
    const res = await app.inject({
      method: 'POST', url: '/api/export-jobs',
      payload: { jobName: 'Mine', format: 'csv', targetEntity: 'product', columns: COLUMNS, createdBy: 'someone-else' },
    })
    expect(res.statusCode).toBe(201)
    expect(jobs.get('job1')?.createdBy).toBe('u1')
    expect(res.json().job).not.toHaveProperty('artifactBase64')
  })
})
