import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import Fastify from 'fastify'

const db = vi.hoisted(() => ({
  digitalAsset: { findUnique: vi.fn() },
  assetLocaleOverlay: { findMany: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('../db.js', () => ({ default: db }))
vi.mock('@nexus/database/workspace-context', () => ({ workspaceKey: (key: object) => ({ workspaceId: 'test-workspace', ...key }) }))
vi.mock('../services/cloudinary.service.js', () => ({ isCloudinaryConfigured: vi.fn(), uploadBufferToCloudinary: vi.fn() }))
vi.mock('../services/asset-quality.service.js', () => ({ checkAssetQuality: vi.fn() }))
vi.mock('../services/channel-variants.service.js', () => ({ buildAllVariants: vi.fn() }))
vi.mock('./shopify-media.routes.js', () => ({ shopifyMediaRoutes: async () => {} }))
import assetsRoutes from './assets.routes.js'

const app = Fastify()
beforeAll(async () => { await app.register(assetsRoutes); await app.ready() })
afterAll(() => app.close())
beforeEach(() => {
  vi.resetAllMocks()
  db.digitalAsset.findUnique.mockResolvedValue({ id: 'asset' })
  db.assetLocaleOverlay.findMany.mockResolvedValue([])
  db.assetLocaleOverlay.upsert.mockImplementation(async ({ where, update }) => ({ id: 'overlay', locale: where.assetId_locale.locale, ...update }))
})

it('updates the existing regional overlay key while returning the language-only locale', async () => {
  db.assetLocaleOverlay.findMany.mockResolvedValue([{ id: 'regional', locale: 'it-IT' }])
  const response = await app.inject({ method: 'PUT', url: '/assets/da_asset/locale-overlays/it', payload: { text: ' Updated ' } })
  expect(response.statusCode).toBe(200)
  expect(response.json().overlay).toMatchObject({ locale: 'it', text: 'Updated' })
  expect(db.assetLocaleOverlay.findMany).toHaveBeenCalledWith({ where: { assetId: 'asset' } })
  expect(db.assetLocaleOverlay.upsert).toHaveBeenCalledWith(expect.objectContaining({
    where: { assetId_locale: { workspaceId: 'test-workspace', assetId: 'asset', locale: 'it-IT' } },
    create: expect.objectContaining({ assetId: 'asset', locale: 'it' }),
  }))
})

it('deletes the canonical overlay when canonical and regional keys coexist', async () => {
  db.assetLocaleOverlay.findMany.mockResolvedValue([{ id: 'regional', locale: 'it-IT' }, { id: 'canonical', locale: 'it' }, { id: 'sibling', locale: 'de' }])
  const response = await app.inject({ method: 'DELETE', url: '/assets/da_asset/locale-overlays/it-CH' })
  expect(response.statusCode).toBe(200)
  expect(db.assetLocaleOverlay.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'canonical' } })
})

it('does not delete another language or guess between two regional keys', async () => {
  db.assetLocaleOverlay.findMany.mockResolvedValue([{ id: 'sibling', locale: 'de' }])
  expect((await app.inject({ method: 'DELETE', url: '/assets/asset/locale-overlays/it' })).statusCode).toBe(404)
  db.assetLocaleOverlay.findMany.mockResolvedValue([{ id: 'one', locale: 'it-IT' }, { id: 'two', locale: 'it-CH' }])
  const ambiguous = await app.inject({ method: 'DELETE', url: '/assets/asset/locale-overlays/it' })
  expect(ambiguous.statusCode).toBe(500)
  expect(ambiguous.json().message).toBe('Ambiguous content addresses for it')
  expect(db.assetLocaleOverlay.delete).not.toHaveBeenCalled()
})
