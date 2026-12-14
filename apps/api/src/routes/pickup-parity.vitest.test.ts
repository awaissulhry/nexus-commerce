/**
 * MCP full control 07 O17 — carrier pickups (POST /fulfillment/carriers/:code/pickups and …/:id/cancel) move into
 * services/fulfillment/pickup.service.ts with NO change to what the routes do and answer. The snapshots in
 * __snapshots__/pickup-parity.vitest.test.ts.snap were written by the route code BEFORE the move: a carrier not
 * connected, the two refusals, a one-time and a recurring MANUAL pickup (recorded only), a one-time Sendcloud pickup
 * (from the warehouse's sender, from the default sender, refused by Sendcloud), a cancel — with the rows they leave.
 * Plain-bugs PR3 changed one pinned answer on purpose: a cancel of an unknown pickup is 404 (was 500), and added the
 * Sendcloud cancel cases below (Sendcloud first; a refusal keeps the pickup; "Cancel in Nexus only").
 * The pickup form (2026-12-10) changed the snapshot on purpose: a Sendcloud refusal is a 400 and writes no row; a booked
 * Sendcloud row stores carrierCode + contractId (the account's one pickup contract here: DHL, 21); and added the
 * carrier / province / phone cases below.
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; Sendcloud is mocked. Ids and times masked.
 * Every test starts from no pickups, the default contract, a warehouse without province or phone and fresh Sendcloud
 * mocks, and books what it needs itself, so the file passes in any order (--sequence.shuffle).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      const real = Reflect.get(database.client, property)
      // carrier.createFails: the pickup row cannot be written (the database fails after Sendcloud booked).
      if (property !== 'pickupSchedule' || !carrier.createFails) return real
      return new Proxy(real, { get: (t, p) => (p === 'create' ? async () => { throw new Error('Test: the database is down') } : Reflect.get(t, p)) })
    },
  }),
}))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))
const carrier = vi.hoisted(() => ({
  pickups: [] as unknown[], refuse: false, cancels: [] as unknown[], cancelCalls: [] as string[],
  contracts: [{ id: 21, carrierCode: 'dhl', carrierName: 'DHL' }] as Array<{ id: number; carrierCode: string; carrierName: string }>,
  contractsDown: false, throws: false, createFails: false, lost: false,
}))
vi.mock('../services/sendcloud/index.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  listSenderAddresses: vi.fn(async () => [{ id: 11, isDefault: false }, { id: 12, isDefault: true }]),
  listContracts: vi.fn(async () => {
    if (carrier.contractsDown) throw new Error('HTTP 403')
    return carrier.contracts
  }),
  requestPickup: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
    carrier.pickups.push(input)
    if (carrier.throws) throw new Error('Test: socket hang up')
    if (carrier.lost) return { ok: false, unknown: true, reason: 'Network error: Test: timeout' }
    return carrier.refuse ? { ok: false, reason: 'Test: no pickup that day' } : { ok: true, externalRef: `TEST-PU-${carrier.pickups.length}`, scheduledFor: input.pickupDate, status: 'Scheduled' }
  }),
  cancelPickup: vi.fn(async (_creds: unknown, pickupId: string) => {
    carrier.cancelCalls.push(pickupId)
    return carrier.cancels.shift() ?? { outcome: 'CANCELLED' }
  }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const MADE = new Set(['id', 'createdAt', 'updatedAt', 'workspaceId', 'lastDispatchAt'])
const stable = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => (MADE.has(key) && v !== null ? '<made>' : v)))

describe('07 O17 — pickups: the routes answer exactly as before the move', () => {
  let app: FastifyInstance
  const post = async (url: string, payload: unknown = {}) => {
    const response = await app.inject({ method: 'POST', url: `/api${url}`, payload: payload as object })
    return { status: response.statusCode, body: stable(JSON.parse(response.body || '{}')) }
  }
  // The first test's bookings: the refusal, MANUAL one-time and recurring, Sendcloud from the warehouse sender
  // (TEST-PU-1), the default sender (TEST-PU-2), and refused. The later tests start from the rows these leave.
  const bookTheFirstPickups = async () => {
    const answers = [
      await post('/fulfillment/carriers/MANUAL/pickups', {}),
      await post('/fulfillment/carriers/MANUAL/pickups', { isRecurring: true }),
      await post('/fulfillment/carriers/MANUAL/pickups', { scheduledFor: '2026-11-03T09:00:00Z', windowStart: '09:00', windowEnd: '12:00', notes: 'Gate B' }),
      await post('/fulfillment/carriers/MANUAL/pickups', { isRecurring: true, daysOfWeek: 21, windowStart: '14:00' }),
      await post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-11-04T09:00:00Z', warehouseId: 'test-wh', notes: 'Two parcels' }),
      await post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-11-05T09:00:00Z' }),
    ]
    carrier.refuse = true
    answers.push(await post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-11-06T09:00:00Z' }))
    carrier.refuse = false
    return answers
  }
  const firstManualId = async () => (await inside(() => database.client.pickupSchedule.findFirstOrThrow({ where: { carrierId: 'test-carrier-manual', isRecurring: false } }))).id

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await database.client.carrier.create({ data: { id: 'test-carrier-sc', code: 'SENDCLOUD', name: 'Sendcloud', isActive: true } as never })
      await database.client.carrier.create({ data: { id: 'test-carrier-manual', code: 'MANUAL', name: 'Manual', isActive: true } as never })
      await database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, sendcloudSenderId: 77, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  beforeEach(async () => {
    carrier.pickups.length = 0
    carrier.cancels.length = 0
    carrier.cancelCalls.length = 0
    carrier.refuse = false
    carrier.contracts = [{ id: 21, carrierCode: 'dhl', carrierName: 'DHL' }]
    carrier.contractsDown = false
    carrier.throws = false
    carrier.createFails = false
    carrier.lost = false
    await inside(async () => {
      await database.client.pickupSchedule.deleteMany({})
      await database.client.warehouse.update({ where: { id: 'test-wh' }, data: { provinceCode: null, pickupPhone: null } as never })
    })
  })

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('refusals; MANUAL one-time and recurring; Sendcloud from the warehouse sender, the default sender, and refused', async () => {
    const answers = await bookTheFirstPickups()
    await firstManualId()
    expect([...answers, carrier.pickups]).toMatchSnapshot()
  })

  it('R-V12 — Amazon Buy Shipping (no carrier row): the first pickup makes an inactive row and is recorded in Nexus only', async () => {
    const body = { scheduledFor: '2026-11-03T00:00:00.000Z', windowStart: '13:48', notes: 'Marked picked up at End of day' }
    const first = await post('/fulfillment/carriers/AMAZON_BUY_SHIPPING/pickups', body)
    const second = await post('/fulfillment/carriers/AMAZON_BUY_SHIPPING/pickups', body)
    expect([first.status, second.status]).toEqual([200, 200])
    expect(first.body.pickup).toMatchObject({ status: 'ACTIVE', isRecurring: false, windowStart: '13:48', notes: 'Marked picked up at End of day', externalRef: null })
    expect(carrier.pickups).toEqual([])
    const rows = await inside(() => database.client.carrier.findMany({ where: { code: 'AMAZON_BUY_SHIPPING' }, select: { name: true, isActive: true } }))
    expect(rows).toEqual([{ name: 'Amazon Buy Shipping', isActive: false }])
    const list = (await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/AMAZON_BUY_SHIPPING/pickups' })).json()
    expect(list.items).toHaveLength(2)
    // The later tests start with no Buy Shipping row.
    await inside(() => database.client.carrier.deleteMany({ where: { code: 'AMAZON_BUY_SHIPPING' } }))
  })

  it('cancel, and a cancel of an unknown pickup', async () => {
    await bookTheFirstPickups()
    const firstId = await firstManualId()
    const cancelled = await post(`/fulfillment/carriers/MANUAL/pickups/${firstId}/cancel`)
    const unknown = await app.inject({ method: 'POST', url: '/api/fulfillment/carriers/MANUAL/pickups/test-pickup-none/cancel', payload: {} })
    expect([
      cancelled,
      unknown.statusCode,
      stable(await inside(() => database.client.pickupSchedule.findMany({ orderBy: [{ carrierId: 'asc' }, { scheduledFor: 'asc' }], select: { carrierId: true, status: true, isRecurring: true, daysOfWeek: true, scheduledFor: true, externalRef: true, lastDispatchErr: true } }))),
    ]).toMatchSnapshot()
  })

  it('Sendcloud cancel: asks Sendcloud first, and Nexus follows its answer', async () => {
    const row = (ref: string) => inside(() => database.client.pickupSchedule.findFirstOrThrow({ where: { externalRef: ref } }))
    const cancel = (id: string, payload: unknown = {}) => post(`/fulfillment/carriers/SENDCLOUD/pickups/${id}/cancel`, payload)
    await bookTheFirstPickups()

    // 200 → CANCELLED, Sendcloud asked with the stored id.
    const one = await row('TEST-PU-1')
    carrier.cancels.push({ outcome: 'CANCELLED' })
    const ok = await cancel(one.id)
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, carrierTold: true, pickup: { status: 'CANCELLED' } })
    expect(carrier.cancelCalls).toEqual(['TEST-PU-1'])

    // Twice: already cancelled, nothing sent.
    const again = await cancel(one.id)
    expect(again.body).toMatchObject({ ok: true, carrierTold: false })
    expect(carrier.cancelCalls).toEqual(['TEST-PU-1'])

    // 202 → CANCELLATION_REQUESTED.
    const two = await row('TEST-PU-2')
    carrier.cancels.push({ outcome: 'CANCELLATION_REQUESTED' })
    expect((await cancel(two.id)).body).toMatchObject({ ok: true, pickup: { status: 'CANCELLATION_REQUESTED' } })

    // Refused → stays ACTIVE with Sendcloud's words, 409, then "Cancel in Nexus only".
    await post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-11-09T09:00:00Z' })
    const booked = await row(`TEST-PU-${carrier.pickups.length}`)
    carrier.cancels.push({ outcome: 'REFUSED', reason: 'Cannot cancel a pickup for a carrier that does not support cancellation.', httpStatus: 409 })
    const refused = await cancel(booked.id)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ canCancelInNexusOnly: true, sendcloudReason: 'Cannot cancel a pickup for a carrier that does not support cancellation.' })
    expect(refused.body.error).toContain('does not support cancellation')
    const kept = await row(booked.externalRef!)
    expect(kept.status).toBe('ACTIVE')
    expect(kept.lastDispatchErr).toContain('does not support cancellation')
    const calls = carrier.cancelCalls.length
    const forced = await cancel(booked.id, { nexusOnly: true })
    expect(forced.body).toMatchObject({ ok: true, carrierTold: false, pickup: { status: 'CANCELLED' } })
    expect(forced.body.pickup.lastDispatchErr).toContain('Sendcloud still has pickup')
    expect(carrier.cancelCalls.length).toBe(calls)

    // Unreachable → 502, row stays ACTIVE.
    await post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-11-10T09:00:00Z' })
    const third = await row(`TEST-PU-${carrier.pickups.length}`)
    carrier.cancels.push({ outcome: 'UNREACHABLE', reason: 'Sendcloud could not be reached: timeout' })
    const down = await cancel(third.id)
    expect(down.status).toBe(502)
    expect((await row(third.externalRef!)).status).toBe('ACTIVE')

    // Sendcloud never booked it (a row from before the pickup form, refused at booking, no id) → Nexus only, nothing sent.
    const noRef = await inside(() => database.client.pickupSchedule.create({ data: { carrierId: 'test-carrier-sc', isRecurring: false, scheduledFor: new Date('2026-11-06T09:00:00Z'), lastDispatchErr: 'Test: no pickup that day', status: 'ACTIVE' } }))
    const before = carrier.cancelCalls.length
    expect((await cancel(noRef.id)).body).toMatchObject({ ok: true, carrierTold: false, pickup: { status: 'CANCELLED' } })
    expect(carrier.cancelCalls.length).toBe(before)

    // Recurring: the series stops in Nexus, and today's booking is cancelled at Sendcloud.
    const series = await inside(() => database.client.pickupSchedule.create({ data: { carrierId: 'test-carrier-sc', isRecurring: true, daysOfWeek: 31, externalRef: 'TEST-PU-R', lastDispatchAt: new Date(), status: 'ACTIVE' } }))
    carrier.cancels.push({ outcome: 'CANCELLED' })
    expect((await cancel(series.id)).body).toMatchObject({ ok: true, carrierTold: true, pickup: { status: 'CANCELLED' } })
    expect(carrier.cancelCalls.at(-1)).toBe('TEST-PU-R')

    // A recurring series with no booking today: stopped in Nexus, nothing sent.
    const quiet = await inside(() => database.client.pickupSchedule.create({ data: { carrierId: 'test-carrier-sc', isRecurring: true, daysOfWeek: 31, externalRef: 'TEST-PU-OLD', lastDispatchAt: new Date('2026-01-01T04:00:00Z'), status: 'ACTIVE' } }))
    const n = carrier.cancelCalls.length
    expect((await cancel(quiet.id)).body).toMatchObject({ ok: true, carrierTold: false, pickup: { status: 'CANCELLED' } })
    expect(carrier.cancelCalls.length).toBe(n)
  })

  it('pickup form: carrier, province and phone are checked before any row; Sendcloud gets them; refusals write nothing', async () => {
    const rows = () => inside(() => database.client.pickupSchedule.count())
    const book = (payload: Record<string, unknown>) => post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-12-21T09:00:00Z', warehouseId: 'test-wh', ...payload })
    const before = await rows()
    const sent = carrier.pickups.length
    carrier.contracts = [
      { id: 31, carrierCode: 'brt', carrierName: 'BRT' },
      { id: 32, carrierCode: 'dhl_express', carrierName: 'DHL Express' },
      { id: 33, carrierCode: 'sda', carrierName: 'SDA' },
    ]

    // GET lists the pickup carriers (SDA has no pickup API) with what each needs.
    const listed = await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/SENDCLOUD/pickups' })
    expect(JSON.parse(listed.body).carriers).toEqual([
      { code: 'brt', name: 'BRT', contractId: 31, needsProvince: true, needsPhone: false },
      { code: 'dhl_express', name: 'DHL Express', contractId: 32, needsProvince: false, needsPhone: true },
    ])

    // Several carriers, none chosen; an unknown one; BRT without a province; DHL Express without a phone; no warehouse.
    const none = await book({})
    expect(none).toMatchObject({ status: 400, body: { error: 'Choose the carrier for this pickup: BRT, DHL Express. Nothing was booked.' } })
    expect((await book({ carrierCode: 'sda' })).body.error).toMatch(/^sda has no active Sendcloud contract that books pickups; choose one of: BRT, DHL Express\./)
    const province = await book({ carrierCode: 'brt' })
    expect(province.status).toBe(400)
    expect(province.body.problems).toEqual([{ field: 'provinceCode', message: 'BRT needs the province of Test warehouse (for example IT-RN). Add it to the warehouse.' }])
    expect((await book({ carrierCode: 'dhl_express' })).body.problems).toEqual([{ field: 'pickupPhone', message: 'DHL Express needs a phone number for pickups at Test warehouse (for example +39 0541 123456). Add it to the warehouse.' }])
    expect((await book({ carrierCode: 'brt', warehouseId: null })).body.problems).toEqual([{ field: 'warehouseId', message: 'Choose the warehouse the carrier collects from: BRT needs its province.' }])
    expect(await rows()).toBe(before)
    expect(carrier.pickups.length).toBe(sent)

    // The warehouse gets them through PATCH /fulfillment/warehouses/:id: formats checked, "rn" on an Italian address → IT-RN.
    const patch = (payload: unknown) => app.inject({ method: 'PATCH', url: '/api/fulfillment/warehouses/test-wh', payload: payload as object })
    expect((await patch({ provinceCode: 'Rimini' })).statusCode).toBe(400)
    expect((await patch({ pickupPhone: '0541 12' })).statusCode).toBe(400)
    const saved = JSON.parse((await patch({ provinceCode: 'rn', pickupPhone: '+39 0541 123-456' })).body)
    expect(saved.warehouse).toMatchObject({ provinceCode: 'IT-RN', pickupPhone: '+390541123456' })

    // Booked: Sendcloud gets carrier, contract, province and phone; the row stores carrier + contract.
    const ok = await book({ carrierCode: 'brt', notes: 'Gate B' })
    expect(ok.status).toBe(200)
    expect(ok.body.pickup).toMatchObject({ carrierCode: 'brt', contractId: 31, externalRef: `TEST-PU-${carrier.pickups.length}`, lastDispatchErr: null })
    expect(carrier.pickups.at(-1)).toMatchObject({ senderAddressId: 77, carrierCode: 'brt', contractId: 31, stateProvinceCode: 'IT-RN', phone: '+390541123456' })

    // Sendcloud refuses: 400 with its words, no row.
    const count = await rows()
    carrier.refuse = true
    const refused = await book({ carrierCode: 'dhl_express', scheduledFor: '2026-12-22T09:00:00Z' })
    carrier.refuse = false
    expect(refused).toMatchObject({ status: 400, body: { error: 'Sendcloud did not book it: Test: no pickup that day. Nothing was booked.', sendcloudReason: 'Test: no pickup that day' } })
    expect(await rows()).toBe(count)

    // A recurring Sendcloud row stores its carrier and contract (the 04:00 run books with them); not sent now.
    const sentNow = carrier.pickups.length
    const series = await book({ isRecurring: true, daysOfWeek: 31, scheduledFor: null, carrierCode: 'dhl_express' })
    expect(series.body.pickup).toMatchObject({ isRecurring: true, carrierCode: 'dhl_express', contractId: 32, externalRef: null })
    expect(carrier.pickups.length).toBe(sentNow)

    // The contracts cannot be read: 502, nothing written.
    const last = await rows()
    carrier.contractsDown = true
    const down = await book({ carrierCode: 'brt' })
    carrier.contractsDown = false
    expect(down.status).toBe(502)
    expect(down.body.error).toContain('HTTP 403')
    expect(await rows()).toBe(last)
    const listedDown = await (async () => { carrier.contractsDown = true; const r = await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/SENDCLOUD/pickups' }); carrier.contractsDown = false; return JSON.parse(r.body) })()
    expect(listedDown).toMatchObject({ carriers: [], carriersError: 'Could not read the Sendcloud contracts: HTTP 403' })
  })

  it('no double booking: Sendcloud not answering is an unknown outcome (502); booked but not saved is still a 2xx', async () => {
    const rows = () => inside(() => database.client.pickupSchedule.count())
    const book = () => post('/fulfillment/carriers/SENDCLOUD/pickups', { scheduledFor: '2026-12-21T09:00:00Z', warehouseId: 'test-wh' })

    // requestPickup throws (timeout, reset): it may have booked, so never "Nothing was booked", and the key is kept (502).
    carrier.throws = true
    const unknown = await book()
    carrier.throws = false
    expect(unknown.status).toBe(502)
    expect(unknown.body).toMatchObject({ outcomeUnknown: true, sendcloudReason: 'Test: socket hang up' })
    expect(unknown.body.error).toBe('Sendcloud did not answer: Test: socket hang up. The pickup may have been booked: check the Sendcloud panel before you book again.')
    expect(unknown.body.error).not.toContain('Nothing was booked')
    expect(await rows()).toBe(0)

    // The client says unknown (network error, timeout, Sendcloud 5xx, a 2xx without an id): the same 502, no row.
    carrier.lost = true
    const lost = await book()
    carrier.lost = false
    expect(lost).toMatchObject({ status: 502, body: { outcomeUnknown: true, sendcloudReason: 'Network error: Test: timeout' } })
    expect(lost.body.error).toBe('Sendcloud did not answer: Network error: Test: timeout. The pickup may have been booked: check the Sendcloud panel before you book again.')
    expect(await rows()).toBe(0)

    // Sendcloud booked it, the row write fails: a 2xx with Sendcloud's id and a warning, so a replay never books again.
    carrier.createFails = true
    const unsaved = await book()
    carrier.createFails = false
    expect(unsaved.status).toBe(200)
    expect(unsaved.body).toMatchObject({ ok: true, pickup: null, externalRef: `TEST-PU-${carrier.pickups.length}` })
    expect(unsaved.body.warnings[0]).toMatch(/^Sendcloud booked it \(TEST-PU-\d+\) but Nexus could not save the row: Test: the database is down\./)
    expect(await rows()).toBe(0)

    // A refusal (Sendcloud's 4xx) is still the plain 400 "Nothing was booked".
    carrier.refuse = true
    const refused = await book()
    expect(refused.status).toBe(400)
    expect(refused.body.error).toContain('Nothing was booked')
    expect(refused.body).not.toHaveProperty('outcomeUnknown')
  })
})
