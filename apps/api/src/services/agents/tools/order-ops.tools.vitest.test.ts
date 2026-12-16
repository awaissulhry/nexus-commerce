/**
 * MCP full control 07 O17 — `schedule-pickup`, `sync-orders-now` and the Etsy branch of the tracking pushback, on a real
 * PostgreSQL with the production schema and policies (PGlite). Sendcloud, the order syncs and Etsy are MOCKED: nothing
 * leaves the machine.
 *
 *   schedule-pickup  — a one-time pickup today up to 30 days ahead, from a warehouse; one per carrier, warehouse and
 *                      day; Sendcloud's dry run said; a Sendcloud refusal said; never auto; cannot be undone.
 *   sync-orders-now  — once per channel every 10 minutes per business (two at once: one runs); one account or all;
 *                      another channel's account refused; another business's account not found.
 *   Etsy pushback    — a confirmed Etsy shipment's tracking goes to Etsy's createReceiptShipment on the order's own
 *                      account, as an order action; switched off, nothing is sent and the row says why.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
// The account's pickup contracts (pickup form). Default: one carrier that needs no province or phone.
const ONE_CONTRACT = [{ id: 21, carrierCode: 'dhl', carrierName: 'DHL' }]
const mocks = vi.hoisted(() => ({ contracts: [] as Array<{ id: number; carrierCode: string; carrierName: string }>, pickups: [] as unknown[], refusePickup: false, noAnswer: false, cancels: [] as string[], cancel: { outcome: 'CANCELLED' } as Record<string, unknown>, ebaySyncs: [] as string[], amazonSyncs: 0, etsy: [] as Array<{ accountId: string; input: Record<string, unknown> }> }))
vi.mock('../../sendcloud/index.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  listSenderAddresses: vi.fn(async () => [{ id: 5, isDefault: true }]),
  listContracts: vi.fn(async () => mocks.contracts),
  requestPickup: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
    mocks.pickups.push(input)
    if (mocks.noAnswer) throw new Error('socket hang up')
    return mocks.refusePickup ? { ok: false, reason: 'Test: no pickup that day' } : { ok: true, externalRef: `TEST-PU-${mocks.pickups.length}`, scheduledFor: input.pickupDate, status: 'Scheduled' }
  }),
  cancelPickup: vi.fn(async (_creds: unknown, ref: string) => { mocks.cancels.push(ref); return mocks.cancel }),
}))
vi.mock('../../ebay-orders.service.js', () => ({
  ebayOrdersService: {
    syncEbayOrders: vi.fn(async (connectionId: string) => {
      mocks.ebaySyncs.push(connectionId)
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { syncId: 's', status: 'SUCCESS', ordersFetched: 3, ordersCreated: 2, ordersUpdated: 1, itemsProcessed: 3, itemsLinked: 3, inventoryDeducted: 2, errors: [], startedAt: new Date(), completedAt: new Date() }
    }),
  },
}))
vi.mock('../../amazon-orders.service.js', () => ({
  getActiveMarketplaceIdsFromDb: vi.fn(async () => ['APJ6JRA9NG5V4']),
  amazonOrdersService: {
    isConfigured: vi.fn(async () => true),
    getLatestPurchaseDate: vi.fn(async () => new Date('2026-09-30T00:00:00Z')),
    syncNewOrders: vi.fn(async () => { mocks.amazonSyncs += 1; return { ordersFetched: 4, ordersUpserted: 4, ordersFailed: 0, itemsFailed: 0 } }),
    syncAllOrders: vi.fn(),
  },
}))
vi.mock('../../etsy/write-client.js', () => ({
  etsyWriter: vi.fn(async (accountId: string) => ({
    shopId: '424242',
    send: vi.fn(async (input: Record<string, unknown>) => { mocks.etsy.push({ accountId, input }); return { receipt_id: 1 } }),
  })),
}))
vi.mock('../../outbound-events.service.js', () => ({ publishOutboundEvent: vi.fn() }))

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'

const SECOND = 'test_o17_second_business'
const principal = (workspaceId = LEGACY_WORKSPACE_ID): UserPrincipal => ({
  kind: 'user', userId: 'u-o17', label: '07 O17 test', permissions: { isOwner: false, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) },
  workspace: { workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, via: 'claude',
})
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
type Out = { ok: boolean; error?: string; preview?: any; data?: any }
const dryRun = async (tool: string, args: Record<string, unknown>, who = principal()) => (await callTool(who, tool, args)).raw as Out
const run = async (tool: string, args: Record<string, unknown>, approvedPreview: unknown, who = principal()) => (await executeTool(who, tool, args, { approvedPreview })).raw as Out
const approved = async (tool: string, args: Record<string, unknown>, who = principal()) => {
  const asked = await dryRun(tool, args, who)
  expect(asked.ok, asked.error).toBe(true)
  return run(tool, args, asked.preview, who)
}
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const ids: Record<string, string> = {}

beforeAll(async () => {
  mocks.contracts = ONE_CONTRACT
  database = await formulaDatabase()
  await database.client.workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-o17-second' } })
  await inside(async () => {
    await database.client.carrier.create({ data: { code: 'SENDCLOUD', name: 'Sendcloud', isActive: true } as never })
    await database.client.carrier.create({ data: { code: 'MANUAL', name: 'Manual', isActive: true } as never })
    ids.warehouse = (await database.client.warehouse.create({ data: { code: 'TEST-O17-WH', name: 'Test warehouse', isDefault: true, sendcloudSenderId: 9, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never })).id
    ids.warehouse2 = (await database.client.warehouse.create({ data: { code: 'TEST-O17-WH2', name: 'Second test warehouse', sendcloudSenderId: 8, provinceCode: 'IT-RN', pickupPhone: '+390541000456', addressLine1: 'Via Magazzino 2', city: 'Testville', postalCode: '00100', country: 'IT' } as never })).id
    ids.ebayA = (await database.client.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, externalAccountId: 'test-seller-a' } as never })).id
    ids.ebayB = (await database.client.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, externalAccountId: 'test-seller-b' } as never })).id
    ids.amazon = (await database.client.channelConnection.create({ data: { channelType: 'AMAZON', isActive: true, externalAccountId: 'TESTSELLER' } as never })).id
    ids.etsy = (await database.client.channelConnection.create({ data: { channelType: 'ETSY', isActive: true, externalAccountId: 'test-shop' } as never })).id
  })
  ids.otherAccount = await inside(async () => (await database.client.channelConnection.create({ data: { channelType: 'EBAY', isActive: true } as never })).id, SECOND)
}, 180_000)
// Every test starts from the same mocks, so the file passes in any order (--sequence.shuffle).
beforeEach(() => {
  mocks.contracts = ONE_CONTRACT
  mocks.pickups.length = 0
  mocks.refusePickup = false
  mocks.noAnswer = false
  mocks.cancels.length = 0
  mocks.cancel = { outcome: 'CANCELLED' }
  mocks.ebaySyncs.length = 0
  mocks.amazonSyncs = 0
  mocks.etsy.length = 0
  vi.unstubAllEnvs()
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await database?.close()
}, 30_000)

describe('schedule-pickup (07 O17)', () => {
  it('books a Sendcloud pickup (dry run said) from the default warehouse; a second one that day is refused', async () => {
    const args = { carrier: 'SENDCLOUD', date: inDays(2), windowStart: '09:00', windowEnd: '12:00', notes: 'Two parcels' }
    const asked = await dryRun('schedule-pickup', args)
    expect(asked.preview).toMatchObject({ pickup: { carrier: 'SENDCLOUD', date: inDays(2), warehouse: { code: 'TEST-O17-WH' }, sendcloud: { carrierCode: 'dhl', carrierName: 'DHL', contractId: 21, warehousePhone: null } }, mode: expect.stringMatching(/^dry run: Sendcloud is not asked/) })
    const done = await run('schedule-pickup', args, asked.preview)
    expect(done.ok, done.error).toBe(true)
    expect(done.data).toMatchObject({ externalRef: 'TEST-PU-1' })
    expect(mocks.pickups).toEqual([expect.objectContaining({ senderAddressId: 9, pickupDate: inDays(2), carrierCode: 'dhl', contractId: 21 })])
    expect((await dryRun('schedule-pickup', args)).error).toMatch(/A SENDCLOUD pickup is booked for .* already \(TEST-PU-1\)/)
  })

  it('a MANUAL pickup is recorded only; dates outside today..30 days, an unknown warehouse and Sendcloud\'s refusal are said', async () => {
    const manual = await approved('schedule-pickup', { carrier: 'MANUAL', date: inDays(1) })
    expect(manual.ok, manual.error).toBe(true)
    expect(mocks.pickups).toEqual([]) // recorded only: Sendcloud is not asked
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL', date: inDays(-1) })).error).toMatch(/today up to 30 days ahead/)
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL', date: inDays(31) })).error).toMatch(/today up to 30 days ahead/)
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL', date: inDays(3), warehouseId: 'test-wh-none' })).error).toMatch(/^Warehouse not found: test-wh-none/)
    mocks.refusePickup = true
    const refused = await approved('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(4) })
    mocks.refusePickup = false
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/^Sendcloud did not book it: Test: no pickup that day/)
    expect(getTool('schedule-pickup')).toMatchObject({ alwaysAsk: true, maxClaudeTrust: 'ask', reversibility: 'none' })
  })
})

describe('schedule-pickup cancels a booked pickup (PR 10)', () => {
  const book = async (day: number, carrier = 'SENDCLOUD') => {
    const done = await approved('schedule-pickup', { carrier, date: inDays(day) })
    expect(done.ok, done.error).toBe(true)
    return done.data as { pickupId: string; externalRef: string | null }
  }
  const stored = (id: string) => inside(() => database.client.pickupSchedule.findUniqueOrThrow({ where: { id } }))
  const cancel = (pickupId: string, more: Record<string, unknown> = {}) => dryRun('schedule-pickup', { action: 'cancel', pickupId, ...more })

  it('Sendcloud is asked once, in the approved run only; then the day is free again', async () => {
    const { pickupId, externalRef } = await book(11)
    const asked = await cancel(pickupId)
    expect(asked.preview).toMatchObject({ action: 'cancel-pickup', pickup: { id: pickupId, carrier: 'SENDCLOUD', date: inDays(11), warehouse: 'TEST-O17-WH', carrierReference: externalRef, status: 'ACTIVE' } })
    expect(mocks.cancels).toEqual([])
    const done = await run('schedule-pickup', { action: 'cancel', pickupId }, asked.preview)
    expect(done.data, done.error).toMatchObject({ pickupId, status: 'CANCELLED', carrierTold: true })
    expect(mocks.cancels).toEqual([externalRef])
    expect((await cancel(pickupId)).error).toMatch(/This pickup is CANCELLED/)
    expect((await dryRun('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(11) })).ok).toBe(true)
  })

  it('a refusal keeps the pickup; no answer is "not sure"; asked of the carrier is said', async () => {
    const { pickupId } = await book(12)
    const { preview } = await cancel(pickupId)
    const go = () => run('schedule-pickup', { action: 'cancel', pickupId }, preview)
    mocks.cancel = { outcome: 'REFUSED', reason: 'Too late.' }
    expect((await go()).error).toMatch(/Too late.*still booked/)
    mocks.cancel = { outcome: 'UNREACHABLE', reason: 'No answer.' }
    expect((await go()).error).toMatch(/^Not sure that the pickup is cancelled.*Look in the Sendcloud panel/)
    expect((await stored(pickupId)).status).toBe('ACTIVE')
    mocks.cancel = { outcome: 'CANCELLATION_REQUESTED' }
    expect((await go()).data).toMatchObject({ status: 'CANCELLATION_REQUESTED', message: expect.stringMatching(/Sendcloud Support is cancelling it/) })
    expect((await cancel(pickupId)).error).toMatch(/cancelling it with the carrier already/)
  })

  it('refused: a repeating pickup, another business, arguments of the other step', async () => {
    const manual = await book(13, 'MANUAL')
    expect((await cancel(manual.pickupId, { date: inDays(3) })).error).toMatch(/^date: not for cancel/)
    expect((await dryRun('schedule-pickup', { action: 'cancel' })).error).toMatch(/cancel needs pickupId/)
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL' })).error).toMatch(/book needs carrier .* and date/)
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL', date: inDays(14), pickupId: manual.pickupId })).error).toMatch(/only for action cancel/)
    expect((await dryRun('schedule-pickup', { action: 'cancel', pickupId: manual.pickupId }, principal(SECOND))).error).toMatch(/^Pickup not found/)
    expect((await cancel(manual.pickupId)).preview.mode).toMatch(/tell the carrier yourself/)
    await inside(() => database.client.pickupSchedule.update({ where: { id: manual.pickupId }, data: { isRecurring: true } }))
    expect((await cancel(manual.pickupId)).error).toMatch(/repeating pickup\. Stop it on the Carriers page/)
  })

  it('a booking without an answer is not asked for again', async () => {
    const args = { carrier: 'SENDCLOUD', date: inDays(15) }
    const asked = await dryRun('schedule-pickup', args)
    mocks.noAnswer = true
    expect((await run('schedule-pickup', args, asked.preview)).ok).toBe(false)
    mocks.noAnswer = false
    expect((await dryRun('schedule-pickup', args)).error).toMatch(/no clear answer, so a driver may come already/)
    expect((await run('schedule-pickup', args, asked.preview)).error).toMatch(/no clear answer/)
    expect(mocks.pickups).toHaveLength(1)
  })

  it('booked at Sendcloud but not saved in Nexus is told as booked', async () => {
    const args = { carrier: 'SENDCLOUD', date: inDays(16) }
    const asked = await dryRun('schedule-pickup', args)
    await database.db.exec('ALTER TABLE "PickupSchedule" ADD CONSTRAINT test_no_save CHECK (false) NOT VALID')
    const done = await run('schedule-pickup', args, asked.preview)
    await database.db.exec('ALTER TABLE "PickupSchedule" DROP CONSTRAINT test_no_save')
    expect(done, done.error).toMatchObject({ ok: true, data: { pickupId: null, externalRef: 'TEST-PU-1', warnings: [expect.stringMatching(/could not save the row/)] } })
    expect((await dryRun('schedule-pickup', args)).error).toMatch(/no clear answer/)
  })
})

describe('schedule-pickup chooses the Sendcloud carrier with the pickup form\'s own checks', () => {
  const BRT = { id: 31, carrierCode: 'brt', carrierName: 'BRT' }
  const DHL_EXPRESS = { id: 32, carrierCode: 'dhl_express', carrierName: 'DHL Express' }
  const sent = () => mocks.pickups.length
  const rowsOn = (date: string) => inside(() => database.client.pickupSchedule.count({ where: { scheduledFor: new Date(`${date}T12:00:00.000Z`) } }))
  afterEach(() => { mocks.contracts = ONE_CONTRACT })

  it('two pickup carriers and none asked: the dry run refuses, naming each carrier with its code; nothing is sent', async () => {
    mocks.contracts = [BRT, DHL_EXPRESS]
    const before = sent()
    const asked = await dryRun('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(5) })
    expect(asked.ok).toBe(false)
    expect(asked.error).toBe('Choose the carrier for this pickup: BRT (brt), DHL Express (dhl_express). Nothing was booked.')
    expect(sent()).toBe(before)
    expect(await rowsOn(inDays(5))).toBe(0)
  })

  it('a carrier the account has no pickup contract with is refused, listing the valid codes', async () => {
    mocks.contracts = [BRT, DHL_EXPRESS]
    expect((await dryRun('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(5), carrierCode: 'sda' })).error)
      .toBe('sda has no active Sendcloud contract that books pickups; choose one of: BRT (brt), DHL Express (dhl_express). Nothing was booked.')
  })

  it('a warehouse without the province or phone the carrier needs is refused in the dry run, with the form\'s sentence', async () => {
    mocks.contracts = [BRT, DHL_EXPRESS]
    const before = sent()
    expect((await dryRun('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(5), carrierCode: 'brt' })).error)
      .toBe('BRT needs the province of Test warehouse (for example IT-RN). Add it to the warehouse. Nothing was booked.')
    expect((await dryRun('schedule-pickup', { carrier: 'SENDCLOUD', date: inDays(5), carrierCode: 'dhl_express' })).error)
      .toBe('DHL Express needs a phone number for pickups at Test warehouse (for example +39 0541 123456). Add it to the warehouse. Nothing was booked.')
    expect(sent()).toBe(before)
    expect(await rowsOn(inDays(5))).toBe(0)
  })

  it('with the province on the warehouse BRT books: the approved carrier, contract and province go to Sendcloud; the phone is masked', async () => {
    mocks.contracts = [BRT, DHL_EXPRESS]
    const args = { carrier: 'SENDCLOUD', date: inDays(6), warehouseId: ids.warehouse2, carrierCode: 'brt' }
    const asked = await dryRun('schedule-pickup', args)
    expect(asked.ok, asked.error).toBe(true)
    expect(asked.preview.pickup.sendcloud).toMatchObject({ carrierCode: 'brt', carrierName: 'BRT', contractId: 31, warehouseProvince: 'IT-RN', warehousePhone: '+39 ••• ••• 456' })
    expect(JSON.stringify(asked.preview)).not.toContain('+390541000456')
    const done = await run('schedule-pickup', args, asked.preview)
    expect(done.ok, done.error).toBe(true)
    expect(mocks.pickups.at(-1)).toMatchObject({ senderAddressId: 8, carrierCode: 'brt', contractId: 31, stateProvinceCode: 'IT-RN' })
    const row = await inside(() => database.client.pickupSchedule.findUniqueOrThrow({ where: { id: done.data.pickupId } }))
    expect(row).toMatchObject({ carrierCode: 'brt', contractId: 31, warehouseId: ids.warehouse2 })
  })

  it('the warehouse phone changes after approval (same last digits): the run stops and nothing is sent', async () => {
    mocks.contracts = [BRT, DHL_EXPRESS]
    const args = { carrier: 'SENDCLOUD', date: inDays(7), warehouseId: ids.warehouse2, carrierCode: 'dhl_express' }
    const asked = await dryRun('schedule-pickup', args)
    expect(asked.ok, asked.error).toBe(true)
    await inside(() => database.client.warehouse.update({ where: { id: ids.warehouse2 }, data: { pickupPhone: '+390541999456' } }))
    const before = sent()
    try {
      const stale = await run('schedule-pickup', args, asked.preview)
      expect(stale.ok).toBe(false)
      expect(stale.error).toMatch(/^Not changed: the pickup changed since you approved it \(pickup\)/)
      expect(sent()).toBe(before)
      expect(await rowsOn(inDays(7))).toBe(0)
    } finally {
      await inside(() => database.client.warehouse.update({ where: { id: ids.warehouse2 }, data: { pickupPhone: '+390541000456' } }))
    }
  })

  it('a MANUAL pickup with a carrierCode is refused in words', async () => {
    expect((await dryRun('schedule-pickup', { carrier: 'MANUAL', date: inDays(5), carrierCode: 'brt' })).error)
      .toBe('carrierCode and contractId choose a Sendcloud carrier; a MANUAL pickup is booked with the carrier yourself, so leave them out. Nothing was queued.')
  })

  it('two contracts with one carrier: refused naming the contracts; with contractId it books on that contract', async () => {
    mocks.contracts = [BRT, { id: 33, carrierCode: 'brt', carrierName: 'BRT' }, DHL_EXPRESS]
    const args = { carrier: 'SENDCLOUD', date: inDays(8), warehouseId: ids.warehouse2, carrierCode: 'brt' }
    expect((await dryRun('schedule-pickup', args)).error)
      .toBe('This Sendcloud account has 2 contracts with BRT; choose the contract for this pickup: contract 31, contract 33. Nothing was booked.')
    const done = await approved('schedule-pickup', { ...args, contractId: 33 })
    expect(done.ok, done.error).toBe(true)
    expect(mocks.pickups.at(-1)).toMatchObject({ carrierCode: 'brt', contractId: 33 })
  })
})

describe('sync-orders-now (07 O17)', () => {
  it('one eBay account; again within 10 minutes is refused; two at once, only one runs', async () => {
    const one = await approved('sync-orders-now', { channel: 'EBAY', accountId: ids.ebayA })
    expect(one.ok, one.error).toBe(true)
    expect(one.data).toMatchObject({ accounts: 1, ordersFetched: 3, ordersCreatedOrUpdated: 3 })
    expect(mocks.ebaySyncs).toEqual([ids.ebayA])
    expect((await dryRun('sync-orders-now', { channel: 'EBAY' })).error).toMatch(/the next sync now is allowed from .* \(once every 10 minutes\)/)
    const asked = await dryRun('sync-orders-now', { channel: 'AMAZON' })
    expect(asked.ok, asked.error).toBe(true)
    const both = await Promise.all([run('sync-orders-now', { channel: 'AMAZON' }, asked.preview), run('sync-orders-now', { channel: 'AMAZON' }, asked.preview)])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
    expect(mocks.amazonSyncs).toBe(1)
  })

  it('another channel\'s account is refused; another business\'s account is not found; it runs in its own business', async () => {
    expect((await dryRun('sync-orders-now', { channel: 'AMAZON', accountId: ids.etsy })).error).toMatch(/is a ETSY account, not AMAZON/)
    expect((await dryRun('sync-orders-now', { channel: 'EBAY', accountId: ids.otherAccount })).error).toBe(`Account not found: ${ids.otherAccount}. Nothing was queued.`)
    const second = await approved('sync-orders-now', { channel: 'EBAY' }, principal(SECOND))
    expect(second.ok, second.error).toBe(true)
    expect(mocks.ebaySyncs.at(-1)).toBe(ids.otherAccount)
  })
})

describe('the Etsy branch of the tracking pushback (07 O17)', () => {
  const shipped = async (key: string) => inside(async () => {
    const order = await database.client.order.create({ data: {
      channel: 'ETSY', channelOrderId: `31000000${key}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '20.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, channelConnectionId: ids.etsy,
    } as never })
    const shipment = await database.client.shipment.create({ data: { orderId: order.id, carrierCode: 'MANUAL', serviceName: 'GLS', status: 'SHIPPED', trackingNumber: `TEST-ETSY-${key}` } as never })
    const { enqueueTrackingUpload } = await import('../../fulfillment/tracking-upload.service.js')
    expect(await enqueueTrackingUpload(shipment.id, { shippedAt: new Date(), trackingNumber: `TEST-ETSY-${key}`, carrierCode: 'MANUAL' }, { explicit: true })).toMatchObject({ queued: true })
    return shipment.id
  })
  const logOf = (shipmentId: string) => inside(() => database.client.trackingMessageLog.findFirstOrThrow({ where: { shipmentId }, select: { status: true, lastErrorCode: true } }))

  it('switched off: nothing is sent and the row says why; on: createReceiptShipment on the order\'s own Etsy account', async () => {
    const { runTrackingPushbackSweep } = await import('../../../jobs/tracking-pushback.job.js')
    const off = await shipped('1')
    await inside(() => runTrackingPushbackSweep())
    expect(await logOf(off)).toEqual({ status: 'FAILED', lastErrorCode: 'SHIP_CONFIRM_OFF' })
    expect(mocks.etsy).toEqual([])
    vi.stubEnv('NEXUS_ENABLE_ETSY_SHIP_CONFIRM', 'true')
    const on = await shipped('2')
    await inside(() => runTrackingPushbackSweep())
    expect(await logOf(on)).toEqual({ status: 'SUCCESS', lastErrorCode: null })
    expect(mocks.etsy).toEqual([{ accountId: ids.etsy, input: expect.objectContaining({ path: '/shops/424242/receipts/310000002/tracking', method: 'POST', kind: 'action', form: { tracking_code: 'TEST-ETSY-2', carrier_name: 'gls' } }) }])
    vi.unstubAllEnvs()
  })
})
