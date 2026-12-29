/**
 * The reads of the Hourly bids page on a real PostgreSQL (PGlite): normal bids while a low hour holds them, the changes of
 * today by hour, what Amazon refused, special days, campaigns without a plan, and what an unsaved week would send (the same
 * number as for the saved one). Every id is made up; nothing is written to a channel.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
let reads: typeof import('./reads.service.js')

const NIGHT = [{ days: [0, 1, 2, 3, 4, 5, 6], startHour: 1, endHour: 6, targetKey: 'pause' }]
beforeAll(async () => {
  database = await formulaDatabase()
  reads = await import('./reads.service.js')
  await inside(async () => {
    const camp = (id: string, more: object = {}) => db().campaign.create({ data: { id, name: `Read ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), marketplace: 'IT', externalCampaignId: `EXT-${id}`, status: 'ENABLED', liveBidWritesEnabled: true, ...more } })
    await camp('hr-a'); await camp('hr-b', { liveBidWritesEnabled: false, deliveryReasons: ['CAMPAIGN_OUT_OF_BUDGET'] }); await camp('hr-c', { marketplace: 'DE' })
    await camp('hr-old', { status: 'ARCHIVED' }); await camp('hr-brand', { type: 'SB', adProduct: 'SPONSORED_BRANDS' })
    await db().rankTarget.create({ data: { key: 'pause', name: 'Min bid', pause: true } })
    await db().rankTarget.create({ data: { key: 'rest', name: 'Rest', biasPct: 0 } })
    const group = await db().rankScheduleGroup.create({ data: { id: 'hr-plan', name: 'Nights', windows: NIGHT, defaultTargetKey: 'rest', enabled: true } })
    for (const c of ['hr-a', 'hr-b']) await db().adSchedule.create({ data: { id: `s-${c}`, campaignId: c, groupId: group.id, name: c, windows: NIGHT, defaultTargetKey: 'rest', enabled: true } })
    const g = await db().adGroup.create({ data: { id: 'hr-g', campaignId: 'hr-a', name: 'G', defaultBidCents: 2, suppressedFromBidCents: 40, targetingType: 'MANUAL', status: 'ENABLED' } })
    // Held low now (2 cents, 45 before), a +20 % hour (54 now, 45 before), a plain one, a negative that never counts.
    for (const [i, t] of [{ bidCents: 2, suppressedFromBidCents: 45 }, { bidCents: 54, baseBidFromCents: 45 }, { bidCents: 90 }, { bidCents: 500, isNegative: true }].entries())
      await db().adTarget.create({ data: { id: `hr-t${i}`, adGroupId: g.id, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${i}`, status: 'ENABLED', ...t } })
    const log = (id: string, more: object) => db().advertisingActionLog.create({ data: { id, userId: 'automation:rank-defend-s-hr-a', actionType: 'ad_entity_update', entityType: 'AD_TARGET', entityId: 'hr-t0', payloadBefore: {}, payloadAfter: {}, amazonResponseStatus: 'SUCCESS', ...more } })
    await log('l1', {}); await log('l2', {}); await log('l3', { actionType: 'custom_event' }); await log('l4', { createdAt: new Date(Date.now() - 3 * 86_400_000) })
    await log('l5', { userId: 'automation:rank-defend-s-hr-b', amazonResponseStatus: 'FAILED' })
    await db().rankScheduleEvent.create({ data: { groupId: group.id, name: 'Sale', startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 3 * 86_400_000), defaultTargetKey: 'rest', enabled: true } })
    await db().rankScheduleEvent.create({ data: { groupId: group.id, name: 'Over', startsAt: new Date(Date.now() - 3 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000), defaultTargetKey: 'rest', enabled: true } })
    await db().amazonAdsDailyPerformance.create({ data: { profileId: 'p', marketplace: 'DE', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: 'EXT-hr-c', localEntityId: 'hr-c', date: new Date(new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)), currencyCode: 'EUR', impressions: 100, clicks: 10, costMicros: 12_340_000n, sales7dCents: 5000, orders7d: 2, reportedAt: new Date() } })
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('the reads of the Hourly bids page', () => {
  it('the board: normal bids, today, refusals, budget, the way in, special days', async () => {
    const b = await inside(() => reads.hourlyBoard())
    expect(b.campaigns.map((c) => c.id)).toEqual(['hr-a', 'hr-b', 'hr-c']) // no archived one, no Brands
    const a = b.campaigns[0]!, second = b.campaigns[1]!, c = b.campaigns[2]!
    expect(a.middleBidCents).toBe(45) // 45 · 45 · 90: never the 2 cents of now
    expect(a.today).toMatchObject({ changes: 2, refusedAt: null })
    expect(b.today.changes).toBe(2)
    expect(b.today.byHour.reduce((x, y) => x + y, 0)).toBe(2)
    expect(second.today.refusedAt).not.toBeNull()
    expect(second.outOfBudget).toContain('out of budget')
    expect(second.whyNoWrite).toBeTruthy()
    expect(c).toMatchObject({ spendCents: 1234, salesCents: 5000, orders: 2, middleBidCents: null })
    expect(b.events.map((e) => e.name)).toEqual(['Sale'])
    // The plans as they are stored, so the page of one plan needs no other read.
    expect(b.plans).toHaveLength(1)
    expect(Object.keys(b.plans[0]!).sort()).toEqual(['campaignIds', 'changedAt', 'defaultTargetKey', 'elsewhere', 'enabled', 'id', 'lastLook', 'marketplace', 'name', 'portfolioId', 'timezone', 'values', 'windows'])
    for (const id of b.plans[0]!.campaignIds) expect([...b.campaigns, ...b.strays].some((x) => x.id === id)).toBe(true)
  })

  it('the campaigns without a plan, and what stands beside them', async () => {
    const w = await inside(() => reads.campaignsWithoutPlan({ days: 30, limit: 10 }))
    expect(w).toMatchObject({ total: 1, more: 0, spendCents: 1234, beside: { withPlan: 2, planOff: 0, brands: 1, display: 0, archived: 1 } })
    expect(w.items.map((i) => i.id)).toEqual(['hr-c'])
    expect((await inside(() => reads.campaignsWithoutPlan({ days: 30, limit: 10, markets: ['IT'] }))).total).toBe(0)
  })

  it('what a plan touches, before it is saved', async () => {
    const t = await inside(() => reads.planTouch({ campaignIds: ['hr-a', 'hr-b', 'hr-old'] }))
    expect(t).toMatchObject({ campaigns: 3, adGroups: 1, bids: 3, markets: ['IT'], archived: 1, middleBidCents: 45 })
    expect(t.closed.some((x) => x.id === 'hr-b')).toBe(true)
    expect(t.closed.some((x) => x.id === 'hr-old')).toBe(false)
    expect((await inside(() => reads.planTouch({ campaignIds: [] }))).campaigns).toBe(0)
  })

  it('the hours are read over whole weeks, and nothing is read for no campaign', async () => {
    expect(await inside(() => reads.planHours({ campaignIds: ['hr-a'], days: 30 }))).toMatchObject({ windowDays: 28 })
    expect(await inside(() => reads.planHours({ campaignIds: [], days: 7 }))).toEqual({ windowDays: 7, daysWithData: 0, cells: [] })
  })

  it('the changes a day of an unsaved week: each low hour block moves every bid down and up', async () => {
    const w = await inside(() => reads.planWrites({ campaignIds: ['hr-a'], windows: NIGHT, defaultTargetKey: 'rest', values: {} }))
    expect(w).toMatchObject({ perDay: 8, byKind: { suppress: 28, restore: 28, placement: 0, base: 0 }, keptServing: 0 })
    const three = [...NIGHT, { days: [1], startHour: 9, endHour: 10, targetKey: 'pause' }, { days: [1], startHour: 12, endHour: 14, targetKey: 'pause' }]
    expect((await inside(() => reads.planWrites({ campaignIds: ['hr-a'], windows: three, defaultTargetKey: 'rest' }))).keptServing).toBe(2)
  })
})
