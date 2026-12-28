/** Raise, start, sleep, pause, archive: which campaign gets which write, and what waits for a "Stop". */
import { describe, expect, it } from 'vitest'
import type { AdsStartCampaign, AdsStartDetail } from '@nexus/shared/ads-makers'
import { EBAY_TEST_ONLY } from '@nexus/shared/ads-makers'
import { jobsOf } from '../../campaigns/_manager/changes'
import { backStepsOf, backWhy, goSteps, loose, madeFrom } from './after'

const camp = (id: string, o: Partial<AdsStartCampaign> = {}): AdsStartCampaign => ({ id, name: `Alfa ${id}`, shopId: `A${id}`, status: 'ENABLED', low: false, plannedBidCents: null, bidNowCents: null, dailyBudgetCents: 500, why: null, ...o })
const amazon = { channel: 'amazon' as const, currency: 'EUR' }, ebay = { channel: 'ebay' as const, currency: 'EUR' }
const low = camp('1', { low: true }), full = camp('2'), paused = camp('3', { status: 'PAUSED' }), gone = camp('4', { status: 'ARCHIVED', low: true }), never = camp('5', { shopId: null, low: true })
const all = [low, full, paused, gone, never]

describe('raise the bids', () => {
  it('gives the bids back to the low ones in one request that can be stopped, starts the paused ones, leaves the others', () => {
    const steps = goSteps(amazon, all)
    expect(steps.map((s) => [s.line.id, s.next])).toEqual([['1', 'Your bids come back'], ['3', 'On']])
    const jobs = jobsOf(goSteps(amazon, [low, camp('9', { low: true })]))
    expect(jobs).toHaveLength(1); expect(jobs[0]!.req.body).toMatchObject({ stopWindow: 'person', changes: [{ entityId: '1', kind: 'restore' }, { entityId: '9', kind: 'restore' }] })
    expect(steps[1]!.req).toMatchObject({ method: 'PATCH', path: '/api/advertising/campaigns/3', body: { status: 'ENABLED', stopWindow: 'person' } }); expect(steps.some((s) => s.stops)).toBe(false)
  })
  it('eBay: only what is paused', () => { expect(goSteps(ebay, [full, camp('6', { status: 'SYSTEM_PAUSED' })]).map((s) => s.req.body)).toEqual([{ action: 'resume' }]) })
})
describe('take it back', () => {
  it('sleep lowers what runs, and never pauses; a stop goes at once', () => {
    const steps = backStepsOf(amazon, all, 'sleep')
    expect(steps.map((s) => s.line.id)).toEqual(['2']); expect(steps[0]).toMatchObject({ stops: true, many: 'suppress' }); expect(steps[0]!.req.body).not.toMatchObject({ stopWindow: 'person' }); expect(JSON.stringify(steps)).not.toMatch(/PAUSED|ARCHIVED/)
  })
  it('pause and archive reach what is there, and nothing that is gone or never arrived', () => {
    expect(backStepsOf(amazon, all, 'pause').map((s) => s.line.id)).toEqual(['1', '2']); expect(backStepsOf(amazon, all, 'archive').map((s) => [s.line.id, s.req.body.status])).toEqual([['1', 'ARCHIVED'], ['2', 'ARCHIVED'], ['3', 'ARCHIVED']])
    expect(backStepsOf(ebay, [full], 'archive')[0]!.req.body).toEqual({ action: 'end' })
  })
  it('says why a way is closed', () => {
    expect(backWhy(ebay, [full], 'sleep')).toMatch(/eBay/); expect(backWhy(amazon, [low], 'sleep')).toMatch(/very low already/); expect(backWhy(amazon, [paused], 'pause')).toMatch(/paused already/); expect(backWhy(amazon, [gone, never], 'archive')).toMatch(/None/); expect(backWhy(amazon, [full], 'sleep')).toBeNull()
  })
})
it('a start of before reads as a fresh one, with what went wrong beside its campaign', () => {
  const d = { id: 's', maker: 'quick', channel: 'amazon', name: 'Alfa', startAt: 'low', dailyBudgetCents: 900, currency: 'EUR', parts: [], problems: ['Alfa 2: Keyword x: not allowed', 'Last day: busy'], campaigns: [low, full, camp('5', { shopId: null, why: 'Name is used' }), gone] } as unknown as AdsStartDetail
  const m = madeFrom(d)
  expect(m.lines.map((l) => [l.state, l.says])).toEqual([['arrived', ''], ['part', 'Keyword x: not allowed'], ['refused', 'Name is used'], ['arrived', 'Archived since']]); expect(m.ids).toEqual(['1', '2']); expect(loose(d)).toEqual(['Last day: busy'])
  // eBay in test mode: it was made and stands in Nexus, so nobody is asked to repair it and build it again.
  expect(madeFrom({ ...d, channel: 'ebay', problems: [], campaigns: [camp('6', { shopId: null, why: EBAY_TEST_ONLY })] } as unknown as AdsStartDetail).lines).toMatchObject([{ state: 'kept', says: EBAY_TEST_ONLY }])
})
