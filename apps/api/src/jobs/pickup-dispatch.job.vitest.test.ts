/**
 * Pickup form — the 04:00 recurring run books with the carrier and contract stored on the row, and the warehouse's
 * province and phone; a row from before the form (no stored carrier) keeps the old choice (the one synced carrier).
 * Prisma and Sendcloud are stubs: nothing is sent, no database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
  requests: [] as Array<Record<string, unknown>>,
  syncedCarriers: [] as string[],
}))

vi.mock('../db.js', () => ({
  default: {
    pickupSchedule: {
      findMany: vi.fn(async () => state.rows),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { state.updates.push({ id: where.id, data }); return {} }),
    },
    warehouse: {
      findUnique: vi.fn(async () => ({ sendcloudSenderId: 77, provinceCode: 'IT-RN', pickupPhone: '+390541123456' })),
    },
    carrierService: {
      findMany: vi.fn(async () => state.syncedCarriers.map((carrierSubName) => ({ carrierSubName }))),
    },
  },
}))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn() } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: vi.fn(async (_name: string, work: () => Promise<unknown>) => work()) }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../services/sendcloud/index.js', () => ({
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', privateKey: 'test' })),
  listSenderAddresses: vi.fn(async () => [{ id: 12, isDefault: true }]),
  requestPickup: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
    state.requests.push(input)
    return { ok: true, externalRef: `TEST-PU-${state.requests.length}`, scheduledFor: input.pickupDate, status: 'Scheduled' }
  }),
}))

const { runPickupDispatchSweep } = await import('./pickup-dispatch.job.js')

const row = (extra: Record<string, unknown>) => ({
  id: 'test-row', carrierId: 'test-carrier-sc', warehouseId: 'test-wh', isRecurring: true, daysOfWeek: 127,
  windowStart: null, windowEnd: null, notes: null, lastDispatchAt: null, carrier: { code: 'SENDCLOUD' },
  carrierCode: null, contractId: null, ...extra,
})

beforeEach(() => {
  state.rows = []
  state.updates = []
  state.requests = []
  state.syncedCarriers = []
})

describe('recurring pickup run', () => {
  it('books with the stored carrier and contract, and the warehouse province and phone', async () => {
    state.syncedCarriers = ['brt', 'dhl_express']
    state.rows = [row({ carrierCode: 'dhl_express', contractId: 32 })]
    expect(await runPickupDispatchSweep()).toMatchObject({ dispatched: 1, failed: 0 })
    expect(state.requests).toEqual([expect.objectContaining({
      senderAddressId: 77, carrierCode: 'dhl_express', contractId: 32, stateProvinceCode: 'IT-RN', phone: '+390541123456',
    })])
  })

  it('a row from before the form: the one synced carrier, no contract', async () => {
    state.syncedCarriers = ['brt']
    state.rows = [row({})]
    await runPickupDispatchSweep()
    expect(state.requests[0]).toMatchObject({ carrierCode: 'brt' })
    expect(state.requests[0]).not.toHaveProperty('contractId')
  })
})
