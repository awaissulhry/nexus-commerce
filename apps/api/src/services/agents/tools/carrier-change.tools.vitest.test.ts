/**
 * Claude tools for fulfilment, PR 10 — `resend-tracking` and `update-mcf-shipment` through the one door (call-tool.ts), on
 * a real PostgreSQL with the production schema and policies (PGlite). Amazon is FAKE (its client answers from here) and no
 * shop is asked: the tracking queue is only written.
 *
 *   - a tracking number goes out again only when the shop has not got it, and cannot have it already
 *   - a run sends what was approved and nothing else; another business's rows are "not found"
 *   - an order at Amazon is read or cancelled; a refusal, no answer and a failed hand-back are each said as they are
 *   - a person always approves both, also when Claude's changes need no approval
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null,
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const amazon = vi.hoisted(() => ({ calls: [] as string[], state: 'PROCESSING', fail: null as string | null }))
vi.mock('../../../clients/amazon-sp-api.client.js', () => ({
  amazonSpApiClient: {
    request: vi.fn(async (method: string, path: string) => {
      amazon.calls.push(`${method} ${path.split('/').slice(4).join('/')}`)
      if (amazon.fail) throw new Error(amazon.fail)
      return { payload: { fulfillmentOrder: { fulfillmentOrderStatus: amazon.state }, fulfillmentShipments: [] } }
    }),
  },
}))

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import { shopMayHaveIt } from './carrier-change.tools.js'

const SECOND = 'test_pr10_second_business'
const everyPermission = [...Object.values(FEATURES), ...Object.values(FIELDS)]
const principal = (workspaceId = LEGACY_WORKSPACE_ID, permissions: string[] = everyPermission): UserPrincipal => ({
  kind: 'user', userId: 'u-pr10', label: 'PR 10 test', permissions: { isOwner: false, permissions: new Set(permissions) },
  workspace: { workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, via: 'claude',
})
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
type Out = { ok: boolean; error?: string; preview?: any; data?: any }
const dryRun = async (tool: string, args: Record<string, unknown>, who = principal()) => (await callTool(who, tool, args)).raw as Out
const run = async (tool: string, args: Record<string, unknown>, approvedPreview: unknown) => (await executeTool(principal(), tool, args, { approvedPreview })).raw as Out
const asked = async (tool: string, args: Record<string, unknown>) => {
  const out = await dryRun(tool, args)
  expect(out.ok, out.error).toBe(true)
  return out
}

let n = 0
/** A parcel that left, with the uploads given. */
const parcel = (uploads: Array<Record<string, unknown>> = [], shipment: Record<string, unknown> = {}, order: Record<string, unknown> = {}, workspaceId = LEGACY_WORKSPACE_ID) => inside(async () => {
  const key = `TEST-PR10-${++n}`
  const channel = (order.channel as string | undefined) ?? 'EBAY'
  const { id: orderId } = await database.client.order.create({
    data: { channel, channelOrderId: key, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '9.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, fulfillmentMethod: 'MFN', ...order } as never,
  })
  const { id } = await database.client.shipment.create({ data: { orderId, carrierCode: 'MANUAL', status: 'SHIPPED', trackingNumber: `TRACK-${key}`, ...shipment } as never })
  const logs: string[] = []
  for (const upload of uploads) logs.push((await database.client.trackingMessageLog.create({ data: { shipmentId: id, channel, requestPayload: {}, ...upload } as never })).id)
  return { id, orderId, logs, key }
}, workspaceId)
/** A clear no of eBay: the number is not there. */
const REFUSED = { status: 'DEAD_LETTER', lastError: 'eBay: invalid carrier', lastErrorCode: '32210' }
const statusesOf = (shipmentId: string) => inside(async () => (await database.client.trackingMessageLog.findMany({ where: { shipmentId }, orderBy: { createdAt: 'asc' }, select: { status: true } })).map((r) => r.status))

beforeAll(async () => {
  database = await formulaDatabase()
  await database.client.workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-pr10-second' } })
  await inside(() => database.client.warehouse.create({ data: { code: 'TEST-PR10-WH', name: 'Test warehouse', isDefault: true } as never }))
}, 180_000)
afterEach(() => {
  vi.unstubAllEnvs()
  amazon.calls.length = 0
  amazon.state = 'PROCESSING'
  amazon.fail = null
})
afterAll(async () => { await database?.close() }, 30_000)

describe('resend-tracking', () => {
  it('sends a refused upload and a missing one again: what was approved, once', async () => {
    const failed = await parcel([REFUSED])
    const missing = await parcel()
    const args = { uploadIds: failed.logs, shipmentIds: [missing.id] }
    const { preview } = await asked('resend-tracking', args)
    expect(preview).toMatchObject({
      count: 2, skipped: [], modes: { EBAY: expect.stringMatching(/^dry run/) },
      send: [
        { uploadId: failed.logs[0], orderNumber: failed.key, channel: 'EBAY', trackingNumber: `TRACK-${failed.key}`, lastError: 'eBay: invalid carrier' },
        { uploadId: null, shipmentId: missing.id, orderNumber: missing.key },
      ],
    })
    const done = await run('resend-tracking', args, preview)
    expect(done.data, done.error).toMatchObject({ queued: 2, failed: [] })
    expect(await statusesOf(failed.id)).toEqual(['PENDING'])
    expect(await statusesOf(missing.id)).toEqual(['PENDING'])
    // Both are on their way now: nothing is left to send.
    expect((await dryRun('resend-tracking', args)).error).toMatch(/on its way to the shop now.*it has an upload already/)
    expect(await run('resend-tracking', args, preview)).toMatchObject({ ok: false })
  })

  it('never sends a number the shop has, or may have', async () => {
    const reasonFor = async (p: { logs: string[]; id: string }) => {
      const out = await dryRun('resend-tracking', p.logs.length ? { uploadIds: [p.logs[0]] } : { shipmentIds: [p.id] })
      expect(out.ok).toBe(false)
      return out.error!
    }
    expect(await reasonFor(await parcel([REFUSED, { status: 'SUCCESS' }]))).toMatch(/the shop has this tracking number already/)
    expect(await reasonFor(await parcel([{ status: 'SUCCESS' }]))).toMatch(/the shop has this tracking number already/)
    expect(await reasonFor(await parcel([REFUSED], {}, { ebayMetadata: { fulfillmentStatus: 'FULFILLED' } }))).toMatch(/EBAY says the order is shipped already/)
    expect(await reasonFor(await parcel([{ status: 'DEAD_LETTER', lastError: 'eBay did not answer', lastErrorCode: null }]))).toMatch(/gave no clear answer.*a person looks at the order there first/)
    vi.stubEnv('NEXUS_ENABLE_ETSY_SHIP_CONFIRM', 'true')
    expect(await reasonFor(await parcel([], {}, { channel: 'ETSY', etsyMetadata: { receipt: { isShipped: true } } }))).toMatch(/ETSY says the order is shipped already/)
  })

  it('skips with the reason: not left, no number, switched off, Amazon ships it, given up; the rest still goes', async () => {
    const good = await parcel([REFUSED])
    const labelled = await parcel([], { status: 'LABEL_PRINTED' })
    const bare = await parcel([], { trackingNumber: null })
    const off = await parcel([], {}, { channel: 'SHOPIFY' })
    const fba = await parcel([], {}, { channel: 'AMAZON', fulfillmentMethod: 'FBA' })
    const gaveUp = await parcel([REFUSED])
    const { preview } = await asked('resend-tracking', { uploadIds: good.logs, shipmentIds: [labelled.id, bare.id, off.id, fba.id, gaveUp.id, good.id, 'nobody'] })
    expect(preview.send.map((s: { shipmentId: string }) => s.shipmentId)).toEqual([good.id])
    expect(preview.skipped).toEqual([
      { id: labelled.id, reason: 'it has not left yet (LABEL_PRINTED)' },
      { id: bare.id, reason: 'it has no tracking number' },
      { id: off.id, reason: 'sending to SHOPIFY is switched off: nothing would be sent' },
      { id: fba.id, reason: 'Amazon ships this order' },
      { id: gaveUp.id, reason: 'its upload was given up: name the upload (uploadIds)' },
      { id: good.id, reason: 'its upload is named too' },
      { id: 'nobody', reason: 'not found' },
    ])
  })

  it('a run is refused when the shop got the number, or its switch went live, after the approval', async () => {
    const p = await parcel([REFUSED])
    const args = { uploadIds: p.logs }
    const { preview } = await asked('resend-tracking', args)
    vi.stubEnv('NEXUS_ENABLE_EBAY_SHIP_CONFIRM', 'true')
    expect((await run('resend-tracking', args, preview)).error).toMatch(/changed since you approved it \(modes\)/)
    vi.unstubAllEnvs()
    await inside(() => database.client.trackingMessageLog.create({ data: { shipmentId: p.id, channel: 'EBAY', status: 'SUCCESS', requestPayload: {} } as never }))
    expect((await run('resend-tracking', args, preview)).error).toMatch(/the shop has this tracking number already/)
    expect(await statusesOf(p.id)).toEqual(['DEAD_LETTER', 'SUCCESS'])
  })

  it('the service itself refuses an upload whose parcel the shop has already (the Outbound page too)', async () => {
    const { retryTrackingUploads } = await import('../../fulfillment/tracking-upload-read.service.js')
    const p = await parcel([REFUSED, { status: 'SUCCESS' }])
    expect(await inside(() => retryTrackingUploads([p.logs[0]], 'test'))).toEqual({ requeued: 0, skipped: [{ id: p.logs[0], reason: 'ALREADY_SENT' }] })
    expect(await statusesOf(p.id)).toEqual(['DEAD_LETTER', 'SUCCESS'])
  })

  it("another business's parcel and upload are not found", async () => {
    const other = await parcel([REFUSED], {}, {}, SECOND)
    expect((await dryRun('resend-tracking', { uploadIds: other.logs, shipmentIds: [other.id] })).error).toMatch(/^Upload or shipment not found/)
    expect((await dryRun('resend-tracking', {})).error).toMatch(/Name the failed uploads/)
  })

  it('what counts as no clear answer: only eBay and Etsy would get a second confirmation', () => {
    const may = (channel: string, lastError: string | null, lastErrorCode: string | null = null) => shopMayHaveIt({ channel, lastError, lastErrorCode })
    expect(may('EBAY', 'invalid carrier', '32210')).toBe(false)
    expect(may('ETSY', 'Etsy refused this change (HTTP 400)')).toBe(false)
    expect(may('ETSY', 'Etsy refused this change (HTTP 503)')).toBe(true)
    expect(may('EBAY', 'read failed', 'ECONNRESET')).toBe(true)
    expect(may('EBAY', 'the request timed out', '10007')).toBe(true)
    expect(may('EBAY', 'boom', 'UNHANDLED')).toBe(true)
    expect(may('EBAY', null)).toBe(true)
    expect(may('EBAY', 'the account must sign in again', 'ACCOUNT_REAUTH_REQUIRED')).toBe(false)
    expect(may('AMAZON', null)).toBe(false)
    expect(may('SHOPIFY', 'did not answer')).toBe(false)
  })
})

describe('update-mcf-shipment', () => {
  const atAmazon = async (status = 'PROCESSING', workspaceId = LEGACY_WORKSPACE_ID) => {
    const p = await parcel([], {}, { status: 'PROCESSING' }, workspaceId)
    await inside(() => database.client.shipment.delete({ where: { id: p.id } }), workspaceId)
    const row = await inside(() => database.client.mCFShipment.create({ data: { orderId: p.orderId, amazonFulfillmentOrderId: `AMZ-${p.key}`, status } as never }), workspaceId)
    return { id: row.id, key: p.key }
  }
  const stored = (id: string) => inside(() => database.client.mCFShipment.findUniqueOrThrow({ where: { id }, select: { status: true } }))
  const live = () => vi.stubEnv('AMAZON_MCF_LIVE', '1')

  it('refresh reads the state from Amazon; the dry run asks Amazon nothing', async () => {
    live()
    const { id, key } = await atAmazon()
    const args = { action: 'refresh', mcfShipmentId: id }
    const { preview } = await asked('update-mcf-shipment', args)
    expect(preview).toMatchObject({ action: 'refresh', shipment: { orderNumber: key, status: 'PROCESSING' } })
    expect(amazon.calls).toEqual([])
    amazon.state = 'PLANNING'
    const done = await run('update-mcf-shipment', args, preview)
    expect(done.data, done.error).toMatchObject({ shipment: { status: 'PLANNING' } })
    expect(amazon.calls).toEqual([expect.stringMatching(/^GET .*AMZ-/)])
  })

  it('cancel: Amazon is asked once and the order is cancelled; an ended one is refused', async () => {
    live()
    const { id } = await atAmazon()
    const args = { action: 'cancel', mcfShipmentId: id, reason: 'The buyer waits too long' }
    const { preview } = await asked('update-mcf-shipment', args)
    const done = await run('update-mcf-shipment', args, preview)
    expect(done.data, done.error).toMatchObject({ action: 'cancel', shipment: { status: 'CANCELLED' } })
    expect(amazon.calls).toEqual([expect.stringMatching(/^PUT .*\/cancel$/)])
    expect((await dryRun('update-mcf-shipment', args)).error).toMatch(/ended already \(CANCELLED\)/)
    expect((await run('update-mcf-shipment', args, preview)).error).toMatch(/ended already/)
    expect(amazon.calls).toHaveLength(1)
  })

  it('a refusal, no answer and no room at Amazon are said as they are; the state stays', async () => {
    live()
    const { id } = await atAmazon()
    const args = { action: 'cancel', mcfShipmentId: id }
    const { preview } = await asked('update-mcf-shipment', args)
    const failing = async (message: string) => { amazon.fail = message; return (await run('update-mcf-shipment', args, preview)).error }
    expect(await failing('HTTP 400: already shipping')).toMatch(/^Amazon refused the cancel: .*already shipping.*Nothing changed/)
    expect(await failing('HTTP 429: quota')).toMatch(/had no room for the request.*Nothing changed/)
    expect(await failing('socket hang up')).toMatch(/^Amazon gave no clear answer: .*can be cancelled at Amazon or not\. Use action refresh/)
    expect(await stored(id)).toEqual({ status: 'PROCESSING' })
    amazon.fail = 'socket hang up'
    const refresh = { action: 'refresh', mcfShipmentId: id }
    expect((await run('update-mcf-shipment', refresh, (await asked('update-mcf-shipment', refresh)).preview)).error).toMatch(/^Amazon gave no answer: .*as it was/)
  })

  it('refused: not connected, a state that moved after the approval, another business, a reason on refresh', async () => {
    const { id } = await atAmazon()
    const args = { action: 'cancel', mcfShipmentId: id }
    expect((await dryRun('update-mcf-shipment', args)).error).toMatch(/not connected to Amazon Multi-Channel Fulfilment/)
    live()
    const { preview } = await asked('update-mcf-shipment', args)
    await inside(() => database.client.mCFShipment.update({ where: { id }, data: { status: 'PLANNING' } }))
    expect((await run('update-mcf-shipment', args, preview)).error).toMatch(/changed since you approved it \(shipment\)/)
    const other = await atAmazon('PROCESSING', SECOND)
    expect((await dryRun('update-mcf-shipment', { action: 'cancel', mcfShipmentId: other.id })).error).toMatch(/^MCF shipment not found/)
    expect((await dryRun('update-mcf-shipment', { action: 'refresh', mcfShipmentId: id, reason: 'x' })).error).toMatch(/only for cancel/)
    expect(amazon.calls).toEqual([])
  })
})

it('a person always approves both; each needs its own permission', async () => {
  for (const [name, permission] of [['resend-tracking', FEATURES.outboundManage], ['update-mcf-shipment', FEATURES.inventoryAdjust]] as const) {
    expect(getTool(name)).toMatchObject({ alwaysAsk: true, alwaysPerson: true, maxClaudeTrust: 'ask', reversibility: 'none', openWorld: true })
    await expect(callTool(principal(LEGACY_WORKSPACE_ID, everyPermission.filter((p) => p !== permission)), name, name === 'resend-tracking' ? { shipmentIds: ['x'] } : { action: 'refresh', mcfShipmentId: 'x' }))
      .rejects.toMatchObject({ code: 'forbidden' })
  }
})
