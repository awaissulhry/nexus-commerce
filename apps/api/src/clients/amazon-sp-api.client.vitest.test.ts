/**
 * A1.1 — the SP-API client gates EVERY write method through getAmazonPublishMode(),
 * so no caller (incl. the offer patch repricing once reached ungated) can
 * write to Amazon when publishing is disabled. When gated/dry-run the method
 * short-circuits with dryRun:true and makes NO HTTP call (so no creds/network).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// The account comes first (profiles ON): a business with one connected Amazon seller, and no SKU of another account.
const seller = vi.hoisted(() => ({ id: 'account-of-S', externalAccountId: 'S', region: 'eu', managedBy: 'oauth', connectionMetadata: null }))
vi.mock('../lib/amazon-sp-client.js', async (original) => ({ ...await original<object>(), amazonAccount: async () => seller, getAmazonRegion: async () => 'eu' }))
vi.mock('../db.js', () => ({ default: { channelListing: { findMany: async () => [] }, channelConnection: { findMany: async () => [seller] } } }))
import { amazonSpApiClient } from './amazon-sp-api.client.js'
import { testsInBusiness } from '../test-support/business.js'

testsInBusiness()

describe('A1.1 — SP-API write methods gate when publishing is disabled', () => {
  const prevFlag = process.env.NEXUS_ENABLE_AMAZON_PUBLISH
  const http = vi.fn(async () => { throw new Error('No request may leave') })
  beforeEach(() => {
    http.mockClear(); vi.stubGlobal('fetch', http)
    delete process.env.NEXUS_ENABLE_AMAZON_PUBLISH // → getAmazonPublishMode() === 'gated'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    expect(http).not.toHaveBeenCalled()
    if (prevFlag === undefined) delete process.env.NEXUS_ENABLE_AMAZON_PUBLISH
    else process.env.NEXUS_ENABLE_AMAZON_PUBLISH = prevFlag
  })

  it('submitListingPayload short-circuits (dryRun, no HTTP)', async () => {
    const r = await amazonSpApiClient.submitListingPayload({ sellerId: 'S', sku: 'X', payload: {} as any })
    expect(r.dryRun).toBe(true)
    expect(r.success).toBe(true)
  })

  it('patchPurchasableOffer short-circuits (the offer patch a price push sends)', async () => {
    const r = await amazonSpApiClient.patchPurchasableOffer({
      sellerId: 'S', sku: 'X', marketplaceId: 'APJ6JRA9NG5V4', productType: 'OUTERWEAR', op: 'merge',
      value: [{ marketplace_id: 'APJ6JRA9NG5V4', currency: 'EUR', audience: 'ALL', our_price: [{ schedule: [{ value_with_tax: 99.99 }] }] }],
    })
    expect(r.dryRun).toBe(true)
    expect(r.success).toBe(true)
  })

  it('putListingsItem short-circuits', async () => {
    const r = await amazonSpApiClient.putListingsItem({
      sellerId: 'S', sku: 'X', marketplaceId: 'APJ6JRA9NG5V4',
      productType: 'OUTERWEAR', attributes: {},
    })
    expect(r.dryRun).toBe(true)
    expect(r.success).toBe(true)
  })

  it('with the master flag OFF, even AMAZON_PUBLISH_MODE=live stays gated', async () => {
    process.env.AMAZON_PUBLISH_MODE = 'live'
    const r = await amazonSpApiClient.patchPurchasableOffer({
      sellerId: 'S', sku: 'X', marketplaceId: 'APJ6JRA9NG5V4', productType: 'OUTERWEAR', op: 'merge',
      value: [{ marketplace_id: 'APJ6JRA9NG5V4', currency: 'EUR', audience: 'ALL', our_price: [{ schedule: [{ value_with_tax: 50 }] }] }],
    })
    expect(r.dryRun).toBe(true) // flag gate takes precedence over mode
    delete process.env.AMAZON_PUBLISH_MODE
  })
})
