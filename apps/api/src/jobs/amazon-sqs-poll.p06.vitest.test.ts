/**
 * P0.6 (docs/channel-connections/FINAL-PLAN.md) — Amazon notifications: every message is written to
 * the inbound ledger BEFORE it is deleted from the queue; a message no business profile owns is
 * recorded (legacy profile, `failed`, with the reason) instead of leaving only a log line; the
 * subscription job runs inside each profile that has an Amazon account; ORDER_STATUS_CHANGE (retired
 * by Amazon on 2026-07-29) is no longer subscribed.
 *
 * The real parser (`pollSqsMessages`) and the real per-message handler run. Stand-ins: the SQS client
 * (it records every delete), the ledger (it records every write with the profile it ran in), the
 * seller → profile routing index, and the order sync. One shared `timeline` puts ledger writes and
 * queue deletes in order, so "recorded before deleted" is checked, not assumed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  queue: [] as Array<{ Body: string; ReceiptHandle: string; MessageId: string }>,
  timeline: [] as Array<{ op: 'record' | 'complete' | 'delete'; key: string; workspace?: string; status?: string; ok?: boolean; error?: string; eventType?: string; payload?: string }>,
  ledgerDown: false,
  syncNewOrders: vi.fn(async () => undefined),
  /** The order as Nexus has it, and what is read once more by its number. */
  known: null as { id: string; totalPrice: number; status: string; channelConnectionId: string | null } | null,
  readOne: vi.fn(async (number: string, accountId: string | null) => ({ raw: { AmazonOrderId: number }, accountId })),
  takeOne: vi.fn(async () => undefined),
  cronRuns: [] as Array<{ name: string; workspace?: string }>,
  credentialOutcome: 'saved' as string,
  credentialBodies: [] as string[],
  stockEvents: [] as Array<{ sku?: string; channelConnectionId?: string | null; workspace?: string }>,
}))

vi.mock('@aws-sdk/client-sqs', () => {
  class ReceiveMessageCommand { constructor(readonly input: unknown) {} }
  class DeleteMessageCommand { constructor(readonly input: { ReceiptHandle: string }) {} }
  class SQSClient {
    async send(command: unknown) {
      if (command instanceof ReceiveMessageCommand) { const Messages = h.queue.splice(0); return { Messages } }
      if (command instanceof DeleteMessageCommand) { h.timeline.push({ op: 'delete', key: command.input.ReceiptHandle }); return {} }
      return {}
    }
  }
  return { SQSClient, ReceiveMessageCommand, DeleteMessageCommand }
})
vi.mock('../services/cx/ingress/ledger.js', async () => {
  const { workspaceContext } = await import('../lib/workspace-context.js')
  let n = 0
  return {
    inboundNotRecorded: (result: { conflict?: string }) => result.conflict === 'identity_mismatch' ? 'the delivery ID is already bound to another account, event type or trust verdict' : 'the inbound ledger is unavailable',
    recordInbound: vi.fn(async (rec: { externalId?: string; status?: string; eventType: string; lastError?: string; payload?: unknown }) => {
      if (h.ledgerDown) return { id: null, duplicate: false }
      const id = `wh-${++n}`
      h.timeline.push({ op: 'record', key: rec.externalId ?? '?', workspace: workspaceContext()?.workspaceId, status: rec.status, eventType: rec.eventType, error: rec.lastError, payload: JSON.stringify(rec.payload) })
      return { id, duplicate: false }
    }),
    completeInbound: vi.fn(async (id: string | null, ok: boolean, error?: string) => { h.timeline.push({ op: 'complete', key: String(id), ok, error }) }),
  }
})
vi.mock('../lib/workspace-ingress.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/workspace-ingress.js')>()
  const { WorkspaceError } = await import('../lib/workspace-context.js')
  return {
    ...actual,
    // The routing index: seller A1 belongs to profile ws-a; nobody else is connected.
    verifiedChannelWorkspace: vi.fn(async (_channel: string, seller?: string) => {
      if (seller === 'A1') return { workspaceId: 'ws-a' }
      throw new WorkspaceError('ingress_account_ambiguous', 'The verified notification does not identify one connected seller.', 503)
    }),
  }
})
vi.mock('../db.js', () => ({ default: { order: { findUnique: async () => h.known } } }))
vi.mock('../services/amazon-orders.service.js', () => ({
  amazonOrdersService: { isConfigured: async () => true, syncNewOrders: h.syncNewOrders, readOne: h.readOne, takeOne: h.takeOne, backfillZeroTotals: vi.fn(async () => ({ repaired: 0 })) },
}))
vi.mock('../services/order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
vi.mock('../lib/amazon-sp-client.js', () => ({ getAmazonSellerId: async () => 'A1', getAmazonRegion: async () => 'eu',
  // S7 — the account a seller id names (only A1 is connected, in ws-a).
  amazonAccount: async (input: { sellerId?: string } = {}) => { if (input.sellerId === 'A1') return { id: 'conn-a' }; throw new Error('no such seller') } }))
// S7 — the FBA notification's stock events, observed with the account they were recorded for.
vi.mock('../services/channel-stock-event.service.js', async () => {
  const { workspaceContext } = await import('../lib/workspace-context.js')
  return { recordChannelStockEvent: vi.fn(async (input: { sku?: string; channelConnectionId?: string | null }) => {
    h.stockEvents.push({ sku: input.sku, channelConnectionId: input.channelConnectionId, workspace: workspaceContext()?.workspaceId }); return {} }) }
})
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: () => true }, schedulePlatform: vi.fn() }))
vi.mock('../utils/cron-observability.js', async () => {
  const { workspaceContext } = await import('../lib/workspace-context.js')
  return { recordCronRun: vi.fn(async (name: string) => { h.cronRuns.push({ name, workspace: workspaceContext()?.workspaceId }); return 'recorded' }) }
})
vi.mock('../lib/workspace-sweep.js', async () => {
  const { withWorkspace } = await import('../lib/workspace-context.js')
  return {
    visitActiveWorkspaces: async (work: () => Promise<void>) => {
      for (const workspaceId of ['ws-a', 'ws-b', 'ws-c']) await withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
    },
  }
})
vi.mock('../services/connection-resolver.service.js', async () => {
  const { workspaceContext } = await import('../lib/workspace-context.js')
  return {
    // ws-a has an Amazon account; ws-b has none; ws-c's lookup fails.
    listActiveConnections: vi.fn(async () => {
      const ws = workspaceContext()?.workspaceId
      if (ws === 'ws-c') throw new Error('database blip')
      return ws === 'ws-a' ? [{ id: 'conn-a', channelType: 'AMAZON' }] : []
    }),
    isOwnConnection: () => true,
  }
})
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
// P6.1 — the rotation handler is a stand-in here; its own tests are in services/cx/amazon-secret-rotation.p61.
vi.mock('../services/cx/amazon-secret-rotation.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/cx/amazon-secret-rotation.service.js')>()),
  handleAmazonCredentialMessage: vi.fn(async (body: string) => { h.credentialBodies.push(body); return h.credentialOutcome }),
}))

import { pollSqsMessages } from '../services/amazon-sqs.service.js'
import { handleSqsMessage } from './amazon-sqs-poll.job.js'
import { NEXUS_SP_API_NOTIFICATION_TYPES, runAmazonNotificationSetup } from '../services/amazon-notifications-boot.service.js'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'

const envelope = (type: string, payload: Record<string, unknown>) => JSON.stringify({ NotificationType: type, EventTime: '2026-09-19T10:00:00Z', Payload: payload })
// P2.2 — the ORDER_CHANGE shape Amazon ACTUALLY sends: the order's own details sit
// under `Summary`. This fixture used to put them at the top level, which is where the
// parser was reading them, so the two agreed with each other and neither agreed with
// Amazon. Checked against every one of the 1,413 real ORDER_CHANGE payloads in the
// ledger: 0 carry `OrderStatus` at the top level, 1,413 carry it under `Summary`.
const orderPayload = (fulfillment: 'MFN' | 'AFN', seller = 'A1') => ({
  OrderChangeNotification: {
    SellerId: seller,
    AmazonOrderId: '402-1',
    NotificationLevel: 'OrderLevel',
    OrderChangeType: 'OrderStatusChange',
    Summary: { OrderStatus: 'Unshipped', FulfillmentType: fulfillment, OrderType: 'StandardOrder', MarketplaceId: 'A1PA6795UKMFR9' },
  },
})
function enqueue(id: string, Body: string) { h.queue.push({ Body, ReceiptHandle: `rh-${id}`, MessageId: `m-${id}` }) }
async function drain() {
  const tally = { processed: 0, skipped: 0 }
  for (const message of await pollSqsMessages(10, 1)) await handleSqsMessage(message, tally)
  return tally
}
const ops = (id: string) => h.timeline.filter((t) => t.key === `m-${id}` || t.key === `rh-${id}` || t.key.startsWith('wh-')).map((t) => t.op)
const recordOf = (id: string) => h.timeline.find((t) => t.op === 'record' && t.key === `m-${id}`)
const deleted = (id: string) => h.timeline.some((t) => t.op === 'delete' && t.key === `rh-${id}`)
const deleteIndex = (id: string) => h.timeline.findIndex((t) => t.op === 'delete' && t.key === `rh-${id}`)
const recordIndex = (id: string) => h.timeline.findIndex((t) => t.op === 'record' && t.key === `m-${id}`)

beforeEach(() => {
  vi.stubEnv('AMAZON_SQS_QUEUE_URL', 'https://sqs.eu-west-1.amazonaws.com/123/nexus-test')
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test')
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test')
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  h.queue.length = 0
  h.timeline.length = 0
  h.cronRuns.length = 0
  h.ledgerDown = false
  h.syncNewOrders.mockReset()
  h.known = null
  h.readOne.mockClear()
  h.takeOne.mockClear()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('P0.6 — every message is in the ledger before it leaves the queue', () => {
  it('positive control: an MFN order for a connected seller is recorded in its profile, synced, closed done, then deleted', async () => {
    enqueue('1', envelope('ORDER_CHANGE', orderPayload('MFN')))
    await drain()
    expect(recordOf('1')).toMatchObject({ workspace: 'ws-a', eventType: 'ORDER_CHANGE', status: 'pending' })
    expect(h.syncNewOrders).toHaveBeenCalledTimes(1)
    expect(h.timeline.map((t) => t.op)).toEqual(['record', 'complete', 'delete'])
    expect(h.timeline[1]).toMatchObject({ ok: true })
  })

  it.each([
    ['an unknown notification type', 'TEST_NOTIFICATION', { SellerId: 'A1' }, /no handler for TEST_NOTIFICATION/],
    ['an account-status notice with no readable payload', 'ACCOUNT_STATUS_CHANGED', { SellerId: 'A1' }, /no payload Nexus can read/],
    ['a feed notice with no readable payload', 'FEED_PROCESSING_FINISHED', { SellerId: 'A1' }, /no payload Nexus can read/],
    ['an FBA inventory notice with no items', 'FBA_INVENTORY_AVAILABILITY_CHANGES', { SellerId: 'A1', FBAInventoryAvailabilityChanges: { Items: [] } }, /no payload Nexus can read/],
    ['an order notice with no order payload', 'ORDER_CHANGE', { SellerId: 'A1' }, /no payload Nexus can read/],
  ])('%s: recorded in its profile, closed FAILED with the reason, and only then deleted (was: deleted with no row)', async (_label, type, payload, reason) => {
    enqueue('2', envelope(type, payload))
    await drain()
    expect(recordOf('2')).toMatchObject({ workspace: 'ws-a', eventType: type })
    expect(h.timeline.find((t) => t.op === 'complete')).toMatchObject({ ok: false, error: expect.stringMatching(reason) })
    expect(recordIndex('2')).toBeGreaterThanOrEqual(0)
    expect(deleteIndex('2')).toBeGreaterThan(recordIndex('2'))
  })

  it('an unreadable body: no seller, so it is recorded in the legacy profile as FAILED with both reasons, then deleted', async () => {
    enqueue('3', 'this is not json')
    await drain()
    expect(recordOf('3')).toMatchObject({
      workspace: LEGACY_WORKSPACE_ID, eventType: 'UNPARSEABLE', status: 'failed',
      error: expect.stringMatching(/Not routed to a business profile.*could not be read/),
    })
    expect(deleteIndex('3')).toBeGreaterThan(recordIndex('3'))
  })

  it('an order for a seller no profile owns: recorded in the legacy profile as FAILED and KEPT on the queue (a later connect can still process it)', async () => {
    enqueue('4', envelope('ORDER_CHANGE', orderPayload('MFN', 'UNKNOWN-SELLER')))
    await drain()
    expect(recordOf('4')).toMatchObject({ workspace: LEGACY_WORKSPACE_ID, status: 'failed', error: expect.stringMatching(/Not routed to a business profile/) })
    expect(deleted('4')).toBe(false)
    expect(h.syncNewOrders).not.toHaveBeenCalled()
  })

  it('when the ledger cannot be written, nothing is handled and nothing is deleted', async () => {
    h.ledgerDown = true
    enqueue('5', envelope('ORDER_CHANGE', orderPayload('MFN')))
    enqueue('6', envelope('TEST_NOTIFICATION', { SellerId: 'A1' }))
    const tally = await drain()
    expect(h.syncNewOrders).not.toHaveBeenCalled()
    expect(h.timeline.filter((t) => t.op === 'delete')).toEqual([])
    expect(tally.skipped).toBe(2)
  })

  it('a failed order sync closes the row FAILED and keeps the message for SQS to retry', async () => {
    h.syncNewOrders.mockRejectedValueOnce(new Error('SP-API 503'))
    enqueue('7', envelope('ORDER_CHANGE', orderPayload('MFN')))
    await drain()
    expect(h.timeline.find((t) => t.op === 'complete')).toMatchObject({ ok: false, error: 'SP-API 503' })
    expect(deleted('7')).toBe(false)
  })

  it('an FBA order is recorded, SYNCED like any other, closed done and deleted', async () => {
    // P2.2 — this asserted `syncNewOrders` was NOT called, for an `if (AFN) skip`
    // branch in the poller. That branch never ran in production: the parser read
    // `FulfillmentType` one level too high and answered 'MFN' for all 1,413 stored
    // ORDER_CHANGE notifications, 1,071 of which were really AFN. The test passed only
    // because its fixture was written in the same wrong shape as the parser.
    //
    // Fixing the parse would have switched the skip on for three quarters of Amazon's
    // order traffic and delayed every FBA order to the next cron tick. The Owner's
    // decision (2026-09-20) is to keep what production actually does, so the branch is
    // gone and an FBA order syncs like any other. The assertion is inverted to match
    // the decision, not relaxed: it still pins exactly one sync, the ledger-first
    // order, the ack and the outcome.
    enqueue('8', envelope('ORDER_CHANGE', orderPayload('AFN')))
    await drain()
    expect(h.syncNewOrders).toHaveBeenCalledTimes(1)
    expect(recordIndex('8')).toBe(0)
    expect(deleted('8')).toBe(true)
    expect(h.timeline.find((t) => t.op === 'complete')).toMatchObject({ ok: true })
  })

  it('🔴 a notice that comes late is about a change before the window: an order that is still here is read by its number, so a wish to cancel is not lost', async () => {
    const notice = (minutesAgo: number) => JSON.stringify({ ...JSON.parse(envelope('ORDER_CHANGE', { OrderChangeNotification: { ...orderPayload('MFN').OrderChangeNotification, OrderChangeType: 'BuyerRequestedChange' } })), EventTime: new Date(Date.now() - minutesAgo * 60_000).toISOString() })
    const after = async (status: string | null, minutesAgo: number) => {
      h.known = status ? { id: 'o1', totalPrice: 10, status, channelConnectionId: 'conn-a' } : null
      h.readOne.mockClear(); h.takeOne.mockClear()
      enqueue(`late-${status}-${minutesAgo}`, notice(minutesAgo))
      await drain()
      return [h.readOne.mock.calls, h.takeOne.mock.calls]
    }
    expect(await after('PROCESSING', 40)).toEqual([[['402-1', 'conn-a']], [[{ AmazonOrderId: '402-1' }, 'conn-a']]])
    expect(await after('PROCESSING', 1), 'the window holds it').toEqual([[], []])
    expect(await after('SHIPPED', 40), 'it has left').toEqual([[], []])
    expect(await after(null, 40), 'not known here').toEqual([[], []])
    expect(h.timeline.filter((t) => t.op === 'complete').every((t) => t.ok)).toBe(true)
  })

  it('with profiles OFF the same rule holds: an unknown type is recorded, then deleted', async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0')
    enqueue('9', envelope('TEST_NOTIFICATION', {}))
    await drain()
    expect(deleteIndex('9')).toBeGreaterThan(recordIndex('9'))
    expect(recordIndex('9')).toBe(0)
  })
})

describe('P0.6 — subscriptions', () => {
  it('ORDER_STATUS_CHANGE (retired 2026-07-29) is no longer subscribed; ORDER_CHANGE still is', () => {
    expect(NEXUS_SP_API_NOTIFICATION_TYPES).not.toContain('ORDER_STATUS_CHANGE')
    expect(NEXUS_SP_API_NOTIFICATION_TYPES).toContain('ORDER_CHANGE')
  })
  it('with profiles ON the setup runs inside each profile that has an Amazon account, and one failure does not stop the others', async () => {
    vi.stubEnv('NEXUS_ENABLE_AMAZON_SQS_POLL', '1')
    const result = await runAmazonNotificationSetup()
    expect(result).toEqual({ visited: 3, ran: 1 })
    expect(h.cronRuns).toEqual([{ name: 'amazon-notifications-setup', workspace: 'ws-a' }])
  })
  it('with profiles OFF it runs once, as before', async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0')
    expect(await runAmazonNotificationSetup()).toEqual({ visited: 1, ran: 1 })
    expect(h.cronRuns).toEqual([{ name: 'amazon-notifications-setup', workspace: undefined }])
  })
})

describe('P6.1 — an app-credential message on the notifications queue', () => {
  const SECRET = 'new-secret-DO-NOT-STORE'
  const body = JSON.stringify({ notificationType: 'APPLICATION_OAUTH_CLIENT_NEW_SECRET', payload: { applicationOAuthClientNewSecret: { clientId: 'c', newClientSecret: SECRET } } })
  beforeEach(() => { h.credentialOutcome = 'saved'; h.credentialBodies.length = 0 })
  it('is recorded REDACTED in the legacy profile, handed to the rotation handler, then deleted', async () => {
    enqueue('c1', body)
    await drain()
    expect(recordOf('c1')).toMatchObject({ workspace: LEGACY_WORKSPACE_ID, eventType: 'APPLICATION_OAUTH_CLIENT_NEW_SECRET' })
    // The ledger saw the payload (so this check can fail), and the payload has no secret in it.
    expect(recordOf('c1')?.payload).toMatch(/redacted/)
    expect(JSON.stringify(h.timeline)).not.toContain(SECRET)
    expect(h.credentialBodies).toEqual([body])
    expect(deleteIndex('c1')).toBeGreaterThan(recordIndex('c1'))
  })
  it('a new secret the handler could not verify stays on the queue', async () => {
    h.credentialOutcome = 'test_failed'
    enqueue('c2', body)
    await drain()
    expect(h.credentialBodies).toEqual([body])
    expect(deleted('c2')).toBe(false)
  })
})

describe('S7 — an FBA inventory notification names the reporting account', () => {
  it('each SKU is recorded with the account of the seller the notification names, so a listing\'s own seller SKU there can be matched', async () => {
    h.stockEvents.length = 0
    enqueue('s7', envelope('FBA_INVENTORY_AVAILABILITY_CHANGES', { SellerId: 'A1', FBAInventoryAvailabilityChanges: { Items: [
      { SellerSku: 'OWN-SKU-IT', FulfillableQuantity: 3 }, { SellerSku: 'MASTER-SKU', FulfillableQuantity: 0 },
    ] } }))
    await drain()
    expect(h.stockEvents).toEqual([
      { sku: 'OWN-SKU-IT', channelConnectionId: 'conn-a', workspace: 'ws-a' },
      { sku: 'MASTER-SKU', channelConnectionId: 'conn-a', workspace: 'ws-a' },
    ])
    expect(deleteIndex('s7')).toBeGreaterThan(recordIndex('s7'))
  })
})
