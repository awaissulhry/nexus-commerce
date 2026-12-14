/**
 * carrier-service-sync — services that vanished from Sendcloud are switched off only when the catalog read was complete:
 * every probe answered and at least one service came back. A failed probe or an empty answer switches nothing off.
 * Prisma, the Sendcloud client and cron are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const updateMany = vi.fn(async () => ({ count: 3 }))
const upsert = vi.fn(async () => ({}))
vi.mock('../db.js', () => ({
  default: {
    carrier: { findMany: vi.fn(async () => [{ id: 'c1', code: 'SENDCLOUD', isActive: true }]) },
    carrierService: { upsert: (...a: unknown[]) => upsert(...(a as [])), updateMany: (...a: unknown[]) => updateMany(...(a as [])) },
  },
}))
const listShippingMethods = vi.fn()
vi.mock('../services/sendcloud/index.js', () => ({
  resolveCredentials: vi.fn(async () => ({ publicKey: 'p', privateKey: 's' })),
  listShippingMethods: (...a: unknown[]) => listShippingMethods(...a),
}))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: vi.fn(() => true) } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: vi.fn() }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const { runCarrierServiceSync } = await import('./carrier-service-sync.job.js')
const method = { id: 8, name: 'GLS Business Parcel', carrier: 'gls', minWeightKg: 0, maxWeightKg: 2, price: 6.2 }

describe('runCarrierServiceSync', () => {
  beforeEach(() => { updateMany.mockClear(); upsert.mockClear(); listShippingMethods.mockReset() })

  it('every probe failing switches nothing off', async () => {
    listShippingMethods.mockRejectedValue(new Error('Sendcloud down'))
    const r = await runCarrierServiceSync()
    expect(updateMany).not.toHaveBeenCalled()
    expect(r).toEqual({ carriersScanned: 1, servicesSynced: 0, servicesDeactivated: 0 })
  })

  it('one failed probe switches nothing off (the catalog read is partial)', async () => {
    listShippingMethods.mockResolvedValue([method])
    listShippingMethods.mockRejectedValueOnce(new Error('timeout'))
    const r = await runCarrierServiceSync()
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(updateMany).not.toHaveBeenCalled()
    expect(r.servicesDeactivated).toBe(0)
  })

  it('an empty catalog switches nothing off', async () => {
    listShippingMethods.mockResolvedValue([])
    await runCarrierServiceSync()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('a complete read switches off only the services Sendcloud no longer lists', async () => {
    listShippingMethods.mockResolvedValue([method])
    const r = await runCarrierServiceSync()
    expect(updateMany).toHaveBeenCalledWith({ where: { carrierId: 'c1', isActive: true, externalId: { notIn: ['8'] } }, data: { isActive: false } })
    expect(r).toEqual({ carriersScanned: 1, servicesSynced: 1, servicesDeactivated: 3 })
  })
})
