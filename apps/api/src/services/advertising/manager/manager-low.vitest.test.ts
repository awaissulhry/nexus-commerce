/**
 * The "bids low" sign of the Ad Manager's lists: a stop in force, a stop that is over while its bids are still on their way
 * back, and a keyword held low alone. The filter and the field always name the same lines, and the raw SQL means exactly what
 * normal-bid.ts means. The real lists on PGlite with a small account (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsManagerLevel, AdsManagerLow } from '@nexus/shared/ads-manager'
import { closeWorld, db, dbMock, inside, openWorld, resetWorld } from '../../../test-support/low-bid-world.js'
import { heldLowSql, isHeldLow, normalBidCents, normalBidSql } from '../normal-bid.js'

vi.mock('../../../db.js', () => dbMock())
vi.mock('../../../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

const { managerLines } = await import('./lines.service.js')

const LEVELS = ['campaigns', 'groups', 'keywords', 'ads'] as const
type Shown = Record<string, { status: string; low: AdsManagerLow | null }>
const list = async (level: AdsManagerLevel, low?: 'yes' | 'no'): Promise<Shown> => {
  const a = await inside(() => managerLines({ from: '2026-03-11', to: '2026-03-20', level, page: 1, size: 50, sets: [], filters: { ranges: {}, ...(low ? { low } : {}) } } as never, { adSpend: true, revenue: true, margins: true }))
  return Object.fromEntries(a.lines.map((l) => { const x = l as unknown as { name: string; id?: string; status: string; low: AdsManagerLow | null }; return [x.name, { status: x.status, low: x.low }] }))
}
/** Every level: the lines with a `low`, after checking that the filter finds just those and "no" all others. */
const lows = async () => Object.fromEntries(await Promise.all(LEVELS.map(async (level) => {
  const [all, yes, no] = [await list(level), await list(level, 'yes'), await list(level, 'no')]
  const low = Object.fromEntries(Object.entries(all).filter(([, l]) => l.low))
  expect({ level, yes: Object.keys(yes).sort(), no: Object.keys(no).sort() }).toEqual({ level, yes: Object.keys(low).sort(), no: Object.keys(all).filter((n) => !low[n]).sort() })
  return [level, low] as const
})))
const AT = new Date('2026-03-15T10:00:00.000Z'), SINCE = AT.toISOString(), PERSON = { kind: 'person', name: null }
const target = (id: string, data: object) => inside(() => db().adTarget.update({ where: { id }, data }))
const campaign = (data: object) => inside(() => db().campaign.update({ where: { id: 'c' }, data }))

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => {
  await resetWorld()
  await inside(async () => {
    await db().marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code: 'IT' } }, create: { channel: 'AMAZON', code: 'IT', name: 'Amazon', region: 'EU', currency: 'EUR', language: 'en' }, update: {} } as never)
    await db().amazonAdsConnection.deleteMany({})
    await db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', isActive: true, mode: 'sandbox' } as never })
    // A second ad group, which no stop ever touched.
    await db().adGroup.create({ data: { id: 'g2', campaignId: 'c', name: 'Second ad group', externalAdGroupId: 'X-g2', defaultBidCents: 30 } as never })
    await db().adTarget.create({ data: { id: 't9', adGroupId: 'g2', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'kw t9', externalTargetId: 'X-t9', bidCents: 45 } as never })
    await db().adProductAd.create({ data: { id: 'pa', adGroupId: 'g', asin: 'B000TEST01', externalAdId: 'X-pa' } as never })
  })
})

describe('the sign of a line', () => {
  it('nothing is low: no line has one', async () => {
    expect(await lows()).toEqual({ campaigns: {}, groups: {}, keywords: {}, ads: {} })
  })

  it('🔴 Brands and Display with the mark of a stop that never lowered a bid: nothing is low, they are on; once a bid really is low, they are not', async () => {
    for (const [type, adProduct] of [['SB', 'SPONSORED_BRANDS'], ['SD', 'SPONSORED_DISPLAY']] as const) {
      await campaign({ type, adProduct, bidsSuppressedAt: AT, bidsSuppressedBy: 'user:u-1', bidsSuppressedFloorCents: 2 }); await target('t1', { bidCents: 35, suppressedFromBidCents: 35 })
      expect(await lows()).toEqual({ campaigns: {}, groups: {}, keywords: {}, ads: {} }); expect((await list('campaigns'))['Test campaign']!.status).toBe('on')
    }
    await target('t1', { bidCents: 2 }); expect((await list('campaigns'))['Test campaign']).toMatchObject({ status: 'sleeping', low: { by: PERSON } })
  })
  it('a stop in force: the campaign, its ad groups and ads, and each keyword whose own bid is low', async () => {
    await campaign({ bidsSuppressedAt: AT, bidsSuppressedBy: 'user:u-1', bidsSuppressedFloorCents: 2 })
    await target('t1', { bidCents: 2, suppressedFromBidCents: 35 })
    const low = { since: SINCE, by: PERSON, floorCents: 2 }
    expect(await lows()).toEqual({
      campaigns: { 'Test campaign': { status: 'sleeping', low } }, groups: { 'Test ad group': { status: 'sleeping', low }, 'Second ad group': { status: 'sleeping', low } },
      keywords: { 'kw t1': { status: 'sleeping', low } }, ads: { B000TEST01: { status: 'on', low } },
    })
  })

  it('the stop is over, one bid is still low: the campaign, its ad group and that keyword say so, and only the keyword still sleeps', async () => {
    await campaign({ bidsGiveBackAt: AT, bidsGiveBackBy: 'user:u-1' })
    await target('t1', { bidCents: 2, suppressedFromBidCents: 35 })
    const back = (floorCents: number | null) => ({ since: SINCE, by: PERSON, floorCents, goingBack: true })
    expect(await lows()).toEqual({
      campaigns: { 'Test campaign': { status: 'on', low: back(null) } }, groups: { 'Test ad group': { status: 'on', low: back(null) } },
      keywords: { 'kw t1': { status: 'sleeping', low: back(2) } }, ads: { B000TEST01: { status: 'on', low: back(null) } },
    })
    // On its way: the bid reads as the old one already, so the keyword is itself again; the campaign waits for Amazon.
    await target('t1', { bidCents: 35 })
    expect(await lows()).toMatchObject({ campaigns: { 'Test campaign': { low: back(null) } }, groups: { 'Test ad group': { low: back(null) } }, keywords: {} })
  })

  it('an ad group\'s own stop that is over, its default bid still low; a stop of the campaign set since comes first', async () => {
    await inside(() => db().adGroup.update({ where: { id: 'g' }, data: { bidsGiveBackAt: AT, bidsGiveBackBy: 'user:u-1', defaultBidCents: 9, suppressedFromBidCents: 40 } }))
    const back = { since: SINCE, by: PERSON, floorCents: 9, goingBack: true }
    expect(await lows()).toEqual({ campaigns: {}, groups: { 'Test ad group': { status: 'on', low: back } }, keywords: {}, ads: { B000TEST01: { status: 'on', low: { ...back, floorCents: null } } } })
    await campaign({ bidsSuppressedAt: AT, bidsSuppressedBy: 'user:u-1', bidsSuppressedFloorCents: 2 })
    expect((await lows()).groups['Test ad group']).toEqual({ status: 'sleeping', low: { since: SINCE, by: PERSON, floorCents: 2 } })
  })

  it('a keyword held low with no stop above it: since the write that lowered it, and by whom', async () => {
    await target('t2', { bidCents: 9, suppressedFromBidCents: 60 })
    await inside(() => db().adMutation.create({ data: { entityType: 'AD_TARGET', entityId: 't2', field: 'bid', intendedValue: '9', previousValue: '60', state: 'APPLIED', actor: 'user:u-1', idempotencyKey: 'low-alone', createdAt: AT } as never }))
    expect(await lows()).toEqual({ campaigns: {}, groups: {}, ads: {}, keywords: { 'kw t2': { status: 'sleeping', low: { since: SINCE, by: PERSON, floorCents: 9 } } } })
  })

  it('a +20 % hour that was refused is no low bid', async () => {
    await target('t1', { bidCents: 35, suppressedFromBidCents: 42, baseBidFromCents: 35 })
    expect((await lows()).keywords).toEqual({})
  })
})

describe('a new bid waits for the end of a stop', () => {
  const bids = async (level: 'groups' | 'keywords') => Object.fromEntries((await inside(() => managerLines({ from: '2026-03-11', to: '2026-03-20', level, page: 1, size: 50, sets: [], filters: { ranges: {} } } as never, { adSpend: true, revenue: true, margins: true }))).lines
    .map((l) => { const x = l as unknown as { name: string; bid?: object | null; startBid?: object | null }; return [x.name, level === 'groups' ? x.startBid : x.bid] }))
  it('🔴 an own bid as low as the stop\'s says so, one that is held low says it already, and without a stop nothing waits', async () => {
    await target('t1', { bidCents: 2 }); await target('t2', { bidCents: 2, suppressedFromBidCents: 60 }); expect(await bids('keywords')).toMatchObject({ 'kw t1': { bidCents: 2 }, 'kw t9': { bidCents: 45 } }); expect(JSON.stringify([await bids('keywords'), await bids('groups')])).not.toContain('waits')
    await campaign({ bidsSuppressedAt: AT, bidsSuppressedBy: 'user:u-1', bidsSuppressedFloorCents: 2 })
    expect(await bids('keywords')).toEqual({ 'kw t1': { bidCents: 2, waits: true }, 'kw t2': { bidCents: 60, lowNowCents: 2 }, 'kw t9': { bidCents: 45, waits: true } }); expect(await bids('groups')).toMatchObject({ 'Test ad group': { waits: true } })
  })
  it('Sponsored Brands: a stop does not lower it, and a new bid does not wait', async () => {
    await campaign({ adProduct: 'SPONSORED_BRANDS', type: 'SB', bidsSuppressedAt: AT, bidsSuppressedBy: 'automation:budget-manager' }); expect(JSON.stringify([await bids('keywords'), await bids('groups')])).not.toContain('waits')
  })
  it('🔴 the stop of one ad group: only what is in it waits', async () => {
    await target('t1', { bidCents: 2 }); await inside(() => db().adGroup.update({ where: { id: 'g' }, data: { bidsSuppressedAt: AT, bidsSuppressedBy: 'automation:budget-manager' } }))
    expect(await bids('groups')).toEqual({ 'Test ad group': { bidCents: 40, waits: true }, 'Second ad group': { bidCents: 30 } }); expect(await bids('keywords')).toMatchObject({ 'kw t1': { bidCents: 2, waits: true }, 'kw t9': { bidCents: 45 } }); expect((await bids('keywords'))['kw t9']).toEqual({ bidCents: 45 })
  })
})

describe('the SQL and the function', () => {
  it('mean the same for every bid, memory and baseline', async () => {
    const values = [null, 0, 2, 9, 18, 35, 42]
    const rows = values.filter((b): b is number => b != null).flatMap((bidCents) => values.flatMap((suppressedFromBidCents) => values.map((baseBidFromCents) => ({ bidCents, suppressedFromBidCents, baseBidFromCents }))))
    await inside(() => db().adTarget.createMany({ data: rows.map((r, i) => ({ id: `s${i}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `s ${i}`, ...r })) as never }))
    const answers = await inside(() => db().$queryRawUnsafe<Array<{ id: string; low: boolean; normal: number }>>(`SELECT t.id, ${heldLowSql('t')} AS low, (${normalBidSql('t')})::int AS normal FROM "AdTarget" t WHERE t.id LIKE 's%'`))
    expect(answers).toHaveLength(rows.length)
    const said = new Map(answers.map((a) => [a.id, a]))
    for (const [i, r] of rows.entries()) expect({ ...r, low: said.get(`s${i}`)!.low, normal: said.get(`s${i}`)!.normal }).toEqual({ ...r, low: isHeldLow(r), normal: normalBidCents(r) })
  })
})
