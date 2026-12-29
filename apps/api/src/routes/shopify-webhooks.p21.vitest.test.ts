/**
 * P2.1 — what the Shopify receiver records, and when.
 *
 * Measured before this package: a receiver's own ledger write left ZERO rows behind.
 * Both `WebhookProcessor` methods called `db.webhookEvent` from a route that ran with
 * no business profile, each threw `Select a business profile`, and each caught its own
 * throw — so no Shopify event was ever recorded and no delivery was ever recognised as
 * a duplicate. These tests are the first thing in the repository that would notice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import crypto from 'node:crypto'

const SECRET = 'p21-test-secret'
const recorded: any[] = []
const completed: any[] = []
const handled: any[] = []
let nextWrite: any = { id: 'row-1', duplicate: false }
let handlerThrows = false
const storedRecords = new Map<string, any>()
const activeClaims = new Set<string>()
let claimDue = true
let handlerPause: Promise<void> | undefined
let handlerEntered: (() => void) | undefined

vi.mock('../services/cx/ingress/ledger.js', () => ({
  recordInbound: vi.fn(async (rec: any) => {
    recorded.push(rec)
    if (nextWrite.id && !storedRecords.has(nextWrite.id)) storedRecords.set(nextWrite.id, rec)
    return nextWrite
  }),
  completeInbound: vi.fn(async (id: any, ok: boolean, error?: string) => { completed.push({ id, ok, error }) }),
  digestOf: (body: Buffer) => crypto.createHash('sha256').update(body).digest('hex'),
  inboundNotRecorded: (result: { conflict?: string }) => result.conflict === 'identity_mismatch' ? 'the delivery ID is already bound to another account, event type or trust verdict' : 'the inbound ledger is unavailable',
  // The receiver tells a hold (Shopify order import switched off) from a failure by this class.
  InboundDeferred: class InboundDeferred extends Error {},
}))
// Lease timing/CAS is covered by claims.vitest.test.ts. The receiver double keeps
// the original arrival and one active owner so routing and duplicate behavior stay observable.
vi.mock('../services/cx/ingress/claims.js', () => ({
  claimInbound: async (id: string) => {
    const stored = storedRecords.get(id)
    if (!stored || !claimDue || activeClaims.has(id)) return null
    activeClaims.add(id)
    return { ...stored, id, token: `claim-${id}`, attempt: 1, connectionId: stored.connectionId ?? null }
  },
  runWithInboundClaim: async (claim: any, work: any) => {
    try {
      const result = await work(claim, new AbortController().signal)
      completed.push({ id: claim.id, ok: true })
      return result
    } catch (error) {
      completed.push({ id: claim.id, ok: false, error: error instanceof Error ? error.message : String(error) })
      throw error
    } finally { activeClaims.delete(claim.id) }
  },
}))
vi.mock('../lib/workspace-ingress.js', () => ({
  legacyIngress: (work: any) => work(),
  withIngressWorkspace: (_id: string, work: any) => work(),
}))
// Which business a shop belongs to is covered on a real database with two businesses (shopify-webhooks-two-shops.vitest.test.ts).
const SHOP_NAMES = ['a-shop.myshopify.com']
let shop: 'connected' | 'unnamed' | 'refused' | 'unreadable' = 'connected'
let shopOnceOf: { workspaceId: string; connectionId: string } | null = null
vi.mock('../services/shopify/shop-of-message.js', () => ({
  shopOfMessage: vi.fn(async () => {
    if (shop === 'unreadable') throw new Error('the database is away')
    if (shop === 'refused') return { refused: 'shop_not_connected', connected: ['another-shop.myshopify.com'] }
    return { workspaceId: 'ws-1', connectionId: 'conn-1', ...(shop === 'unnamed' ? { unnamed: true } : {}) }
  }),
  businessThatHadShop: vi.fn(async () => shopOnceOf),
  shopNamesOfConnection: vi.fn(async () => (shop === 'unnamed' ? [] : SHOP_NAMES)),
}))
const states: string[] = []
vi.mock('../services/cx/token.service.js', () => ({ transition: async (row: { id: string }, next: string) => { states.push(`${row.id} ${next}`) } }))
// P2.4 — the receiver reads the connected app's client secret, which is what Shopify
// actually signs with. It used to read process.env.SHOPIFY_WEBHOOK_SECRET through
// ConfigManager, and production has no SHOPIFY_* variable at all, so every webhook was
// answered 400 before its signature was looked at.
let appSecret: string | null = SECRET
vi.mock('../services/cx/apps.service.js', () => ({
  getChannelApp: async () => (appSecret === null ? null : { clientSecret: appSecret }),
}))
vi.mock('../services/shopify/schema-sync.service.js', () => ({ registerShopifySchemaWebhook: () => {} }))
// These receiver cases exercise product/lifecycle handlers. Do not initialize the
// unrelated order-stock dependency graph and its Redis clients at import time.
vi.mock('../services/stock-level.service.js', () => ({
  reserveOpenOrder: vi.fn(() => { throw new Error('Unexpected order reservation in product/lifecycle receiver test') }),
  consumeOpenOrder: vi.fn(() => { throw new Error('Unexpected order consumption in product/lifecycle receiver test') }),
  resolveLocationByCode: vi.fn(() => { throw new Error('Unexpected stock lookup in product/lifecycle receiver test') }),
}))
vi.mock('../services/shopify-locations.service.js', () => ({
  resolveByShopifyId: vi.fn(() => { throw new Error('Unexpected inventory lookup in product/lifecycle receiver test') }),
}))
// The route calls the REAL handler, so the handler's own first call is what tells us
// it ran. `recordManagedContentChange` is the first thing handleProductUpdate does.
vi.mock('../services/shopify/content-webhook.service.js', () => ({
  recordManagedContentChange: async (id: string) => {
    handled.push(id)
    handlerEntered?.()
    await handlerPause
    if (handlerThrows) throw new Error('handler exploded')
    return false
  },
}))
// P2.4 — the connection writes must be observable: `app/uninstalled` revoking a shop
// is the one handler whose failure leaves Nexus writing to a shop that removed the app.
const dbCalls: Array<{ model: string; method: string; args: any }> = []
const revoked: Array<{ connectionId: string; source: string }> = []
vi.mock('../services/cx/account-lifecycle.service.js', () => ({
  revokeChannelConnection: async (connectionId: string, _reason: string, source: string) => {
    revoked.push({ connectionId, source })
    return { ok: Boolean(connectionId), connectionId, ...(connectionId ? {} : { skipped: 'not_found' as const }) }
  },
}))
let updateManyCount = 1
vi.mock('../db.js', () => ({
  default: new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, method: string) => async (args: any) => {
        dbCalls.push({ model, method, args })
        // deleteMany: app/uninstalled deletes the account's marketing-consent rows (2026-10-26).
        if (model === 'channelConnection' && method === 'findUnique') return { id: args.where.id, channelType: 'SHOPIFY', authStatus: 'connected', displayName: null }
        return method === 'updateMany' ? { count: updateManyCount } : method === 'deleteMany' ? { count: 0 } : null
      },
    }),
  }),
}))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn() } }))
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn() }))

const Fastify = (await import('fastify')).default
const { shopifyWebhookRoutes } = await import('./shopify-webhooks.js')

async function buildApp() {
  const app = Fastify()
  await app.register(shopifyWebhookRoutes)
  return app
}

const PATH = '/webhooks/shopify/products/update'
const BODY = JSON.stringify({ id: '555', title: 'A product', updated_at: '2026-09-20T00:00:00Z' })
const sign = (body: string) => crypto.createHmac('sha256', SECRET).update(body, 'utf8').digest('base64')

function headers(extra: Record<string, string> = {}) {
  return {
    'content-type': 'application/json',
    'x-shopify-hmac-sha256': sign(BODY),
    'x-shopify-shop-domain': 'a-shop.myshopify.com',
    'x-shopify-webhook-id': 'delivery-abc',
    ...extra,
  }
}

beforeEach(() => {
  recorded.length = 0
  completed.length = 0
  handled.length = 0
  nextWrite = { id: 'row-1', duplicate: false }
  shop = 'connected'
  shopOnceOf = null
  states.length = 0
  handlerThrows = false
  storedRecords.clear()
  activeClaims.clear()
  claimDue = true
  handlerPause = undefined
  handlerEntered = undefined
  appSecret = SECRET
  dbCalls.length = 0
  revoked.length = 0
  updateManyCount = 1
  vi.clearAllMocks()
})

describe('a verified Shopify webhook reaches the ledger', () => {
  it('records the arrival, keyed on the DELIVERY id, then closes it out', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(200)

    expect(recorded).toHaveLength(1)
    expect(recorded[0].channel).toBe('SHOPIFY')
    expect(recorded[0].eventType).toBe('product/update')
    // The delivery id, NOT `payload.id`. Keying on the resource id against a unique
    // (channel, externalId) would have handled the first change to a product and
    // dropped every later change to it, permanently.
    expect(recorded[0].externalId).toBe('delivery-abc')
    expect(recorded[0].externalId).not.toBe('555')
    expect(recorded[0].signatureOk).toBe(true)
    expect(recorded[0].verifiedBy).toBe('shopify_hmac')
    expect(recorded[0].connectionId).toBe('conn-1')

    expect(completed).toEqual([{ id: 'row-1', ok: true, error: undefined }])
    await app.close()
  })

  it('records the failure when the handler throws, and answers 500 so Shopify retries', async () => {
    handlerThrows = true
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ success: false, error: 'handler exploded' })
    expect(completed[0].ok).toBe(false)
    expect(completed[0].error).toContain('handler exploded')
    await app.close()
  })
})

describe('a REJECTED Shopify webhook is recorded too', () => {
  it('writes a failed row and answers 401', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'POST', url: PATH,
      headers: headers({ 'x-shopify-hmac-sha256': 'not-the-right-signature' }),
      payload: BODY,
    })
    expect(res.statusCode).toBe(401)
    // The old path returned 401 and wrote nothing, so a forged webhook and one that
    // never arrived were indistinguishable afterwards.
    // One line in the business of the shop it claims, so that Channels can say it there, and the one of the platform.
    expect(recorded.shift()).toMatchObject({ connectionId: 'conn-1', signatureOk: false, lastError: 'Wrong signature', payload: {}, rawBody: null })
    expect(recorded).toHaveLength(1)
    expect(recorded[0].signatureOk).toBe(false)
    expect(recorded[0].status).toBe('failed')
    // An unverified body must not be allowed to name itself: the claimed delivery id
    // would occupy the unique slot and suppress the genuine delivery as a duplicate.
    expect(recorded[0].externalId).toMatch(/^refused:[0-9a-f]{64}$/)
    expect(recorded[0].lastError).toBe('Wrong signature (claimed shop a-shop.myshopify.com)')
    // And not one word of it is kept: who sent it is not proven.
    expect([recorded[0].payload, recorded[0].rawBody]).toEqual([{}, null])
    // Nothing was handled.
    expect(handled).toHaveLength(0)
    await app.close()
  })
})

describe('duplicate deliveries', () => {
  it('short-circuits only a FINISHED event', async () => {
    nextWrite = { id: 'row-1', duplicate: true, existingStatus: 'done' }
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).message).toBe('Already processed')
    expect(handled).toHaveLength(0)
    await app.close()
  })

  it('acknowledges a failed redelivery while its durable retry is not due', async () => {
    nextWrite = { id: 'row-1', duplicate: true, existingStatus: 'failed' }
    claimDue = false
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ success: true, queued: true })
    expect(handled).toHaveLength(0)
    expect(completed).toHaveLength(0)
    await app.close()
  })

  it('processes a due duplicate using its stored payload, not the arriving replacement', async () => {
    storedRecords.set('row-1', { channel: 'SHOPIFY', eventType: 'product/update', payload: { id: 'stored-product' }, connectionId: 'stored-account' })
    nextWrite = { id: 'row-1', duplicate: true, existingStatus: 'failed' }
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(200)
    expect(recorded[0].payload.id).toBe('555')
    expect(handled).toEqual(['stored-product'])
    expect(completed).toEqual([{ id: 'row-1', ok: true }])
    await app.close()
  })

  it('acknowledges an overlapping delivery without starting a second handler', async () => {
    const entered = new Promise<void>(resolve => { handlerEntered = resolve })
    let resume!: () => void
    handlerPause = new Promise<void>(resolve => { resume = resolve })
    const app = await buildApp()
    const first = app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    const running = first.then(response => response)
    await entered
    nextWrite = { id: 'row-1', duplicate: true, existingStatus: 'pending' }
    const replacement = JSON.stringify({ id: 'replacement-product' })
    const second = await app.inject({ method: 'POST', url: PATH, headers: headers({ 'x-shopify-hmac-sha256': sign(replacement) }), payload: replacement })
    expect(second.statusCode).toBe(200)
    expect(second.json()).toMatchObject({ queued: true })
    expect(handled).toEqual(['555'])
    resume()
    expect((await running).statusCode).toBe(200)
    expect(completed).toEqual([{ id: 'row-1', ok: true }])
    await app.close()
  })
})

describe('when the ledger or the routing is unavailable', () => {
  it('does NOT ack a webhook it could not record', async () => {
    nextWrite = { id: null, duplicate: false }
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    // 200 would tell Shopify an unrecorded, unhandled event was dealt with.
    expect(res.statusCode).toBe(503)
    expect(res.json().error).toMatch(/inbound ledger is unavailable/)
    expect(handled).toHaveLength(0)
    await app.close()
  })

  it('names an identity refusal as such, not as a ledger outage', async () => {
    nextWrite = { id: null, duplicate: true, conflict: 'identity_mismatch' } as any
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(503)
    expect(res.json().error).toMatch(/already bound to another account/)
    expect(res.json().error).not.toMatch(/unavailable/)
    expect(handled).toHaveLength(0)
    await app.close()
  })

  it('takes the messages of the only connected shop when its name was never kept', async () => {
    shop = 'unnamed'
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(200)
    expect(handled).toEqual(['555'])
    await app.close()
  })

  it('a shop that is not connected: nothing is written, and Shopify is asked to send it again', async () => {
    shop = 'refused'
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    // Verified, so it is genuinely Shopify's. It may be a connected shop with a new name, which the next check of the
    // sign-in learns: a 200 would lose the message for good.
    expect(res.statusCode).toBe(503)
    expect([recorded, handled]).toEqual([[], []])
    await app.close()
  })

  it('does NOT ack a webhook whose shop could not be looked up', async () => {
    shop = 'unreadable'
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    expect(res.statusCode).toBe(503)
    expect([recorded, handled]).toEqual([[], []])
    await app.close()
  })
})

describe('the signing secret', () => {
  it('refuses to ack when no app credential is available, rather than trusting the body', async () => {
    appSecret = null
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: PATH, headers: headers(), payload: BODY })
    // 400 "not configured" was the old answer and it was wrong twice over: it fired in
    // production for every webhook, and it told Shopify the request was bad rather than
    // that we could not check it. 503 keeps it on Shopify's retry schedule.
    expect(res.statusCode).toBe(503)
    expect(handled).toHaveLength(0)
    await app.close()
  })
})

describe('P2.4 — the app lifecycle and privacy topics', () => {
  const lifecycle = (path: string, body: string) => async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'POST', url: path,
      headers: { ...headers(), 'x-shopify-hmac-sha256': sign(body) },
      payload: body,
    })
    await app.close()
    return res
  }

  it('answers a privacy topic 200 and notes it in the business that had the shop, also after it was switched off', async () => {
    // `shop/redact` arrives about 48 hours AFTER the uninstall, by which time the
    // connection is inactive and the database trigger has deleted its routing row. So
    // "no shop matches" is the NORMAL case for it, not an error — and refusing a
    // mandatory privacy notice makes Shopify retry until it flags the app.
    shop = 'refused'
    shopOnceOf = { workspaceId: 'ws-2', connectionId: 'conn-off' }
    const body = JSON.stringify({ shop_id: 1, shop_domain: 'a-shop.myshopify.com' })
    const res = await lifecycle('/webhooks/shopify/shop/redact', body)()
    expect(res.statusCode).toBe(200)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ eventType: 'shop/redact', connectionId: 'conn-off' })
  })

  it('a lifecycle topic of a shop nobody ever had is answered 200, and nothing is written', async () => {
    shop = 'refused'
    const res = await lifecycle('/webhooks/shopify/shop/redact', JSON.stringify({ shop_id: 1, shop_domain: 'a-shop.myshopify.com' }))()
    expect(res.statusCode).toBe(200)
    expect(recorded).toHaveLength(0)
  })

  it('app/uninstalled revokes the connection the receiver ROUTED to', async () => {
    // P2.6 changed the mechanism, and for the better. P2.4 narrowed an `updateMany`
    // by shop domain — correct, but still a lookup, and a lookup is how the wrong shop
    // is cut off the day a second one is connected. The revoke is now handed the
    // connection id the receiver already resolved from `inboundAliases`, so there is
    // no lookup left to get wrong, and it goes through the state machine that raises
    // the CONNECTION_HEALTH alert instead of writing the column by hand.
    const body = JSON.stringify({ id: 1, myshopify_domain: 'a-shop.myshopify.com' })
    const res = await lifecycle('/webhooks/shopify/app/uninstalled', body)()
    expect(res.statusCode).toBe(200)
    expect(revoked).toEqual([{ connectionId: 'conn-1', source: 'shopify_app_uninstalled' }])
    // The same account's marketing-consent rows go, and only that account's (the Owner's word, 2026-10-26).
    expect(dbCalls.filter((c) => c.model === 'shopifyMarketingConsent')).toEqual([{ model: 'shopifyMarketingConsent', method: 'deleteMany', args: { where: { connectionId: 'conn-1' } } }])
  })

  it('uses the persisted account when a due lifecycle delivery is repeated', async () => {
    storedRecords.set('row-1', { channel: 'SHOPIFY', eventType: 'app/uninstalled', payload: { id: 1, myshopify_domain: 'a-shop.myshopify.com' }, connectionId: 'stored-account' })
    nextWrite = { id: 'row-1', duplicate: true, existingStatus: 'failed' }
    const res = await lifecycle('/webhooks/shopify/app/uninstalled', JSON.stringify({ id: 2 }))()
    expect(res.statusCode).toBe(200)
    expect(recorded[0].connectionId).toBe('conn-1')
    expect(revoked).toEqual([{ connectionId: 'stored-account', source: 'shopify_app_uninstalled' }])
    expect(dbCalls.filter((c) => c.model === 'shopifyMarketingConsent')).toEqual([{ model: 'shopifyMarketingConsent', method: 'deleteMany', args: { where: { connectionId: 'stored-account' } } }])
  })

  it('refuses a lifecycle notice of a switched-off shop when the ledger cannot persist it', async () => {
    shop = 'refused'
    shopOnceOf = { workspaceId: 'ws-2', connectionId: 'conn-off' }
    nextWrite = { id: null, duplicate: false }
    const res = await lifecycle('/webhooks/shopify/app/uninstalled', JSON.stringify({ id: 1 }))()
    expect(res.statusCode).toBe(503)
    expect(recorded).toHaveLength(1)
    expect(revoked).toHaveLength(0)
    expect(completed).toHaveLength(0)
  })

  it('revokes nobody when no connection is that shop, whether refused, unnamed or named another way', async () => {
    const of = (myshopify_domain: string) => lifecycle('/webhooks/shopify/app/uninstalled', JSON.stringify({ id: 1, myshopify_domain }))()
    shop = 'refused'
    expect((await of('a-shop.myshopify.com')).statusCode).toBe(200)
    shop = 'connected'
    // The header brought it here, the signed body names another shop: the body is right.
    expect((await of('another-shop.myshopify.com')).statusCode).toBe(200)
    storedRecords.clear()
    shop = 'unnamed'
    expect((await of('a-shop.myshopify.com')).statusCode).toBe(200)
    expect(revoked).toEqual([])
    expect(dbCalls.filter((c) => c.model === 'shopifyMarketingConsent')).toEqual([])
    // Only the unnamed one gets a word for a person: it may be the shop.
    const asked = dbCalls.filter((c) => c.model === 'channelConnection' && c.method === 'updateMany')
    expect(asked).toHaveLength(1)
    expect(asked[0].args.data.lastError).toMatch(/Check the sign-in/)
    expect(states).toEqual(['conn-1 degraded'])
  })
})
