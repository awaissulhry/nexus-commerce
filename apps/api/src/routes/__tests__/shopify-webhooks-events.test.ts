// P-RT.2 — verify Shopify product/* webhook handlers fan out to the
// SSE listing-events bus via productEventService so the /products
// grid + edit page refresh sub-200ms after an external Shopify
// admin edit, instead of waiting for the 30s usePolledList tick.
//
// We mock the prisma calls (findFirst + update + productEvent.create)
// so dispatchShopifyWebhook runs end-to-end without a DB. The bus
// is in-process; each test waits until it has handed an event over.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mock prisma + the read-cache queue before the SUT imports.
const productFindFirst = vi.fn()
const productUpdate = vi.fn()
const productEventCreate = vi.fn().mockResolvedValue({})
const listingFindMany = vi.fn().mockResolvedValue([])
const listingUpdateMany = vi.fn().mockResolvedValue({ count: 1 })

vi.mock('../../db.js', async () => ({
  default: {
    ...(await import('../../test-support/business.js')).openPageRows(),
    channelListing: { findMany: (...args: unknown[]) => listingFindMany(...args), updateMany: (...args: unknown[]) => listingUpdateMany(...args) },
    product: {
      findFirst: (...args: unknown[]) => productFindFirst(...args),
      update: (...args: unknown[]) => productUpdate(...args),
    },
    productEvent: {
      create: (...args: unknown[]) => productEventCreate(...args),
      createMany: vi.fn().mockResolvedValue({}),
    },
  },
}))
vi.mock('../../lib/queue.js', () => ({
  readCacheQueue: {
    add: vi.fn().mockResolvedValue({}),
  },
  // FFT.6 made product-event emit use addJobSafely; partial mock must provide it
  addJobSafely: vi.fn().mockResolvedValue({ enqueued: true }),
}))

import { dispatchShopifyWebhook as dispatchBare } from '../shopify-webhooks.js'
import { publishListingEvent, subscribeListingEvents } from '../../services/listing-events.service.js'
import { withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { eventsHandedOver, TEST_PERSON, testsInBusiness } from '../../test-support/business.js'

testsInBusiness(TEST_PERSON) // the open page
// A message of Shopify runs in the business of its shop, and nobody pressed (the receiver in shopify-webhooks.ts, inbound-retry.job.ts).
const dispatchShopifyWebhook: typeof dispatchBare = (type, payload) => withIngressWorkspace(TEST_PERSON.workspaceId, () => dispatchBare(type, payload))

describe('Shopify webhooks → SSE bus (P-RT.2)', () => {
  let received: any[]
  let unsubscribe: () => void

  beforeEach(() => {
    received = []
    unsubscribe = subscribeListingEvents((e) => { received.push(e) })
    productFindFirst.mockReset()
    productUpdate.mockReset()
    productEventCreate.mockClear()
    listingFindMany.mockReset().mockResolvedValue([])
    listingUpdateMany.mockClear()
  })
  afterEach(() => {
    unsubscribe()
  })

  it('the page of these tests does hear an event of its business (control)', async () => {
    withIngressWorkspace(TEST_PERSON.workspaceId, () => publishListingEvent({ type: 'product.updated', productId: 'p-1', ts: Date.now() }))
    await eventsHandedOver()
    expect(received).toHaveLength(1)
  })

  // 2026-10-15 — Shopify follows Nexus: a Shopify title never renames a Nexus product, so nothing changes and
  // nothing is published, even for a product carrying the legacy shopifyProductId.
  it('product/update on a product with the legacy shopifyProductId renames nothing and publishes nothing', async () => {
    productFindFirst.mockResolvedValue({ id: 'prod_xavia_42', shopifyProductId: '9876543210' })

    await dispatchShopifyWebhook('product/update', {
      id: '9876543210',
      title: 'Xavia Glove — Updated by Shopify admin',
    })

    expect(productFindFirst).not.toHaveBeenCalled()
    expect(productUpdate).not.toHaveBeenCalled()
    expect(productEventCreate).not.toHaveBeenCalled()
    await eventsHandedOver()
    expect(received).toHaveLength(0)
  })

  it('product/update for an unknown product publishes nothing', async () => {
    productFindFirst.mockResolvedValueOnce(null)

    await dispatchShopifyWebhook('product/update', {
      id: 'unmapped_999',
      title: 'Anything',
    })

    expect(productUpdate).not.toHaveBeenCalled()
    expect(productEventCreate).not.toHaveBeenCalled()
    await eventsHandedOver()
    expect(received).toHaveLength(0)
  })
  it('marks managed remote edits for review without overwriting the family master', async () => {
    listingFindMany.mockResolvedValueOnce([{ id: 'native', version: 4, platformAttributes: { _nexusContent: { version: 1 }, _nexusContentPublish: { status: 'VERIFIED', remoteUpdatedAt: '2026-09-08T10:00:00Z' } } }])
    await dispatchShopifyWebhook('product/update', { id: '9876543210', title: 'Remote edit', updated_at: '2026-09-08T11:00:00Z' })
    expect(productUpdate).not.toHaveBeenCalled()
    expect(listingUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ platformAttributes: expect.objectContaining({ _nexusContentPublish: expect.objectContaining({ status: 'REMOTE_CHANGED' }) }) }) }))
  })

  // 2026-10-15 — a product deleted in Shopify never changes a Nexus product (it also sells on Amazon and eBay).
  it('product/delete on a product with the legacy shopifyProductId changes nothing and publishes nothing', async () => {
    productFindFirst.mockResolvedValue({ id: 'prod_xavia_43', shopifyProductId: '111' })

    await dispatchShopifyWebhook('product/delete', { id: '111' })

    expect(productFindFirst).not.toHaveBeenCalled()
    expect(productUpdate).not.toHaveBeenCalled()
    expect(productEventCreate).not.toHaveBeenCalled()
    await eventsHandedOver()
    expect(received).toHaveLength(0)
  })

  it('product/delete for an unknown product publishes nothing', async () => {
    productFindFirst.mockResolvedValueOnce(null)

    await dispatchShopifyWebhook('product/delete', { id: 'missing' })

    expect(productUpdate).not.toHaveBeenCalled()
    expect(productEventCreate).not.toHaveBeenCalled()
    await eventsHandedOver()
    expect(received).toHaveLength(0)
  })

  it('unknown eventType throws and publishes nothing', async () => {
    await expect(dispatchShopifyWebhook('product/spaghetti', {})).rejects.toThrow(
      /Unknown Shopify eventType/,
    )
    await eventsHandedOver()
    expect(received).toHaveLength(0)
  })
})
