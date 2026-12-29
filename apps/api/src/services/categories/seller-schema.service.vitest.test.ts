import { afterEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ seller: vi.fn(), client: vi.fn(), download: vi.fn(), api: vi.fn() }))
// The market's language, for the locale Amazon is asked in: each business has its own market rows.
vi.mock('../../db.js', () => ({ default: { marketplace: { findFirst: async () => ({ languages: ['it'], language: 'it' }) } } }))
vi.mock('../../lib/amazon-sp-client.js', () => ({ getAmazonSellerId: state.seller, getAmazonSpClient: state.client }))
vi.mock('./schema-document.js', () => ({ downloadAmazonSchema: state.download, schemaFingerprint: () => 'checked-schema' }))
import { amazonSellerOfferAudience, amazonSellerSpec, offerAudienceLabels } from './seller-schema.service.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { TEST_BUSINESS, testsInBusiness } from '../../test-support/business.js'

testsInBusiness()
afterEach(() => vi.useRealTimers())
it('isolates seller and workspace requirements, refreshes stale schemas, and evicts failed requests', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-11'))
  state.seller.mockImplementation(async account => `seller-${account}`)
  state.client.mockResolvedValue({ callAPI: state.api })
  state.api.mockResolvedValue({ schema: { link: { resource: 'https://schema.example/document' } }, requirementsEnforced: 'ENFORCED' })
  state.download.mockResolvedValue({ type: 'object', properties: { item_name: { type: 'array', items: { type: 'object', properties: { value: { type: 'string' } } } } } })
  const first = await amazonSellerSpec('a', 'IT', 'JACKET')
  expect(await amazonSellerSpec('a', 'IT', 'JACKET')).toBe(first)
  await amazonSellerSpec('b', 'IT', 'JACKET')
  await withWorkspace({ ...TEST_BUSINESS, workspaceId: 'second-business' }, () => amazonSellerSpec('a', 'IT', 'JACKET'))
  expect(state.api).toHaveBeenCalledTimes(3)
  expect(state.api).toHaveBeenNthCalledWith(2, expect.objectContaining({ query: expect.objectContaining({ sellerId: 'seller-b', requirementsEnforced: 'ENFORCED', marketplaceIds: ['APJ6JRA9NG5V4'] }) }))
  expect(state.api.mock.calls[0][0].query.parentage).toBeUndefined()
  await withWorkspace({ ...TEST_BUSINESS, workspaceId: 'second-business' }, () => amazonSellerSpec('a', 'IT', 'JACKET', true))
  vi.advanceTimersByTime(16 * 60_000); await amazonSellerSpec('a', 'IT', 'JACKET')
  expect(state.api).toHaveBeenCalledTimes(5)
  state.api.mockRejectedValueOnce(new Error('Unavailable'))
  await expect(amazonSellerSpec('a', 'DE', 'JACKET')).rejects.toThrow('Unavailable')
  await expect(amazonSellerSpec('a', 'DE', 'JACKET')).resolves.toMatchObject({ schemaVersion: 'checked-schema' })
})

it('reads the offer audiences of a seller-scoped definition: asks WITH sellerId, keeps Amazon\'s names, never caches', async () => {
  state.seller.mockImplementation(async account => `seller-${account}`)
  state.client.mockResolvedValue({ callAPI: state.api })
  state.api.mockReset().mockResolvedValue({ schema: { link: { resource: 'https://schema.example/document' } }, requirementsEnforced: 'ENFORCED' })
  state.download.mockReset().mockResolvedValue({ properties: { purchasable_offer: { items: { properties: { audience: { enum: ['B2B', 'ALL'], enumNames: ['Amazon Business (B2B)', 'Vendita su Amazon'] } } } } } })
  expect(await amazonSellerOfferAudience('a', 'IT', 'COAT')).toEqual({ B2B: 'Amazon Business (B2B)', ALL: 'Vendita su Amazon' })
  await amazonSellerOfferAudience('a', 'IT', 'COAT')
  expect(state.api).toHaveBeenCalledTimes(2)
  expect(state.api.mock.calls[0][0].query).toMatchObject({ sellerId: 'seller-a', marketplaceIds: ['APJ6JRA9NG5V4'], requirements: 'LISTING' })
  state.seller.mockResolvedValueOnce(null)
  await expect(amazonSellerOfferAudience('b', 'IT', 'COAT')).rejects.toThrow('no verified seller identity')
})

it('offerAudienceLabels: codes with Amazon\'s names, the code itself when a name is missing, {} without the node', () => {
  expect(offerAudienceLabels({ properties: { purchasable_offer: { items: { properties: { audience: { enum: ['ALL'] } } } } } })).toEqual({ ALL: 'ALL' })
  expect(offerAudienceLabels({ properties: { purchasable_offer: { items: { properties: { audience: { enum: ['B2B', 'ALL'], enumNames: ['Business'] } } } } } })).toEqual({ B2B: 'Business', ALL: 'ALL' })
  expect(offerAudienceLabels({ properties: {} })).toEqual({})
  expect(offerAudienceLabels(null)).toEqual({})
})
