/**
 * Outbound T13 — Shopify orders get a ship-by (decision D5): purchase + 1 business day, Europe/Rome, end of that day,
 * tagged BUSINESS_DAY_RULE. On create (the order/create upsert) AND on every update (kept fresh from the stored
 * purchase date); an update never replaces a CHANNEL date with the rule. Database mocked; fake ids only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  calls: [] as Array<{ model: string; method: string; args: any }>,
  existing: null as null | Record<string, unknown>,
  told: vi.fn(),
}))

vi.mock('../services/shopify/marketing-consent.service.js', () => ({
  handleEmailConsentWebhook: vi.fn(), redactShopifyMarketingConsent: vi.fn(), captureBuyerConsentQuietly: vi.fn(async () => undefined),
}))
vi.mock('../lib/workspace-ingress.js', () => ({
  legacyIngress: (work: any) => work(),
  withIngressWorkspace: (_id: string, work: any) => work(),
  verifiedChannelWorkspace: vi.fn(async () => ({ workspaceId: 'ws-1', connectionId: 'conn-1' })),
}))
vi.mock('../services/shopify/schema-sync.service.js', () => ({ registerShopifySchemaWebhook: () => {} }))
vi.mock('../services/stock-level.service.js', () => ({
  reserveOpenOrder: vi.fn(async () => undefined), consumeOpenOrder: vi.fn(async () => 0),
  resolveLocationByCode: vi.fn(async () => null), unitsPerProduct: vi.fn(() => []),
}))
vi.mock('../services/stock-movement.service.js', () => ({ recascadeProduct: vi.fn(async () => ({ ok: true })) }))
vi.mock('../services/order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
vi.mock('../services/customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../services/shopify-locations.service.js', () => ({ resolveByShopifyId: vi.fn() }))
vi.mock('../services/shopify/content-webhook.service.js', () => ({ recordManagedContentChange: vi.fn(async () => false) }))
vi.mock('../services/listings/channel-sku-inbound.js', () => ({
  matchInboundSku: vi.fn(async () => ({ productId: null, problem: null })),
  shopifyVariantListingStore: vi.fn(() => async () => null),
}))
vi.mock('../db.js', () => ({
  default: new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, method: string) => async (args: any) => {
        m.calls.push({ model, method, args })
        if (model === 'order' && method === 'upsert') return { id: 'order-1', status: 'PROCESSING' }
        if (model === 'order' && method === 'findUnique') return m.existing
        return method === 'findMany' ? [] : null
      },
    }),
  }),
}))
vi.mock('../services/channel-word.js', () => ({ tellUnknownWord: m.told }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn() } }))
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn() }))

const webhooks = await import('./shopify-webhooks.js')
// Fri 11 Dec 2026, 23:30 UTC = Sat 00:30 in Rome → Monday 14 Dec, end of day Rome (22:59:59.999 UTC).
const order = { id: 830001, created_at: '2026-12-11T23:30:00Z', updated_at: '2026-12-11T23:30:00Z', financial_status: 'paid', fulfillment_status: null,
  total_price: '20', currency: 'EUR', email: 'buyer@example.test', customer: { id: 1 }, line_items: [] }
const MONDAY_END = new Date('2026-12-14T22:59:59.999Z')
const call = (model: string, method: string) => m.calls.find((c) => c.model === model && c.method === method)

beforeEach(() => { m.calls.length = 0; m.existing = null; m.told.mockClear() })

describe('Shopify ship-by = purchase + 1 business day (Rome)', () => {
  it('order/create writes the rule date on the new order', async () => {
    await webhooks.handleOrderCreate(order as any, { connectionId: 'conn-1' })
    const upsert = call('order', 'upsert')!
    expect(upsert.args.create).toMatchObject({ shipByDate: MONDAY_END, shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it('order/update refreshes the rule date from the stored purchase date (an untagged legacy row too)', async () => {
    m.existing = { id: 'order-1', status: 'PROCESSING', shopifyMetadata: {}, purchaseDate: new Date('2026-12-11T23:30:00Z'), shipByDate: null, shipBySource: null }
    await webhooks.handleOrderUpdate(order as any, { connectionId: 'conn-1' })
    expect(call('order', 'update')!.args.data).toMatchObject({ shipByDate: MONDAY_END, shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it('the holidays of Italy: a new order of 31 Dec leaves on Mon 4 Jan, and a stored 1 Jan moves there with the next message', async () => {
    const newYear = { ...order, created_at: '2026-12-31T10:00:00Z', updated_at: '2026-12-31T10:00:00Z' }
    const shipByDate = new Date('2027-01-04T22:59:59.999Z')
    await webhooks.handleOrderCreate(newYear as any, { connectionId: 'conn-1' })
    expect(call('order', 'upsert')!.args.create).toMatchObject({ shipByDate, shipBySource: 'BUSINESS_DAY_RULE' })
    m.existing = { id: 'order-1', status: 'PROCESSING', shopifyMetadata: {}, purchaseDate: new Date('2026-12-31T10:00:00Z'), shipByDate: new Date('2027-01-01T22:59:59.999Z'), shipBySource: 'BUSINESS_DAY_RULE' }
    await webhooks.handleOrderUpdate(newYear as any, { connectionId: 'conn-1' })
    expect(call('order', 'update')!.args.data).toMatchObject({ shipByDate, shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it('order/update never replaces a CHANNEL date with the rule', async () => {
    const channelDate = new Date('2026-12-12T12:00:00Z')
    m.existing = { id: 'order-1', status: 'PROCESSING', shopifyMetadata: {}, purchaseDate: new Date('2026-12-11T23:30:00Z'), shipByDate: channelDate, shipBySource: 'CHANNEL' }
    await webhooks.handleOrderUpdate(order as any, { connectionId: 'conn-1' })
    expect(call('order', 'update')!.args.data).toMatchObject({ shipByDate: channelDate, shipBySource: 'CHANNEL' })
  })
})

describe('the state of an order', () => {
  const update = async (status: string, words: object) => {
    m.existing = { id: 'order-1', status, shopifyMetadata: {}, purchaseDate: new Date('2026-12-11T23:30:00Z'), shipByDate: null, shipBySource: null }
    await webhooks.handleOrderUpdate({ ...order, name: '#1001', ...words } as any, { connectionId: 'conn-1' })
    return call('order', 'update')!.args.data.status
  }

  it('🔴 a part of the money given back: the order is still paid and still has to go', async () => {
    expect(await update('PROCESSING', { financial_status: 'partially_refunded' })).toBe('PROCESSING')
    expect(m.told).not.toHaveBeenCalled()
  })
  it.each([['SHIPPED', { financial_status: 'frozen' }, 'frozen'], ['SHIPPED', { fulfillment_status: 'thawed' }, 'paid / thawed'], ['PROCESSING', { financial_status: 'frozen' }, 'frozen']])('🔴 %s and a word nobody knows: the state stays, and the word is told', async (status, words, word) => {
    expect(await update(status, words)).toBe(status)
    expect(m.told).toHaveBeenCalledWith({ channel: 'Shopify', about: 'the state of an order', word, example: '#1001' })
  })
  it('order/create again with such a word leaves the state of the stored order alone; a new one waits', async () => {
    await webhooks.handleOrderCreate({ ...order, financial_status: 'frozen' } as any, { connectionId: 'conn-1' })
    const upsert = call('order', 'upsert')!
    expect('status' in upsert.args.update).toBe(false)
    expect(upsert.args.create.status).toBe('PENDING')
  })
})
