/** What a change becomes, what is left out and why, and what the answers of the server mean. Nothing is sent. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { marketLimitsRefusal } from '@nexus/shared/ads-market-limits'
import { adsSwitchedOff } from '@nexus/shared/ads-places'
import { backSteps, budgetPast, heldWhy, isTest, jobsOf, nowWords, planOf, shopHeldWhy, type Asked, type Kind, type Line, type Step } from './changes'
import { serverWords } from '../../_shared/serverWords'
import { HELD } from '../../_parts/stopTime'
import { setSendAnywayAsker, type SendAnywayAsk } from '../../_shared/sendAnyway'
import { bundlesOf, canStop, canTakeBack, readAnswer, sendSteps, stopWaiting, takeBack, type Outcome, type Post } from './send'
import { isGoingBack, lowShort, refusedLow, refusedSays } from './levels'
import { outsideShop } from './lowest'
import { goesSays } from './wait'
import { bidPlan, bidsWait, isProductNumber, nextBid, runPlan } from './small'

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
  it('a Brands campaign that Nexus paused at the month limit: it can be turned on here, for the rest of the month; nothing else of it can be changed', () => {
    const l = line({ kind: 'sb', status: 'paused', limitPause: { since: '2026-12-29T09:00:00Z', backOn: '2027-01-01' } }), on = step(l, 'onoff', { onoff: 'on' })
    expect([on.now, on.next, on.to, on.req]).toEqual(['Paused by Nexus until 1 Jan', 'On for the rest of the month', 'shop', { method: 'POST', path: '/api/advertising/money-pages/month/bring-back', body: { campaignIds: ['c1'] } }])
    // It goes at once, and the window says so before the press too.
    expect([on.atOnce, goesSays([on])]).toEqual([true, 'It goes at once.']); expect(nowWords({ ...l, limitPause: { ...l.limitPause!, coming: true } }, 'onoff')).toBe('Nexus brings it back')
    expect([planOf(l, 'onoff', { onoff: 'archive' }).state, planOf(l, 'budget', { budget: { mode: 'set', value: 5 } as never }).state, planOf(line({ kind: 'sb', status: 'paused' }), 'onoff', { onoff: 'on' }).state]).toEqual(['out', 'out', 'out'])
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
  afterEach(() => { vi.unstubAllGlobals() })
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
  const net = (answer: (url: string, body: any) => { status: number; body: unknown } | Error) => {
    const seen: Array<{ url: string; body: any }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { const at = new URL(url, 'http://x').pathname, body = init?.body ? JSON.parse(String(init.body)) : undefined; seen.push({ url: at, body }); const r = answer(at, body); if (r instanceof Error) throw r; return new Response(JSON.stringify(r.body), { status: r.status }) }))
    return seen
  }
  const to = (id: string, value = 12) => step(line({ id, key: `amazon:${id}` }), 'budget', { budget: { mode: 'set', value } }), UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4/
  const until = () => new Date(Date.now() + 20_000).toISOString()
  it('one change is one press on its own route; many go together as one press, with one time for all', async () => {
    const seen = net((url, b) => ({ status: 200, body: url.endsWith('/press') ? { answers: b.requests.map((_: unknown, i: number) => (i === 1 ? { status: 409, body: { ok: false, error: 'the shop is closed' } } : { status: 200, body: { ok: true, outboundQueueId: `q${i}` } })), pressId: b.pressId, stopUntil: until() } : { ok: true, outboundQueueId: 'q', pressId: b.pressId, stopUntil: until() } }))
    const began: string[][] = [], one = await sendSteps([to('a')], { began: (ids) => began.push(ids) })
    expect([seen[0]!.url, seen[0]!.body.stopWindow, seen[0]!.body.pressId]).toEqual(['/api/advertising/campaigns/a', 'person', expect.stringMatching(UUID)])
    expect(one[0]).toMatchObject({ state: 'on_its_way', pressId: seen[0]!.body.pressId }); expect(canStop(one[0]!)).toBe(true); expect(began[0]).toEqual([seen[0]!.body.pressId])
    const many = await sendSteps([to('a'), to('b'), to('c')])
    expect(seen).toHaveLength(2)
    expect([seen[1]!.url, seen[1]!.body.requests.map((r: { path: string }) => r.path.split('/').at(-1))]).toEqual(['/api/advertising/press', ['a', 'b', 'c']])
    expect(many.map((o) => [o.state, o.pressId === seen[1]!.body.pressId])).toEqual([['on_its_way', true], ['refused', false], ['on_its_way', true]])
    expect(new Set(many.flatMap((o) => o.stopAt ?? [])).size).toBe(1)
  })
  it('a stop, eBay and what stays in Nexus are no part of the press: they go beside it', async () => {
    const seen = net((_, b) => ({ status: 200, body: { ok: true, ...(b?.requests ? { answers: b.requests.map(() => ({ status: 200, body: { ok: true } })) } : {}) } }))
    await sendSteps([to('a'), to('b'), step(line({ id: 'p', key: 'amazon:p' }), 'onoff', { onoff: 'pause' }), step(line({ id: 'n', key: 'amazon:n' }), 'acos', { acos: 31 })])
    expect(seen.map((r) => r.url.split('/').at(-1)).sort()).toEqual(['automation', 'p', 'press'])
    expect(seen.find((r) => r.url.endsWith('/p'))!.body).toMatchObject({ applyImmediately: true }); expect(seen.find((r) => r.url.endsWith('/p'))!.body.pressId).toBeUndefined()
  })
  it('1,500 bids are one request and one press', () => {
    const steps = Array.from({ length: 1500 }, (_, i) => ({ ...to('a'), id: `b${i}`, many: 'bids' as const, req: { method: 'POST' as const, path: '/api/advertising/ad-targets/bulk-bid', body: { entries: [{ adTargetId: `t${i}`, bidCents: 30 }], ...HELD } } }))
    const all = bundlesOf(jobsOf(steps)); expect([all.length, all[0]!.jobs.length, (all[0]!.jobs[0]!.req.body.entries as unknown[]).length]).toEqual([1, 1, 1500])
    expect(bundlesOf(jobsOf(Array.from({ length: 501 }, (_, i) => to(`c${i}`)))).map((b) => b.jobs.length)).toEqual([500, 1])
  })
  it('a lost answer: the same press is asked for again, and the page shows what Nexus says of it; nothing is sent twice', async () => {
    let n = 0; const seen = net((_, b) => (n++ ? { status: 409, body: { ok: false, error: 'press_id_used', press: { pressId: b.pressId, open: false, stopped: false, lines: 2, stopUntil: until() } } } : new TypeError('Failed to fetch')))
    const out = await sendSteps([to('a'), to('b'), to('c')])
    expect([seen.length, seen[0]!.body.pressId === seen[1]!.body.pressId]).toEqual([2, true])
    expect(out.map((o) => [o.state, canStop(o)])).toEqual(Array(3).fill(['on_its_way', true])); expect(out[0]!.why).toBe('Nexus got it the first time. Nothing was sent twice. 2 of the 3 are there: look at the list after it')
    n = 0; net(() => (n++ ? { status: 409, body: { error: 'press_id_used', press: { open: false, stopped: true, lines: 0, stopUntil: null } } } : new TypeError('Failed to fetch')))
    expect((await sendSteps([to('a')])).map((o) => o.state)).toEqual(['stopped'])
    net(() => new TypeError('Failed to fetch')); expect((await sendSteps([to('a'), to('b')])).map((o) => o.state)).toEqual(['failed', 'failed'])
  })
  it('stopped while it was still being sent: what was queued and what was not are both "stopped"; a line that was refused says so', async () => {
    net((_, b) => ({ status: 200, body: { answers: [{ status: 200, body: { ok: true, outboundQueueId: 'q', stopUntil: null } }, { status: 409, body: { ok: false, error: 'the shop is closed' } }, { status: 200, body: { ok: false, error: 'not sent: this was stopped while it was still being sent' } }, { status: 409, body: { ok: false, error: 'press_stopped' } }], pressId: b.pressId, stopped: true, stoppedBy: 'person', stopUntil: null } }))
    expect((await sendSteps([to('a'), to('b'), to('c'), to('d')])).map((o) => o.state)).toEqual(['stopped', 'refused', 'stopped', 'stopped'])
    net((_, b) => ({ status: 409, body: { ok: false, error: 'press_stopped', message: 'You stopped this before it was sent, so nothing was changed.', pressId: b.pressId, stopped: true, stoppedBy: 'person', stopUntil: null } }))
    expect((await sendSteps([to('a'), to('b')])).map((o) => [o.state, o.why])).toEqual(Array(2).fill(['stopped', 'Stopped. Nothing was sent']))
    // Nobody pressed "Stop": the words may not say that the person did.
    net((_, b) => ({ status: 200, body: { answers: b.requests.map(() => ({ status: 200, body: { ok: true, outboundQueueId: 'q' } })), pressId: b.pressId, stopped: true, stoppedBy: 'nexus', stoppedWhy: 'not sent: Nexus heard nothing of this for minutes while it was being sent, so Nexus stopped it. Send it again', stopUntil: null } }))
    expect((await sendSteps([to('a'), to('b')]))[0]).toMatchObject({ state: 'stopped', why: expect.stringMatching(/^Nexus stopped it: it heard nothing of this for minutes/) })
  })
  it('what the server adds to a press stands beside each change that is sent', async () => {
    net((_, b) => ({ status: 200, body: { answers: [{ status: 200, body: { ok: true, outboundQueueId: 'q', stopUntil: null } }, { status: 409, body: { ok: false, error: 'the shop is closed' } }], pressId: b.pressId, stopped: false, stopUntil: null, note: 'It is sent. Look at both budgets.' } }))
    expect((await sendSteps([to('a'), to('b')])).map((o) => [o.state, o.why, canStop(o)])).toEqual([['on_its_way', 'It is sent. Look at both budgets', false], ['refused', 'Nexus said no. The shop is closed', false]])
  })
  it('one "Stop" for the press, however many changes it has: all of them, or none and why', async () => {
    const stopAt = Date.now() + 9000, went = ['q1', 'q2'].map((queueId): Outcome => ({ step: to(queueId), state: 'on_its_way', queueId, pressId: 'P', stopAt })), rest: Outcome[] = [{ step: to('x'), state: 'refused' }, { step: to('y'), state: 'on_its_way', queueId: 'q3' }]
    const seen = net(() => ({ status: 200, body: { ok: true, count: 2 } }))
    expect((await stopWaiting([...went, ...rest])).map((o) => o.state)).toEqual(['stopped', 'stopped', 'refused', 'on_its_way'])
    expect(seen).toEqual([{ url: '/api/advertising/mutations/stop', body: { pressId: 'P' } }])
    net(() => ({ status: 409, body: { ok: false, error: 'one_has_left', tooLate: [{ outboundQueueId: 'q1', alreadySent: true, reason: 'Already sent: Amazon has it.' }] } }))
    const late = await stopWaiting(went)
    expect(late.map((o) => [o.state, canStop(o), o.why])).toEqual([['on_its_way', false, 'Already sent: Amazon has it'], ['on_its_way', false, 'Not stopped: another one left first']])
    net(() => new TypeError('Failed to fetch')); expect((await stopWaiting(went)).map((o) => canStop(o))).toEqual([true, true]) // nothing was decided: once more
  })
  it('takes back by the change log, or writes the old value again', async () => {
    const { seen, send } = answers(() => ({ status: 200, body: { ok: true } }))
    const out = await takeBack([{ step: step(line(), 'budget', { budget: { mode: 'set', value: 12 } }), state: 'on_its_way', logId: 'l1' }, { step: step(line(), 'acos', { acos: 18 }), state: 'saved' }], send)
    expect(out.map((o) => o.state)).toEqual(['back', 'back'])
    expect(seen.map((r) => [r.path, r.body?.targetAcos]).sort()).toEqual([['/api/advertising/campaigns/c1/automation', 0.25], ['/api/advertising/changes/l1/undo', undefined]])
  })
  it('🔴 nothing goes past a limit without a question: an old value that is written again waits for the yes too, in one question with the others', async () => {
    const seen: SendAnywayAsk[] = [], bid = (id: string, next: number) => ({ ...step(line(), 'acos', { acos: 18 }), id, next: String(next) }), went: Outcome[] = [{ step: step(line(), 'budget', { budget: { mode: 'set', value: 12 } }), state: 'on_its_way', logId: 'l1' }, { step: bid('own', 18), state: 'saved' }]
    const limits = [{ limit: 'entity_bounds', reason: 'bid 142¢ exceeds the 70¢ ceiling (Campaign.maxBidCents on c)' }], shop = () => answers((r) => (r.body?.confirmOwnLimits ? { status: 200, body: { ok: true, reversed: 1 } } : { status: 409, body: { ok: false, reason: `This goes past your bid or budget limit: ${limits[0]!.reason}. It is your own limit, so you can send it anyway.`, needsConfirmation: { limits, ...(r.path.endsWith('/undo') ? { changes: 1, currency: 'EUR' } : {}) } } }))
    setSendAnywayAsker(async (a) => { seen.push(a); return true }); const yes = shop(), out = await takeBack(went, yes.send)
    expect(seen.map((a) => [a.changes, a.back, a.limits.length])).toEqual([[2, { currency: 'EUR' }, 1]]); expect(out.map((o) => o.state)).toEqual(['back', 'back']); expect(yes.seen.map((r) => !!r.body?.confirmOwnLimits)).toEqual([false, false, true, true])
    setSendAnywayAsker(async () => false); const no = shop(); expect((await takeBack(went, no.send)).map((o) => [o.state, o.why])).toEqual([['on_its_way', 'Not taken back: €1.42 is over your highest bid, €0.70'], ['saved', 'Not taken back: €1.42 is over your highest bid, €0.70']]); expect(no.seen).toHaveLength(2); setSendAnywayAsker(null)
  })
  it('🔴 a way back that did not work is never "taken back": the line says why, and can be pressed again', async () => {
    const went: Outcome[] = [{ step: step(line(), 'budget', { budget: { mode: 'set', value: 12 } }), state: 'on_its_way', logId: 'l1' }], back = async (status: number, body: Record<string, unknown>) => (await takeBack(went, answers(() => ({ status, body })).send))[0]!
    const no = [await back(500, { error: 'Internal server error' }), await back(409, { ok: false, reversed: 0, reason: 'That change no longer exists.' }), await back(200, { ok: true, reversed: 0, expired: true, reason: 'This change set is older than the 24-hour undo window. More words.' }), await back(200, { ok: true, reversed: 0, skipped: 1, details: [{ outcome: 'SKIPPED', reason: 'Changed since: now 45¢ (the screen showed 40¢)' }] })]
    expect(no.map((o) => [o.state, !!o.why, canTakeBack(o)])).toEqual(no.map(() => ['on_its_way', true, true])); expect(no[2]!.why).toBe('Not taken back: It is too late: this can go back for 24 hours')
    const lost: Post = async () => { throw new TypeError('Failed to fetch') }
    expect((await takeBack(went, lost))[0]).toMatchObject({ state: 'on_its_way', why: 'Not taken back: no answer from Nexus. Look at it again' })
    expect(await back(200, { ok: true, reversed: 1 })).toMatchObject({ state: 'back', why: undefined })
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
  it('🔴 an own bid as low as a stop\'s, while the stop is on: a new one waits too, and it is said before the press; a lower one goes now', () => {
    const at = (bid: AdsManagerKeywordLine['bid'], cents: number) => { const p = bidPlan(keyword({ bid }), cents); return p.state === 'change' ? p.step.note : p.state }
    expect(at({ bidCents: 2, waits: true }, 45)).toBe('A stop is on. Your new bid waits, and comes when it ends'); expect(at({ bidCents: 40, waits: true }, 30)).toBe('−€0.10 for a click'); expect(at({ bidCents: 2 }, 45)).toBe('+€0.43 for a click')
    expect([[{ bidCents: 35, lowNowCents: 2 }], [{ bidCents: 2, waits: true as const }, { bidCents: 35, lowNowCents: 2 }], [{ bidCents: 2 }]].map((bids) => bidsWait(bids.map((bid) => keyword({ bid }))))).toEqual([
      '1 bid is held very low now', '2 new bids wait for the end of a stop', null])
  })
  it('up, down and set, never under what a shop takes', () => expect([nextBid(35, 'up', 10, 'EUR'), nextBid(35, 'down', 99, 'EUR'), nextBid(35, 'set', 0.47, 'EUR')]).toEqual([39, 2, 47]))
  it('a number under what the shop takes is said at its field, in the words of the server', () => {
    const at = { channel: 'AMAZON', market: 'IT', currency: 'EUR', kind: 'sp_manual' }
    expect([outsideShop(at, 'budget', 50), outsideShop(at, 'budget', 100), outsideShop(at, 'bid', 1), outsideShop({ ...at, channel: 'EBAY' }, 'budget', 50)]).toEqual(['€0.50 is under Amazon’s lowest budget, €1.00', null, '€0.01 is under Amazon’s lowest bid, €0.02', null])
    expect(outsideShop(at, 'budget', 50)).toBe(serverWords(marketLimitsRefusal({ market: 'IT', field: 'dailyBudget', valueMinor: 50 })))
    expect([outsideShop({ ...at, market: 'SE' }, 'budget', 50), outsideShop({ ...at, kind: 'sb' }, 'budget', 50)]).toEqual([null, null])
  })
  it('a number over what Amazon takes is said too, and such a bid is never sent, for one and for many', () => {
    const at = { channel: 'AMAZON', market: 'IT', currency: 'EUR', kind: 'sp_manual' }
    expect([outsideShop(at, 'bid', 100_000), outsideShop(at, 'bid', 99_999_999_900), outsideShop({ ...at, market: 'SE' }, 'bid', 99_999_999_900), outsideShop({ ...at, channel: 'EBAY' }, 'bid', 100_001)]).toEqual([null, '€999,999,999.00 is over Amazon’s highest bid, €1,000.00', null, null])
    expect(outsideShop(at, 'bid', 100_001)).toBe(serverWords(marketLimitsRefusal({ market: 'IT', field: 'bid', valueMinor: 100_001 })))
    expect(outsideShop(at, 'budget', 100_000_100)).toBe(serverWords(marketLimitsRefusal({ market: 'IT', field: 'dailyBudget', valueMinor: 100_000_100 })))
    expect(bidPlan(keyword(), 100_001)).toEqual({ state: 'out', now: '€0.35', why: '€1,000.01 is over Amazon’s highest bid, €1,000.00' })
    expect(bidPlan(keyword(), 100_000).state).toBe('change')
  })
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
  it('a bid that an hour had in force already is the normal bid now, not on its way: for one, for many, and without the right to see money', () => {
    const at = (bid: number) => { const p = bidPlan(keyword({ bid: { bidCents: 50 } }), bid); if (p.state !== 'change') throw new Error('no change'); return p.step }
    const normal = { ok: true, outboundQueueId: null, actionLogId: 'l1', becameNormal: { bidCents: 60, wasCents: 50 } }, [job] = jobsOf([at(60)]), is = { state: 'saved', logId: 'l1', why: 'Your normal bid is €0.60 now' }
    expect(readAnswer(job!, 200, { ok: true, outcomes: [normal] })[0]).toMatchObject(is); expect(readAnswer(job!, 200, normal)[0]).toMatchObject(is); expect(readAnswer(job!, 200, { ok: true, results: [{ entityId: at(60).line.id, ...normal }] })[0]).toMatchObject(is)
    // Somebody else was quicker with the same number: nothing changed, and it says who.
    const so = { ok: true, error: 'no_changes', outboundQueueId: null, actionLogId: null, alreadyNormal: { bidCents: 60, by: 'Lee' } }, says = { state: 'nothing', why: 'It is €0.60 already, set by Lee' }
    expect(readAnswer(job!, 200, { ok: true, outcomes: [so] })[0]).toMatchObject(says); expect(readAnswer(job!, 200, so)[0]).toMatchObject(says); expect(readAnswer(job!, 200, { ok: true, outcomes: [{ ...so, alreadyNormal: { by: null } }] })[0]).toMatchObject({ why: 'It is like this already' })
    expect(readAnswer(job!, 200, { ok: true, outcomes: [{ ...normal, becameNormal: {} }] })[0]).toMatchObject({ ...is, why: 'It is your normal bid now' })
  })
  it('🔴 "Stop" means nothing of the press: a bid that Nexus had only saved is stopped with the one that waited; without that word of the server it stands', async () => {
    const at = (id: string): Outcome => { const p = bidPlan(keyword({ id, key: id, bid: { bidCents: 50 } }), 60); if (p.state !== 'change') throw new Error('no change'); return { step: p.step, state: 'saved', logId: `log-${id}`, why: 'Your normal bid is €0.60 now' } }
    const waits: Outcome = { ...at('b'), state: 'on_its_way', why: undefined, queueId: 'q1', pressId: 'press-1', stopAt: Date.now() + 15_000 }, answer = (body: object) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, stopped: ['q1'], count: 1, ...body }), { status: 200, headers: { 'content-type': 'application/json' } })))
    answer({ tookBack: ['log-a'] }); expect((await stopWaiting([at('a'), waits])).map((o) => [o.state, o.why])).toEqual([['stopped', undefined], ['stopped', undefined]])
    answer({}); expect((await stopWaiting([at('a'), waits])).map((o) => o.state)).toEqual(['saved', 'stopped']); vi.unstubAllGlobals()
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
  it('🔴 Amazon refuses the old bid: it does not come back by itself, and a new one goes at once', () => {
    const low = { since: '', by: { kind: 'nobody' as const, name: null }, floorCents: 2 }, bid = { bidCents: 70, lowNowCents: 2 }, k = (over: object) => ({ level: 'keywords', key: 'amazon:t', id: 't', channel: 'AMAZON', market: 'IT', currency: 'EUR', name: 'boots', status: 'sleeping', campaign: { id: 'c', name: 'C' }, group: { id: 'g', name: 'G' }, access: { mayWrite: 'yes', why: null }, bid, low, ...over }) as unknown as AdsManagerKeywordLine
    const no = k({ low: { ...low, refused: 'Bid is over the budget.' } }), note = (l: AdsManagerKeywordLine) => { const p = bidPlan(l, 40); return p.state === 'change' ? p.step.note : p }
    expect([refusedLow(no.low), refusedLow(k({}).low), refusedLow(null)]).toEqual(['Bid is over the budget.', null, null]); expect(refusedSays('Bid is over the budget.', 'sp_manual')).toBe('The stop is over, but Amazon refuses the old bid: “Bid is over the budget”. It stays low until you set a bid that Amazon takes'); expect(refusedSays('No', 'sd')).toMatch(/until you set another bid at Amazon$/)
    expect(note(k({}))).toMatch(/Your new bid waits, and comes when the stop ends/); expect(note(no)).toBe('Low now (€0.02), and no stop is on: your new bid goes at once'); expect([bidsWait([k({})]), bidsWait([no])]).toEqual(['1 bid is held very low now', null])
  })
})

describe('a search that is a product number', () => {
  it('is known as a product, so it goes to Amazon as one and not as a word', () => {
    expect(['b0fxl87mvs', 'B0ABCDEF12', '123456789X'].map(isProductNumber)).toEqual([true, true, true])
    expect(['black jacket', 'b0', 'b0fxl87mvs jacket', '1234567890123'].map(isProductNumber)).toEqual([false, false, false, false])
  })
})
