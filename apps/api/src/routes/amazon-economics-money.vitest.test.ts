/** Amazon fees and rates are money from top to bottom: only a person who may see all money gets them (24 December 2026). */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => vi.fn(async () => ({ rate: 0.17 })))
vi.mock('../services/amazon-real-fees.service.js', () => ({
  getRealAmazonFeeRates: read, getRealFeeRatesBySku: read, getFeeImpact: read, getRealReferralRateResolver: read,
  getRealCombinedRateByMarketplace: read, getRealFbaPerUnitResolver: read,
}))
vi.mock('../services/advertising/true-profit-rollup.service.js', () => ({ runTrueProfitRollupOnce: vi.fn() }))
vi.mock('../services/amazon-settlements.service.js', () => ({ getSettlementFeeSummary: vi.fn() }))

describe('GET /amazon/economics/*', () => {
  const app = Fastify()
  let rights: string[] = []
  const mode = process.env.NEXUS_RBAC_MODE

  beforeAll(async () => {
    process.env.NEXUS_RBAC_MODE = 'enforce'
    app.addHook('onRequest', async (request) => { request.__rbacResolved = { isOwner: false, permissions: new Set(rights) } as never })
    await app.register((await import('./amazon-economics.routes.js')).default)
    await app.ready()
  })
  afterAll(async () => { process.env.NEXUS_RBAC_MODE = mode; await app.close() })
  beforeEach(() => read.mockClear())

  it('refuses a person without the money right, and reads nothing', async () => {
    rights = ['pages.insights', 'financials.adspend.view']
    const answer = await app.inject('/amazon/economics/fee-rates')
    expect(answer.statusCode, answer.body).toBe(403)
    expect(read).not.toHaveBeenCalled()
  })

  it('answers a person who may see all money', async () => {
    rights = ['financials.view']
    const answer = await app.inject('/amazon/economics/fee-rates')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.json()).toEqual({ rate: 0.17 })
  })
})
