/**
 * A cancel on eBay is asked ONCE, on a REAL multi-connection PostgreSQL: six presses at the same moment, and presses while
 * the first one still waits for eBay. The wire is a slow spy.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
const wire = vi.hoisted(() => ({ posts: 0, answer: null as null | (() => unknown) }))
vi.mock('../gateway/gateway.js', async (original) => ({
  ...(await original<object>()),
  gatewayFetch: vi.fn(async (request: { method: string }) => {
    if (request.method !== 'POST') return new Response(JSON.stringify({ cancelDetail: { cancelState: 'CLOSED', cancelStatus: 'CANCEL_CLOSED_NO_REFUND' } }))
    wire.posts++
    await new Promise((done) => setTimeout(done, 80))
    return wire.answer!()
  }),
}))
vi.mock('../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'token-1' } }))
vi.mock('../ebay-orders.service.js', () => ({ fetchEbayOrderById: async () => ({ orderId: '27', cancelStatus: { cancelState: 'NONE_REQUESTED' } }) }))

import { GatewayNoAnswer } from '../gateway/gateway.js'
import { askChannel } from './cancel-ask.js'
import { __test, ebayDoor } from './ebay-cancel.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!serverUrl)(`One cancel on eBay (needs ${CONCURRENT_PG_ENV})`, () => {
  const order = async (id: string) => { await database.pool.query(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt") VALUES ($1,$2,'EBAY',$1,10,'Testa','testa@example.test','{}',now())`, [id, WS]); return id }
  const press = (orderId: string) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, () => askChannel(ebayDoor({ orderId, ebayOrderId: orderId, reason: 'BUYER_ASKED_CANCEL', connectionId: 'c' }), { orderId, reason: 'The buyer asked to cancel', actor: null }))
  const open = async (id: string) => (await database.pool.query(`SELECT (SELECT count(*)::int FROM "ChannelCancel" WHERE "orderId"=$1) AS rows, (SELECT count(*)::int FROM "ChannelCancel" WHERE "openOrderId"=$1) AS open, (SELECT "cancelOpen" FROM "Order" WHERE id=$1) AS stops`, [id])).rows[0]
  beforeAll(async () => { process.env.NEXUS_WORKSPACES_ENABLED = '1'; __test.waits = [0]; database = await concurrentDatabase({ maxConnections: 12 }) }, 180_000)
  beforeEach(() => { wire.posts = 0; wire.answer = () => new Response(JSON.stringify({ cancelId: '9' })) })
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('six presses at once: one call; nobody is told "refused", and "cancelled" only once eBay has it', async () => {
    const id = await order('race-1')
    const states = (await Promise.all(Array.from({ length: 6 }, () => press(id)))).map((answer) => answer.state)
    expect(wire.posts).toBe(1)
    // A press that comes after eBay's number is there reads the same truth; one that comes before it says "being asked".
    expect(states).toContain('CANCELLED')
    expect(states.filter((state) => state !== 'CANCELLED' && state !== 'ASKED')).toEqual([])
    expect(await open(id)).toEqual({ rows: 1, open: 1, stops: 'ASKED' }) // Nexus has not cancelled it here: that is the caller's part
  })

  it('no clear answer: ten more presses, together and later, call nothing', async () => {
    const id = await order('race-2')
    wire.answer = () => { throw new GatewayNoAnswer('EBAY', 'cancellation.create', 'timeout', 'timed out') }
    expect((await press(id)).state).toBe('NOT_SURE')
    await Promise.all(Array.from({ length: 10 }, () => press(id)))
    expect(wire.posts).toBe(1)
    expect(await open(id)).toEqual({ rows: 1, open: 1, stops: 'NOT_SURE' })
  })

  it('a clear "no" frees the order: the next press may ask again, and of three of them one does', async () => {
    const id = await order('race-3')
    wire.answer = () => new Response(JSON.stringify({ errors: [{ message: 'No.' }] }), { status: 400 })
    expect((await press(id)).state).toBe('REFUSED')
    wire.answer = () => new Response(JSON.stringify({ cancelId: '10' }))
    await Promise.all([press(id), press(id), press(id)])
    expect(wire.posts).toBe(2)
    expect(await open(id)).toEqual({ rows: 2, open: 1, stops: 'ASKED' })
  })
})
