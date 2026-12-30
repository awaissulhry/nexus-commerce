/**
 * Round 37 — two at the same moment, on a REAL multi-connection PostgreSQL (one connection cannot show a race): another address for an order
 * (`set-order-address`) beside a person in the window and beside a label that is being bought, and a public reply to a review of the shop,
 * which its review app would take twice.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented people and places only; the review app is made up.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 90_000 })
let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
}))

import { __test as cryptoTest } from '../../../lib/crypto.js'
import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { claimLabelAttempt } from '../../fulfillment/label-attempt.js'
import { setShipToOverride } from '../../orders/ship-to-edit.service.js'
import { connectReviewApp } from '../../reviews/review-app-connection.service.js'
import { sendReviewReply } from '../../reviews/review-reply-send.service.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const workspace = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(workspace, work)
const claude: UserPrincipal = { kind: 'user', userId: 'test-user', label: 'Test', permissions: { isOwner: false, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) }, workspace, via: 'claude' }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Out = any
const db = () => database.client as Out

describe.skipIf(!serverUrl)(`one address, one reply (needs ${CONCURRENT_PG_ENV})`, () => {
  const order = () => inside(async () => {
    const id = randomUUID()
    await db().order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: `T-${id.slice(0, 8)}`, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Tina Altmann', customerEmail: 'none', shippingAddress: { name: 'Tina Altmann', address1: 'Altgasse 77', city: 'Oldstadt', zip: '10115', country_code: 'DE' }, fulfillmentMethod: 'OWN' } })
    return id
  })
  const street = async (id: string) => (await inside(() => db().order.findUniqueOrThrow({ where: { id }, select: { shippingAddressOverride: true } })) as Out).shippingAddressOverride?.addressLine1 ?? null
  const asked = async (tool: string, args: Record<string, unknown>): Promise<Out> => { const { raw } = await callTool(claude, tool, args); expect(raw.error).toBeUndefined(); return raw.preview }
  const run = (tool: string, args: Record<string, unknown>, approvedPreview: unknown): Promise<Out> => executeTool(claude, tool, args, { approvedPreview, approvalId: randomUUID(), via: 'claude', approvedByPerson: true, decidedVia: 'nexus' }).then(({ raw }) => raw)

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', randomBytes(32).toString('base64')); vi.stubEnv('NEXUS_KMS_KEY_ID', ''); cryptoTest.resetKeyCache()
    database = await concurrentDatabase({ maxConnections: 16 })
  }, 180_000)
  afterAll(async () => {
    vi.unstubAllEnvs(); vi.unstubAllGlobals()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 two requests and a person in the window, twenty times: one address stands, whole, and everybody else is told that nothing changed', async () => {
    for (let round = 0; round < 20; round++) {
      const id = await order()
      const [one, two] = [{ orderId: id, address: { street: 'Neuweg 1' } }, { orderId: id, address: { street: 'Neuweg 2' } }]
      const [first, second] = [await asked('set-order-address', one), await asked('set-order-address', two)]
      const window = { name: 'Tina Altmann', addressLine1: 'Neuweg 3', city: 'Oldstadt', postalCode: '10115', countryCode: 'DE' }
      const [a, b, c] = await Promise.all([run('set-order-address', one, first), run('set-order-address', two, second), inside(() => setShipToOverride(id, { ...window, seen: { ...window, addressLine1: 'Altgasse 77' } }, 'person'))])
      const won = [a.ok && 'Neuweg 1', b.ok && 'Neuweg 2', c.status === 200 && 'Neuweg 3'].filter(Boolean)
      expect(won, `round ${round}`).toHaveLength(1)
      expect(await street(id)).toBe(won[0])
      for (const lost of [a, b].filter((end) => !end.ok)) expect(lost.error).toMatch(/omebody changed (?:the|this) address.*Nothing was (?:changed|saved)/)
    }
  })

  it('🔴 a label is bought at the same moment, thirty times: never a label for the old address under a new one', async () => {
    const seen = { label: 0, address: 0 }
    for (let round = 0; round < 30; round++) {
      const id = await order()
      const parcel = await inside(() => db().shipment.create({ data: { orderId: id, carrierCode: 'SENDCLOUD', status: 'READY_TO_PICK' } })) as Out
      const args = { orderId: id, address: { street: 'Neuweg 1' } }
      const preview = await asked('set-order-address', args)
      const claim = () => inside(() => claimLabelAttempt(parcel.id, 'SENDCLOUD', undefined, parcel.version))
      const both = round % 2 ? { l: claim(), a: run('set-order-address', args, preview) } : { a: run('set-order-address', args, preview), l: claim() }
      const [label, address] = await Promise.all([both.l, both.a])
      expect(label.ok, `round ${round}`).toBe(!address.ok)
      if (!address.ok) expect(address.error).toMatch(/Void the label first/)
      expect(await street(id)).toBe(address.ok ? 'Neuweg 1' : null)
      seen[label.ok ? 'label' : 'address']++
    }
    expect(seen.label + seen.address).toBe(30)
  })

  it('🔴 one review of the shop, two requests and two presses on the page, ten times: the app gets one reply', async () => {
    const got: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { got.push(init.body); await new Promise((done) => setTimeout(done, 60)); return new Response('{}', { status: 200 }) }))
    await inside(async () => { expect((await connectReviewApp('JUDGEME', { shopDomain: 'test-store.myshopify.com', apiToken: 'test-token-0123456789' }, 'test')).ok).toBe(true) })
    for (let round = 0; round < 10; round++) {
      got.length = 0
      const { id } = await inside(() => db().review.create({ data: { channel: 'SHOPIFY', externalReviewId: `99${round}00`, ingestSource: 'JUDGEME_API', rating: 2, body: 'Arrived late', authorName: 'Test', postedAt: new Date() } })) as Out
      const args = { reviewId: id, body: 'Thank you' }
      const preview = await asked('reply-to-review', args)
      const ends = await Promise.all([run('reply-to-review', args, preview), run('reply-to-review', args, preview), inside(() => sendReviewReply(id, { body: 'From the page' })), inside(() => sendReviewReply(id, { body: 'From the page' }))])
      expect(got, `round ${round}`).toHaveLength(1)
      expect(ends.filter((end) => end.ok), `round ${round}`).toHaveLength(1)
      expect((await inside(() => db().reviewResponse.findMany({ where: { reviewId: id } })) as Out[]).map((row) => row.status)).toEqual(['SENT'])
    }
  })
})
