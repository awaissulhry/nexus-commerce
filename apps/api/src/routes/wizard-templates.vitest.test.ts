import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const db = vi.hoisted(() => ({
  wizardTemplate: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('../db.js', () => ({ default: db }))
import routes from './wizard-templates.routes.js'

const updatedAt = new Date('2026-09-06T09:00:00.000Z')
const template = {
  id: 'preset-1', name: 'Outerwear', description: null, categoryHint: 'Jackets',
  channels: [{ platform: 'EBAY', marketplace: 'IT' }],
  defaults: { skuStrategy: { childSku: 'per-marketplace', parentSku: 'shared' }, variations: { commonTheme: 'Size', includedSkus: ['OTHER-PRODUCT-S'] }, pricing: { basePrice: 25 } },
  builtIn: false, usageCount: 0, updatedAt, createdAt: updatedAt, lastUsedAt: null,
}
let app: FastifyInstance
beforeAll(async () => { app = Fastify(); await app.register(routes); await app.ready() })
afterAll(async () => { await app.close() })
beforeEach(() => {
  vi.resetAllMocks()
  db.wizardTemplate.findUnique.mockResolvedValue(template)
  db.wizardTemplate.updateMany.mockResolvedValue({ count: 1 })
  db.wizardTemplate.findUniqueOrThrow.mockResolvedValue(template)
  db.$transaction.mockImplementation(async callback => callback(db))
})

describe('listing preset ownership', () => {
  it('refuses explicit creation with product-owned values', async () => {
    const res = await app.inject({ method: 'POST', url: '/wizard-templates', payload: { name: 'Unsafe', channels: template.channels, defaults: { pricing: { basePrice: 25 } } } })
    expect(res.statusCode).toBe(400)
    expect(db.wizardTemplate.create).not.toHaveBeenCalled()
  })
})

describe('listing preset library', () => {
  it('filters and paginates on the server while surfacing excluded legacy defaults', async () => {
    db.wizardTemplate.count.mockResolvedValue(2500)
    db.wizardTemplate.findMany.mockResolvedValue([template])
    const res = await app.inject({ method: 'GET', url: '/wizard-templates?channel=ebay&market=it&search=jacket&limit=50&offset=100' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ total: 2500, offset: 100, limit: 50, rows: [{ excluded: expect.arrayContaining(['pricing']), defaults: { variations: { commonTheme: 'Size' } } }] })
    expect(db.wizardTemplate.findMany.mock.calls[0][0]).toMatchObject({ take: 50, skip: 100, where: { channels: { array_contains: [{ platform: 'EBAY', marketplace: 'IT' }] }, name: { contains: 'jacket', mode: 'insensitive' } } })
  })

  it('protects built-in rows and refuses stale metadata edits and deletions', async () => {
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/wizard-templates/preset-1', payload })
    expect((await patch({ name: 'Changed', expectedUpdatedAt: 'old' })).statusCode).toBe(409)
    expect((await app.inject({ method: 'DELETE', url: '/wizard-templates/preset-1?expectedUpdatedAt=old' })).statusCode).toBe(409)
    db.wizardTemplate.findUnique.mockResolvedValue({ ...template, builtIn: true })
    expect((await patch({ name: 'Changed', expectedUpdatedAt: updatedAt.toISOString() })).statusCode).toBe(409)
    expect(db.wizardTemplate.updateMany).not.toHaveBeenCalled()
    expect(db.wizardTemplate.deleteMany).not.toHaveBeenCalled()
  })
})
