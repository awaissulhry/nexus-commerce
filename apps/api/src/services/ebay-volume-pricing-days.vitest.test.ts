/** "Buy more, pay less" until the 27th: the 27th is in the offer, by the clock of the market. eBay is a stand-in. Every id is invented. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ send: vi.fn(), volume: vi.fn() }))
vi.mock('./ebay-marketing-dispatch.service.js', async (original) => ({ ...(await original<object>()), postEbayMarketing: s.send, readEbayPromotionPushControls: vi.fn(async () => [{}]) }))
import { pushVolumePromotion } from './ebay-volume-pricing-push.service.js'

const prisma = { ebayVolumePromotion: { findUnique: s.volume, update: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({ count: 1 })) } } as never
const push = async (over: Record<string, unknown>) => {
  s.volume.mockResolvedValue({ id: 'volume', name: 'Local fixture', status: 'DRAFT', marketplace: 'IT', skus: ['SKU'], tiers: [{ minQty: 2, percentOff: 5 }], startDate: null, endDate: null, ...over })
  await pushVolumePromotion(prisma, 'volume')
  return JSON.stringify(s.send.mock.calls.at(-1)).match(/"(?:startDate|endDate)[\\]*":[\\]*"[^"\\]+/g)!.map((m) => m.replace(/[\\"]/g, ''))
}
beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00Z') }); vi.stubEnv('NEXUS_EBAY_VOLUME_LIVE', '1'); s.send.mockReset(); s.send.mockResolvedValue({ ok: true, status: 201, promotionId: 'fixture' }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
const day = (d: string) => new Date(`${d}T00:00:00.000Z`)

it('both days are in the offer: Italy, the United Kingdom, and the day the clocks change', async () => {
  expect(await push({ startDate: day('2027-01-10'), endDate: day('2027-01-12') })).toEqual(['startDate:2027-01-09T23:00:00.000Z', 'endDate:2027-01-12T23:00:00.000Z'])
  expect(await push({ marketplace: 'UK', startDate: day('2027-01-10'), endDate: day('2027-01-10') })).toEqual(['startDate:2027-01-10T00:00:00.000Z', 'endDate:2027-01-11T00:00:00.000Z'])
  expect(await push({ startDate: day('2027-03-28'), endDate: day('2027-03-28') })).toEqual(['startDate:2027-03-27T23:00:00.000Z', 'endDate:2027-03-28T22:00:00.000Z'])
})
it('from today: from a minute from now; without an end: none is sent; a real moment stays as it is', async () => {
  expect(await push({ startDate: day('2026-12-25'), endDate: day('2026-12-25') })).toEqual(['startDate:2026-12-25T10:01:00.000Z', 'endDate:2026-12-25T23:00:00.000Z'])
  expect(await push({})).toEqual(['startDate:2026-12-25T10:01:00.000Z'])
  expect(await push({ endDate: new Date('2027-01-05T18:30:00Z') })).toEqual(['startDate:2026-12-25T10:01:00.000Z', 'endDate:2027-01-05T18:30:00.000Z'])
})
it('an end that we save ourselves is never read as a plain day: London in winter, where the day ends at midnight UTC', async () => {
  const { savedEnd, saleMoments } = await import('./pricing/sale-days.js')
  const until = (d: string, market: string) => savedEnd(saleMoments({ start: d, end: d }, market).to)!
  expect(await push({ marketplace: 'UK', startDate: day('2027-01-10'), endDate: until('2027-01-10', 'UK') })).toEqual(['startDate:2027-01-10T00:00:00.000Z', 'endDate:2027-01-10T23:59:59.000Z'])
  expect(await push({ startDate: day('2027-01-10'), endDate: until('2027-01-10', 'IT') })).toEqual(['startDate:2027-01-09T23:00:00.000Z', 'endDate:2027-01-10T23:00:00.000Z'])
})
it('🔴 an offer that names no size does not go out: eBay would take it for every listing of the shop', async () => {
  for (const skus of [[], null, [''], 'SKU']) {
    s.volume.mockResolvedValue({ id: 'volume', name: 'Local fixture', status: 'DRAFT', marketplace: 'IT', skus, tiers: [{ minQty: 2, percentOff: 5 }], startDate: null, endDate: null })
    expect(await pushVolumePromotion(prisma, 'volume')).toMatchObject({ ok: false, error: expect.stringContaining('names no size') })
  }
  expect(s.send).not.toHaveBeenCalled()
})
