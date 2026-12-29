/** Ads settings › Limits on the production schema: what holds in each line and from where, what is spent, what a limit stopped. Every name and number is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const now = new Date(), first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const c = database.client
    for (const [marketplace, writes] of [['IT', true], ['DE', false]] as const) await c.amazonAdsConnection.create({ data: { profileId: `p-${marketplace}`, marketplace, region: 'EU', isActive: true, mode: 'production', writesEnabledAt: writes ? now : null } as never })
    await c.product.create({ data: { id: 'lamp', sku: 'LAMP', name: 'Desk lamp', basePrice: 20 } as never })
    await c.adsStrategy.createMany({ data: [
      { id: 's-it', market: 'IT', level: 'MARKET', scopeId: '*', label: 'the IT market', targetKind: 'ACOS', targetPct: 28, maxBidCents: 150, minBidCents: 5, monthlySpendCapCents: 1000, updatedBy: 'user:nobody' },
      { id: 's-lamp', market: 'IT', level: 'PRODUCT', scopeId: 'lamp', label: 'Desk lamp (IT)', goal: 'GROW', maxBidCents: 90, updatedBy: 'user:nobody' },
    ] as never })
    await c.campaign.create({ data: { id: 'c1', name: 'Lamp exact', type: 'SP', marketplace: 'IT', status: 'ENABLED', startDate: first, dailyBudget: 12, dailyBudgetCurrency: 'EUR', externalCampaignId: 'x1', portfolioId: 'pf' } as never })
    await c.amazonAdsDailyPerformance.create({ data: { profileId: 'p-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', currencyCode: 'EUR', date: first, entityType: 'CAMPAIGN', entityId: 'x1', localEntityId: 'c1', costMicros: 12_000_000n, impressions: 1, clicks: 1, reportRunId: 'r', reportedAt: now } as never })
    await c.adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'the IT market', maxBidCents: 120 } as never })
    await c.adSpendCeiling.create({ data: { grain: 'PORTFOLIO', scopeId: 'pf', label: 'Lamps', dailyCapCents: 7000 } as never })
    await c.advertisingActionLog.create({ data: { actionType: 'AD_BUDGET_UPDATE', entityType: 'CAMPAIGN', entityId: 'c1', payloadBefore: { dailyBudget: 10 }, payloadAfter: { dailyBudget: 12 }, amazonResponseStatus: 'SUCCESS' } as never })
    await c.adWriteRefusal.createMany({ data: [{ deniedAt: 'spend_ceiling', reason: 'over it', marketplace: 'IT', campaignId: 'c1', payloadValueCents: 1 }, { deniedAt: 'connection', reason: 'the market is only read', marketplace: 'DE', payloadValueCents: 1 }] as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })
const read = async () => { const { readLimits } = await import('./limits.js'); return inside(() => readLimits()) }

describe('the limits in one table', () => {
  it('every market that is read has a line, also without a stored one; a product takes from its market what it has not', async () => {
    const a = await read(), line = (id: string) => a.rows.find((r) => r.id === id)!
    expect([a.unread, a.markets.map((m) => [m.code, m.write]), a.rows.map((r) => r.id)]).toEqual([[], [['IT', true], ['DE', false]], ['IT', 's-lamp', 'DE']])
    expect(line('s-lamp')).toMatchObject({ name: 'Desk lamp', stage: 'GROW', maxBidCents: { value: 90, from: null }, targetAcosPct: { value: 28, from: 'IT' }, minBidCents: { value: 5, from: 'IT' }, month: null })
    expect(line('DE')).toMatchObject({ version: 0, targetAcosPct: null, maxBidCents: null, month: null, spentCents: 0 })
  })
  it('the cost of the month beside its limit, and the older limit that also holds', async () => {
    const it_ = (await read()).rows[0]!
    expect([it_.month, it_.older, it_.targetAcosPct]).toEqual([{ capCents: 1000, spentCents: 1200, reached: true }, { minBidCents: null, maxBidCents: 120 }, { value: 28, from: null }])
  })
  it('a raise limit counts what went up today, not the budgets that run', async () => { expect((await read()).raises.map((r) => [r.label, r.market, r.capCents, r.usedCents])).toEqual([['Lamps', 'IT', 7000, 200]]) })
  it('what a limit of a person stopped; a market that is only read is no limit', async () => { const { stopped } = await read(); expect([stopped.total, stopped.lines.map((l) => [l.by, l.campaign?.name])]).toEqual([1, [['spend_ceiling', 'Lamp exact']]]) })
})
