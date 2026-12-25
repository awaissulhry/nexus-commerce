/** What a change becomes, what is left out and why, and what the answers of the server mean. Nothing is sent. */
import { describe, expect, it } from 'vitest'
import type { AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { adsSwitchedOff } from '@nexus/shared/ads-places'
import { backSteps, budgetPast, heldWhy, isTest, jobsOf, planOf, shopHeldWhy, type Asked, type Kind, type Line, type Step } from './changes'
import { canStop, canTakeBack, readAnswer, sendSteps, stopWaiting, takeBack, type Post } from './send'
import { isGoingBack, lowShort } from './levels'
import { bidPlan, isProductNumber, nextBid, runPlan } from './small'

const line = (over: Partial<Line> = {}): Line => ({
  level: 'campaigns', key: 'amazon:c1', id: 'c1', channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency: 'EUR', name: 'Boots | IT | Exact', notRead: null, kind: 'sp_manual', status: 'on', shopId: '9', low: null, setBy: null,
  numbers: { spendCents: 100, salesCents: 0, acos: null, roas: null, orders: 0, clicks: 1, views: 1, cpcCents: 100, ctr: null, cvr: null, cpaCents: null, aovCents: null },
  portfolio: null, products: { count: 1, first: [] }, access: { mayWrite: 'yes', why: null },
  settings: { budgetCents: 1000, ratePct: null, rateBy: null, minBidCents: null, maxBidCents: 150, minBudgetCents: 500, maxBudgetCents: 2000, targetAcosPct: 25, places: { top: 50, rest: 0, page: 20 }, biddingType: 'down_only', bidGoal: null, bidsByItself: false, starts: null, ends: null, products: 1 },
  ...over,
})
const ebay = (over: Partial<Line> = {}) => line({ key: 'ebay:e1', id: 'e1', channel: 'EBAY', place: 'ebay-IT', kind: 'ebay_priority', ...over })
const step = (l: Line, k: Kind, a: Asked): Step => { const p = planOf(l, k, a); if (p.state !== 'change') throw new Error(`no change: ${JSON.stringify(p)}`); return p.step }

describe('may it be changed at all', () => {
  it('a market Nexus only reads is held with its own reason, also for a setting that stays in Nexus', () => {
    const l = line({ access: { mayWrite: 'read', why: 'Nexus only reads this market.' } })
    expect(planOf(l, 'budget', { budget: { mode: 'set', value: 12 } })).toEqual({ state: 'out', now: '€10.00', why: 'Nexus only reads this market.' })
    expect(heldWhy({ ...l, market: 'ES', access: { mayWrite: 'read', why: 'Reading only — writes are off for this market: writes are not enabled for the ES account (Settings → Advertising).' } })).toBe('Nexus only reads Amazon Spain')
    expect(planOf(l, 'acos', { acos: 20 }).state).toBe('out')
  })
  it('test mode is not "only read": a person may try everything', () => {
    const l = line({ access: { mayWrite: 'read', why: adsSwitchedOff('Amazon') } })
    expect([isTest(l), heldWhy(l), planOf(l, 'acos', { acos: 20 }).state]).toEqual([true, null, 'change'])
  })
  it('"no, only you" stops the engines, not the person', () => {
    expect(planOf(line({ access: { mayWrite: 'only_you', why: 'not on the list' } }), 'budget', { budget: { mode: 'set', value: 12 } }).state).toBe('change')
  })
  it('Brands and Display: what goes to Amazon is held, what stays in Nexus is free', () => {
    const l = line({ kind: 'sb' })
    expect(shopHeldWhy(l)).toMatch(/Brands/)
    expect(planOf(l, 'places', { places: { top: 10 } }).state).toBe('out')
    expect(planOf(l, 'acos', { acos: 20 }).state).toBe('change')
  })
  it('eBay is left out of what eBay does not have', () => {
    for (const k of ['places', 'type', 'portfolio', 'acos'] as const) expect(planOf(ebay(), k, { places: { top: 1 }, type: 'MANUAL', portfolio: { id: 'p', name: 'P' }, acos: 9 })).toMatchObject({ state: 'out', why: 'eBay has no such setting' })
    expect(planOf(ebay(), 'onoff', { onoff: 'sleep' })).toMatchObject({ state: 'out' })
  })
  it('Google and Meta are only read', () => expect(planOf(line({ channel: 'GOOGLE', kind: 'google' }), 'onoff', { onoff: 'pause' }).state).toBe('out'))
})

describe('budget', () => {
  it('goes with the budget it was worked out from, to the cent, and waits', () => {
    const s = step(line(), 'budget', { budget: { mode: 'incPct', value: 15 } })
    expect(s).toMatchObject({ now: '€10.00', next: '€11.50', note: 'Up to €1.50 more a day', to: 'shop' })
    expect(s.req).toEqual({ method: 'PATCH', path: '/api/advertising/campaigns/c1', body: { dailyBudget: 11.5, expectedDailyBudget: 10, stopWindow: 'person', reason: 'Ad Manager' } })
    expect(s.stops).toBeUndefined()
  })
  it('past your own limits is said, never refused here', () => {
    expect(step(line(), 'budget', { budget: { mode: 'set', value: 48 } }).past).toBe('€48.00 is over your highest budget, €20.00')
    expect(budgetPast(line(), 400)).toMatch(/under your lowest/)
    expect(budgetPast(line(), 1500)).toBeUndefined()
  })
  it('stops at the smallest budget, and the same number is no change', () => {
    expect(step(line({ settings: { ...line().settings!, budgetCents: 110, minBudgetCents: null } }), 'budget', { budget: { mode: 'decPct', value: 50 } }).next).toBe('€1.00')
    expect(planOf(line(), 'budget', { budget: { mode: 'set', value: 10 } }).state).toBe('same')
  })
  it('eBay takes it at its own address, in cents', () => {
    expect(step(ebay(), 'budget', { budget: { mode: 'set', value: 12.34 } }).req).toEqual({ method: 'POST', path: '/api/ebay-ads/campaigns/e1/budget', body: { dailyBudgetCents: 1234 } })
  })
})

describe('on, sleep, pause, archive', () => {
  it('sleep is never a pause: it lowers the bids, and goes at once', () => {
    const s = step(line(), 'onoff', { onoff: 'sleep' })
    expect(JSON.stringify(s.req.body)).not.toMatch(/PAUSED/)
    expect(s).toMatchObject({ stops: true, many: 'suppress', req: { path: '/api/advertising/budget-manager/scenario/commit', body: { changes: [{ entityType: 'campaign', entityId: 'c1', kind: 'suppress' }] } } })
  })
  it('waking up gives the old bids back; turning on a paused one turns it on', () => {
    expect(step(line({ status: 'sleeping' }), 'onoff', { onoff: 'on' }).many).toBe('restore')
    expect(step(line({ status: 'paused' }), 'onoff', { onoff: 'on' }).req.body).toMatchObject({ status: 'ENABLED', stopWindow: 'person' })
  })
  it('a stop goes at once', () => {
    expect(step(line(), 'onoff', { onoff: 'pause' })).toMatchObject({ stops: true, req: { body: { status: 'PAUSED', applyImmediately: true } } })
    expect(step(ebay(), 'onoff', { onoff: 'archive' })).toMatchObject({ next: 'Ended', stops: true, req: { path: '/api/ebay-ads/campaigns/e1/action', body: { action: 'end' } } })
  })
  it('the archive has no way back, a pause at eBay has one', () => {
    expect(backSteps([step(line(), 'onoff', { onoff: 'archive' }), step(ebay(), 'onoff', { onoff: 'archive' })])).toEqual([])
    expect(backSteps([step(ebay(), 'onoff', { onoff: 'pause' })])[0]!.req.body).toEqual({ action: 'resume' })
  })
})

describe('settings', () => {
  it('only the ticked places are sent; none ticked is no change', () => {
    expect(step(line(), 'places', { places: { top: 70, page: 20 } })).toMatchObject({ next: '70% · 0% · 20%', req: { body: { partial: true, adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 70 }] } }, back: { body: { adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 50 }] } } })
    expect(planOf(line(), 'places', { places: {} }).state).toBe('same')
  })
  it('limits: none is null, and the old ones can come back', () => {
    const s = step(line(), 'bids', { bids: { min: 0.05, max: null } })
    expect(s.next).toBe('€0.05 – none')
    expect(s.req.body).toEqual({ minBidCents: 5, maxBidCents: null })
    expect(s.back!.body).toEqual({ minBidCents: null, maxBidCents: 150 })
  })
  it('a target can be taken away', () => expect(step(line(), 'acos', { acos: null })).toMatchObject({ now: '25%', next: 'None', req: { body: { targetAcos: null } } }))
  it('budget rules: what is not touched stays', () => {
    const p = planOf(line(), 'rule', { rule: { b: false, c: true } }, { budgetRules: ['a', 'b'] })
    expect(p.state === 'change' && [p.step.now, p.step.next, p.step.req.body]).toEqual(['2 budget rules', '2 budget rules', { kind: 'budget', changes: [{ campaignId: 'c1', ruleIds: ['a', 'c'] }] }])
    expect(planOf(line(), 'rule', { rule: { a: true } }, { budgetRules: ['a'] }).state).toBe('same')
  })
  it('"Nexus may: no" gives low bids back first', () => {
    const low = line({ status: 'sleeping', low: { since: '2026-01-01T00:00:00Z', by: { kind: 'plan', name: 'Night' }, floorCents: 2 } })
    const p = planOf(low, 'may', { may: { on: false, lowFirst: true } })
    expect(p.state === 'change' && [p.first?.many, p.step.after === p.first?.id, p.step.many]).toEqual(['restore', true, 'live-off'])
    const q = planOf(low, 'may', { may: { on: false, lowFirst: false } })
    expect(q.state === 'change' && q.first).toBeUndefined()
  })
})

describe('requests', () => {
  it('what the server takes together goes in one request, the rest one by one', () => {
    const steps = ['1', '2', '3'].flatMap((id) => { const l = line({ id, key: `amazon:${id}` }); return [step(l, 'onoff', { onoff: 'sleep' }), step(l, 'budget', { budget: { mode: 'set', value: 12 } }), step(l, 'may', { may: { on: false, lowFirst: false } })] })
    const jobs = jobsOf(steps)
    expect(jobs).toHaveLength(5)
    expect(jobs.find((j) => j.req.path.endsWith('scenario/commit'))!.req.body.changes).toHaveLength(3)
    expect(jobs.find((j) => j.req.path.endsWith('bulk'))!.req.body).toEqual({ campaignIds: ['1', '2', '3'], enabled: false })
  })
})

describe('what the server said', () => {
  const s = step(line(), 'budget', { budget: { mode: 'set', value: 12 } }), job = { steps: [s], req: s.req }
  it('queued is "on its way", with the ways to stop and to take it back', () => {
    const now = Date.parse('2026-01-01T10:00:00Z')
    const [o] = readAnswer(job, 200, { ok: true, outboundQueueId: 'q1', actionLogId: 'l1', stopUntil: '2026-01-01T10:00:18Z' }, now)
    expect(o).toMatchObject({ state: 'on_its_way', queueId: 'q1', logId: 'l1', stopAt: now + 18_000 })
    expect([canStop(o!, now), canStop(o!, now + 18_000), canTakeBack(o!)]).toEqual([true, false, true])
  })
  it('an answer without a time went at once: it has no "Stop"', () => {
    for (const stopUntil of [null, undefined]) {
      const [o] = readAnswer(job, 200, { ok: true, outboundQueueId: 'q1', actionLogId: 'l1', stopUntil })
      expect([o!.state, canStop(o!), canTakeBack(o!)]).toEqual(['on_its_way', false, true])
    }
  })
  it('each of many has its own time', () => {
    const bid = (id: string) => ({ ...s, id, many: 'bids' as const, line: { ...s.line, id } }), now = Date.parse('2026-01-01T10:00:00Z')
    const out = readAnswer({ steps: [bid('a'), bid('b')], req: s.req }, 200, { ok: true, outcomes: [{ ok: true, outboundQueueId: 'q1', stopUntil: '2026-01-01T10:00:20Z' }, { ok: true, outboundQueueId: 'q2', stopUntil: null }] }, now)
    expect(out.map((o) => [o.queueId, o.stopAt])).toEqual([['q1', now + 20_000], ['q2', undefined]])
    const set = readAnswer({ steps: [bid('a')], req: s.req }, 200, { ok: true, results: [{ entityId: 'a', ok: true, outboundQueueId: 'q3', stopUntil: '2026-01-01T10:00:20Z' }] }, now)
    expect(set[0]).toMatchObject({ state: 'on_its_way', queueId: 'q3', stopAt: now + 20_000 })
  })
  it('200 with ok:false is a refusal, never "saved"', () => expect(readAnswer(job, 200, { ok: false, error: 'the market is closed' })[0]).toMatchObject({ state: 'refused', why: 'Nexus said no. The market is closed' }))
  it('past your own limits waits for you', () => expect(readAnswer(job, 409, { ok: false, needsConfirmation: { limits: [{ limit: 'max', reason: 'over your highest' }] } })[0]).toMatchObject({ state: 'waits', limits: ['over your highest'] }))
  it('a budget that moved since is refused in words', () => expect(readAnswer(job, 409, { ok: false, error: 'Changed since: now €14.00 (the screen showed €12.00). Nothing was written, so the newer value stands.' })[0]).toMatchObject({ state: 'refused', why: 'Somebody changed it meanwhile. It is €14.00 now, and that stays' }))
  it('a limit of the server is said in money, without its field and its id', () => expect(readAnswer(job, 409, { ok: false, needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: 'bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on fxc00036)' }] } })[0]).toMatchObject({ state: 'waits', why: '€9.35 is over your highest bid, €1.90' }))
  it('no answer is not "refused"', () => expect(readAnswer(job, 502, {})[0]!.state).toBe('failed'))
  it('a sleep that moved nothing says so', () => {
    const z = step(line(), 'onoff', { onoff: 'sleep' })
    expect(readAnswer({ steps: [z], req: z.req }, 200, { ok: true, results: [{ entityId: 'c1', ok: true, detail: '0 entities floored' }] })[0]!.state).toBe('nothing')
    expect(readAnswer({ steps: [z], req: z.req }, 200, { ok: true, results: [] })[0]!.state).toBe('failed')
  })
})

describe('sending', () => {
  const answers = (f: (r: { method: string; path: string; body?: Record<string, unknown> }) => { status: number; body: Record<string, unknown> }) => { const seen: Array<{ method: string; path: string; body?: Record<string, unknown> }> = []; const send: Post = async (r) => { seen.push(r); return f(r) as never }; return { seen, send } }
  it('a step that waits for another is not sent when that one failed', async () => {
    const low = line({ status: 'sleeping', low: { since: '', by: { kind: 'plan', name: null }, floorCents: 2 } })
    const p = planOf(low, 'may', { may: { on: false, lowFirst: true } }); if (p.state !== 'change') throw new Error('?')
    const { seen, send } = answers((r) => (r.path.endsWith('commit') ? { status: 200, body: { results: [{ entityId: 'c1', ok: false, error: 'the shop is closed' }] } } : { status: 200, body: { ok: true } }))
    const out = await sendSteps([p.first!, p.step], { send })
    expect(seen).toHaveLength(1)
    expect(out.map((o) => o.state)).toEqual(['refused', 'refused'])
    expect(out[1]!.why).toMatch(/The shop is closed/)
  })
  it('"Send anyway" is said to the server', async () => {
    const { seen, send } = answers(() => ({ status: 200, body: { ok: true } }))
    await sendSteps([step(line(), 'budget', { budget: { mode: 'set', value: 99 } })], { send, over: true })
    expect(seen[0]!.body).toMatchObject({ confirmOwnLimits: true })
  })
  it('stops what waits; what has left stays on its way and says so', async () => {
    const { seen, send } = answers((r) => (r.path.endsWith('q1') ? { status: 200, body: { ok: true } } : { status: 409, body: { ok: false, alreadySent: true, reason: 'Already sent: Amazon has it.' } }))
    const s = step(line(), 'budget', { budget: { mode: 'set', value: 12 } })
    const stopAt = Date.now() + 9000, out = await stopWaiting([{ step: s, state: 'on_its_way', queueId: 'q1', stopAt }, { step: s, state: 'on_its_way', queueId: 'q2', stopAt }, { step: s, state: 'refused' }, { step: s, state: 'on_its_way', queueId: 'q3' }], send)
    expect(out.map((o) => o.state)).toEqual(['stopped', 'on_its_way', 'refused', 'on_its_way'])
    expect([out[1]!.why, canStop(out[1]!)]).toEqual(['Already sent: Amazon has it', false])
    expect(seen.map((r) => r.path.split('/').at(-1))).toEqual(['q1', 'q2'])
  })
  it('takes back by the change log, or writes the old value again', async () => {
    const { seen, send } = answers(() => ({ status: 200, body: { ok: true } }))
    const out = await takeBack([{ step: step(line(), 'budget', { budget: { mode: 'set', value: 12 } }), state: 'on_its_way', logId: 'l1' }, { step: step(line(), 'acos', { acos: 18 }), state: 'saved' }], send)
    expect(out.map((o) => o.state)).toEqual(['back', 'back'])
    expect(seen.map((r) => [r.path, r.body?.targetAcos]).sort()).toEqual([['/api/advertising/campaigns/c1/automation', 0.25], ['/api/advertising/changes/l1/undo', undefined]])
  })
})

describe('what lies under a campaign', () => {
  const keyword = (over: Partial<AdsManagerKeywordLine> = {}): AdsManagerKeywordLine => ({
    level: 'keywords', key: 'amazon:k1', id: 'k1', channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency: 'EUR', name: 'red boots', notRead: null, kind: 'sp_manual', status: 'on', campaignStatus: 'on', low: null, setBy: null, numbers: line().numbers,
    access: { mayWrite: 'yes', why: null }, campaign: { id: 'c1', name: 'Boots' }, group: { id: 'g1', name: 'Main' }, match: 'exact', bid: { bidCents: 35 }, keptOff: null, targetAcosPct: null, ...over,
  })
  it('a bid that is held low: the normal one is changed, and it is said so', () => {
    const p = bidPlan(keyword({ bid: { bidCents: 35, lowNowCents: 2 } }), 40)
    expect(p.state === 'change' && [p.step.now, p.step.next, p.step.note]).toEqual(['€0.35', '€0.40', 'Held low now (€0.02). Your new bid waits, and comes when the stop ends'])
  })
  it('up, down and set, never under what a shop takes', () => expect([nextBid(35, 'up', 10, 'EUR'), nextBid(35, 'down', 99, 'EUR'), nextBid(35, 'set', 0.47, 'EUR')]).toEqual([39, 2, 47]))
  it('a bid past the limits of its campaign is asked before it is sent', () => {
    const at = (cents: number, bidLimits?: { minBidCents: number | null; maxBidCents: number | null }) => { const p = bidPlan(keyword({ bidLimits }), cents); return p.state === 'change' ? p.step.past : p.state }
    const own = { minBidCents: 10, maxBidCents: 190 }
    expect([at(935, own), at(5, own), at(190, own), at(935), at(935, { minBidCents: 10, maxBidCents: null })]).toEqual(['€9.35 is over your highest bid, €1.90', '€0.05 is under your lowest bid, €0.10', undefined, undefined, undefined])
  })
  it('many bids are one request; the answer names each one, also the ones that wait for the person', () => {
    const steps = ['k1', 'k2', 'k3'].map((id) => { const p = bidPlan(keyword({ id, key: `amazon:${id}` }), 50); if (p.state !== 'change') throw new Error('?'); return p.step })
    const [job, ...rest] = jobsOf(steps)
    expect([rest.length, (job!.req.body.entries as unknown[]).length]).toEqual([0, 3])
    const out = readAnswer(job!, 200, { ok: true, outcomes: [{ ok: true, outboundQueueId: 'q1', actionLogId: 'l1' }, { ok: false, error: 'bid_below_floor_5_cents' }], needsConfirmation: [{ adTargetId: 'k2', limits: [{ reason: 'over your highest bid' }] }] })
    expect(out.map((o) => o.state)).toEqual(['on_its_way', 'waits', 'refused'])
    expect(out[2]!.why).toBe('The lowest bid Nexus takes is €0.05')
  })
  it('a bid set while a stop holds it low is kept, not on its way, and says when the shop gets it: for one and for many', () => {
    const at = (bid: number) => { const p = bidPlan(keyword({ bid: { bidCents: 35, lowNowCents: 2 } }), bid); if (p.state !== 'change') throw new Error('no change'); return p.step }
    const kept = { ok: true, outboundQueueId: null, actionLogId: 'l1', keptForAfterStop: { bidCents: 40, nowCents: 2 } }, [job] = jobsOf([at(40)])
    expect(readAnswer(job!, 200, { ok: true, outcomes: [kept] })[0]).toMatchObject({ state: 'saved', logId: 'l1', why: 'It waits: the shop gets it when the stop ends' })
    expect(readAnswer(job!, 200, kept)[0]).toMatchObject({ state: 'saved', logId: 'l1', why: 'It waits: the shop gets it when the stop ends' })
  })
  it('a keyword a person keeps off is not turned on with many others', () => {
    const kept = keyword({ status: 'paused', keptOff: { since: '', until: null, why: null } })
    expect(runPlan(kept, 'on').state).toBe('out')
    const p = runPlan(kept, 'on', { release: true })
    expect(p.state === 'change' && p.step.req.body).toMatchObject({ status: 'ENABLED', releaseKeptPaused: true })
  })
  it('eBay keywords go to their campaign, those of one campaign together', () => {
    const steps = ['a', 'b'].map((id) => { const p = runPlan(keyword({ id, key: `ebay:${id}`, channel: 'EBAY', kind: 'ebay_priority' }), 'pause'); if (p.state !== 'change') throw new Error('?'); return p.step })
    expect(jobsOf(steps)).toHaveLength(1)
    expect(jobsOf(steps)[0]!.req.body).toEqual({ updates: [{ keywordId: 'a', status: 'PAUSED' }, { keywordId: 'b', status: 'PAUSED' }] })
  })
})

describe('the end of a stop', () => {
  it('a stop that is over says that the old bids are coming back', () => {
    expect([lowShort({}), lowShort({ goingBack: true }), isGoingBack(null)]).toEqual(['Bids very low', 'Old bids are coming back', false])
  })
})

describe('a search that is a product number', () => {
  it('is known as a product, so it goes to Amazon as one and not as a word', () => {
    expect(['b0fxl87mvs', 'B0ABCDEF12', '123456789X'].map(isProductNumber)).toEqual([true, true, true])
    expect(['black jacket', 'b0', 'b0fxl87mvs jacket', '1234567890123'].map(isProductNumber)).toEqual([false, false, false, false])
  })
})
