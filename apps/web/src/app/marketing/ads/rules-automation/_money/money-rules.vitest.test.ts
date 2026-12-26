/** The rules of the money pages: what a line says, which mode a rule may have, what a question means, and what a yes sends. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bidOf, boxProblem, boxText, countAsks, isOwn, means, ownSaid } from '../_rules/asks'
import type { AskLine } from '../_rules/asks'
import { wayToAuto } from '../_rules/ruleLines'
import { askLines, fromTo, moneyAsks, opsOf, type AskCampaign, type Suggestion } from './asks'
import { moneyPage } from './moneyPage'
import { changesCell, limitsSay, rowsOf, type MoneyRule } from './rules'

const mode = (set: MoneyRule['mode']['set'], more: Partial<MoneyRule['mode']> = {}): MoneyRule['mode'] => ({ set, acts: set, heldBy: null, also: [], autoLocked: null, ...more })
const base = (o: Partial<MoneyRule> & { id: string }): MoneyRule => ({
  name: `Rule ${o.id}`, archived: false, mode: mode('ASK'), market: 'IT', all: false, campaignIds: ['c1', 'c2'], open: 2, planned: 0, last7d: { runs: 7, none: 2, asks: 3, applied: 1, changed: 4, refused: 0, capped: 0 }, changedIds: [], lastChangeAt: null, waiting: 0,
  lastRunAt: null, nextRunAt: null, schedule: 'Every day at 06:00', effect: null, autoWay: { days: [7, 14], checks: [10, 10], finds: [1, 1] }, builderView: null,
  rule: { id: o.id, name: `Rule ${o.id}`, enabled: true, autonomyLevel: 'PROPOSE', scopeMarketplace: 'IT', conditions: [{ match: 'all', conditions: [{ metric: 'ACOS', op: 'lte', value: '20' }, { metric: 'Orders', op: 'gte', value: '2' }], action: { op: 'incPct', value: '20' } }], actions: [{ type: 'budget', control: 'manual', budgetFloor: 3, budgetCeiling: 40, campaigns: [{ id: 'c1', name: 'Lumen' }] }], maxExecutionsPerDay: 10, maxWritesPerDay: null, maxDailyAdSpendCentsEur: null }, ...o,
})
const place = base({ id: 'p1', rule: { id: 'p1', name: 'Place', enabled: true, conditions: [{ match: 'all', conditions: [{ metric: 'Sales', op: 'eq', value: '0', scope: 'ros' }, { metric: 'Clicks', op: 'gte', value: '20', scope: 'ros' }], action: { op: 'decPct', value: '30', placeTarget: 'ros' } }], actions: [{ type: 'placement', control: 'manual', placeFloor: 0, placeCeiling: 200, campaigns: [{ id: 'c1' }] }] } })
const names = new Map([['c1', { name: 'Lumen | IT' }], ['c2', { name: 'Brisa | IT' }]]), rows = (...rs: MoneyRule[]) => rowsOf('budget', rs, names), page = moneyPage.budget
/** The writes are caught here: nothing leaves the test. */
const asked: Array<{ path: string; method: string; body: Record<string, unknown> | null }> = []
const server = (answer: (path: string, method: string, body: Record<string, unknown> | null) => [number, unknown]) => vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
  const q = { path: String(u).replace(/^.*\/api\/advertising\//, ''), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null }, [status, body] = answer(q.path, q.method, q.body)
  asked.push(q); return new Response(JSON.stringify(body), { status })
}))
afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })

describe('a line of the list', () => {
  it('says what the rule asks for and what it does', () => {
    expect(page.says(rows(base({ id: 'b1' }))[0]!)).toBe('ACoS at most 20%, orders at least 2: raise its budget by 20%')
    expect(moneyPage.placement.says(rowsOf('placement', [place], names)[0]!)).toBe('No sales in rest of search, clicks at least 20: lower rest of search by 30%')
  })
  it('names the campaigns it works on, and counts the ones this page has not read', () => {
    const [r] = rows(base({ id: 'b1', campaignIds: ['c1', 'c2', 'gone'], changedIds: ['c2'] }))
    expect([r!.scope.campaigns.map((c) => c.name), r!.scope.counts.campaigns, r!.changed7d.campaigns.map((c) => c.id)]).toEqual([['Brisa | IT', 'Lumen | IT'], 3, ['c2']])
  })
  it('says its limits, and nothing about a limit it does not have', () => {
    expect(limitsSay(rows(base({ id: 'b1' }))[0]!)).toBe('Never under €3 and never over €40 a day. Checks every day at 06:00. At most 10 campaigns a day.')
  })
  it('its hidden columns say what it asks for', () => {
    const [r] = rows(base({ id: 'b1' })), more = Object.fromEntries(page.list.more!.map((m) => [m.id, m.says(r!)]))
    expect(more).toMatchObject({ checks: 'Every day at 06:00', acosmax: 'at most 20%', usedmin: 'Not asked', cap: 10, limits: '€3 to €40' })
  })
  it('names what a person should know about its changes', () => {
    const now = Date.parse('2026-12-24T12:00:00Z')
    expect(changesCell(base({ id: 'b1' }), now)).toEqual({ n: 4, under: 'never yet' })
    const [bad] = rows(base({ id: 'b1', last7d: { runs: 1, none: 0, asks: 0, applied: 0, changed: 1, refused: 2, capped: 0 } }))
    expect(page.changed(bad!)).toEqual({ n: 1, under: '2 refused', bad: true, title: '1 check in 7 days: 1 changed, 2 refused' })
    expect(changesCell(base({ id: 'b1', mode: mode('OFF') }), now).under).toBe('off')
  })
  it('compares ACoS, or orders where one side sold nothing', () => {
    const side = (acosPct: number | null, orders: number) => ({ clicks: 10, orders, acosPct }), e = (b: object, a: object) => ({ window: { settledThrough: '2026-12-20' }, keywords: 2, tooEarly: 0, days: 20, currency: 'EUR', before: b, after: a }) as never, of = (effect: never | null) => page.helped(rows(base({ id: 'b1', effect }))[0]!)
    expect(of(e(side(30, 4), side(24.4, 5)))).toEqual({ what: 'acos', from: 30, to: 24, by: -6, good: true, unit: '%' })
    expect(of(e(side(null, 0), side(24, 5)))).toEqual({ what: 'orders', from: 0, to: 5, by: 5, good: true, unit: ' orders' })
    expect([of(null), page.helpedWhy(rows(base({ id: 'b1' }))[0]!)]).toEqual([null, 'It has changed nothing yet, so there is nothing to compare.'])
  })
})

describe('the mode', () => {
  const [locked, off, old, free] = rows(base({ id: 'b1', mode: mode('ASK', { autoLocked: { kind: 'gate', label: 'Opens in 7 days', reason: 'Opens in 7 days.' } }) }), base({ id: 'x', mode: mode('OFF') }), base({ id: 'y', archived: true }), base({ id: 'b2' }))
  it('Auto waits for the test of the rule, with its reason and how far it is', () => {
    expect([page.closed(locked!, 'AUTO'), wayToAuto(locked!)?.words]).toEqual(['Opens in 7 days.', '7 of 14 days, 10 of 10 checks, 1 of 1 find'])
    expect([page.closed(off!, 'AUTO'), wayToAuto(off!), page.locked(old!), page.locked(free!)]).toEqual(['Pick Watch or Ask me first', null, 'Archived: bring it back first', null])
  })
  it('a pick that cannot be never enters the draft, and a pick back to what is set leaves it', () => {
    expect([page.pick({}, locked!, 'AUTO'), page.pick({ b1: 'OFF' }, locked!, 'ASK'), page.pick({}, locked!, 'WATCH'), page.pick({}, old!, 'WATCH')]).toEqual([{}, {}, { b1: 'WATCH' }, {}])
  })
  it('for many rules it says how many keep their mode', () => {
    expect(page.many([locked!, free!]).find((x) => x.value === 'AUTO')).toMatchObject({ note: '1 rule keeps its mode: Opens in 7 days.' })
    expect(page.many([locked!]).find((x) => x.value === 'AUTO')!.heldReason).toBe('Opens in 7 days.')
  })
  it('the look before it is saved says what each mode does, and only more freedom asks for a tick', () => {
    const look = (from: MoneyRule['mode']['set'], to: MoneyRule['mode']['set'], waiting = 0) => { const [r] = rows(base({ id: 'b1', mode: mode(from), waiting })); return page.review({ b1: to }, new Map([['b1', r!]]))[0]! }
    expect([look('OFF', 'WATCH').raise, look('WATCH', 'ASK').raise, look('AUTO', 'ASK').raise, look('ASK', 'AUTO').raise]).toEqual([false, true, false, true])
    expect([look('ASK', 'AUTO').note, look('ASK', 'OFF', 2).note, look('ASK', 'WATCH').note]).toEqual(['Alone, inside its limits. Next check: Within 15 minutes', 'It does nothing. 2 questions can get no yes any more', 'It only writes down what it would do'])
  })
  it('says what holds it lower than it is set', () => {
    const [held] = rows(base({ id: 'b1', mode: mode('AUTO', { acts: 'ASK', heldBy: { kind: 'channel', label: 'Amazon is on Ask me', reason: 'Amazon is on “Ask me”.' } }) }))
    expect([page.note(held!), page.note(free!)]).toEqual([{ text: 'Now only Ask me', why: 'Amazon is on “Ask me”.', less: true }, null])
  })
})

describe('the questions', () => {
  const now = Date.parse('2026-12-24T12:00:00Z'), camps = new Map<string, AskCampaign>([['c1', { name: 'Lumen | IT', market: 'IT', currency: 'EUR', startCents: 500, noWrite: null, locked: null }], ['c2', { name: 'Brisa | ES', market: 'ES', currency: 'EUR', startCents: null, noWrite: { why: 'Nexus may only read Spain' }, locked: null }]])
  const ask = (id: string, campaign: string, o: Partial<Suggestion> = {}): Suggestion => ({ id, ruleId: 'b1', entityType: 'CAMPAIGN', entityId: campaign, entityName: 'old name', marketplace: 'IT', createdAt: '2026-12-24T10:00:00Z', proposedAction: { type: 'budget_apply', wouldChange: '€8.00 → €9.60' }, metrics: { windowDays: 30, clicks: 40, orders: 3, spendCents: 6200, salesCents: 40000, acos: 0.155 }, current: { dailyBudgetEur: 8 }, suggested: { budgetEur: 9.6 }, ...o })
  const list = askLines('budget', [ask('s1', 'c1'), ask('s2', 'c2'), ask('s3', 'c1', { ruleId: 'other' })], rows(base({ id: 'b1' })), camps, now), all = (ls: readonly AskLine[]) => new Set(ls.map((l) => l.id))
  const own = (text: Record<string, string>) => (l: AskLine) => (isOwn(l, text) ? bidOf(l, text) : null)
  it('takes only the questions of these rules, with the name and the numbers of today', () => {
    expect(list.map((l) => l.id)).toEqual(['s1', 's2'])
    expect(list[0]).toMatchObject({ name: 'Lumen | IT', href: '/marketing/ads/campaigns/c1', sub: '€62 spent in 30 days', why: '3 orders, ACoS 16% in 30 days', now: '€8', next: '€9.60', nowCents: 800, nextCents: 960, own: true, held: null, target: 'c1', group: 'b1' })
    expect(list[1]).toMatchObject({ held: 'Nexus may only read Spain', own: false })
  })
  it('says what a yes means, also for a number of one’s own', () => {
    expect([means(list[0]!, {}), means(list[0]!, { s1: '7' }), means(list[1]!, {})]).toEqual(['At most €1.60 more a day', 'At most €1 less a day', 'Nothing happens'])
    const [none] = askLines('budget', [ask('s5', 'c3')], rows(base({ id: 'b1' })), new Map([['c3', { ...camps.get('c1')!, startCents: null }]]), now)
    expect(means(none!, {})).toBe('At most €1.60 more a day. No start value: it counts from now')
  })
  it('refuses a number that is none, or outside the limits of the rule', () => {
    expect(['x', '', '50', '2', '12,5'].map((t) => boxProblem(list[0]!, { s1: t }))).toEqual(['Type a number, for example 12.50', 'Type a budget', 'The highest of this rule is €40', 'The lowest of this rule is €3', null])
  })
  it('counts, and sends the person’s number as the result, never as a new percent', () => {
    expect(countAsks(list, all(list), { s1: '9' })).toMatchObject({ shut: 1, own: 1, bad: 0 })
    expect([opsOf('budget', [list[0]!], true, own({})), opsOf('budget', [list[0]!], true, own({ s1: '9,50' })), opsOf('budget', list, false, own({ s1: '9' }))])
      .toEqual([[{ id: 's1', kind: 'apply', shown: { now: 800, next: 960, stamp: null } }], [{ id: 's1', kind: 'apply', shown: { now: 800, next: 960, stamp: null }, resultBudgetEur: 9.5 }], [{ id: 's1', kind: 'dismiss' }, { id: 's2', kind: 'dismiss' }]])
    expect(ownSaid(list[0]!, { s1: '9,50' })).toBe('€9.50')
  })
  const lane = (o: Partial<Suggestion>, camp = camps) => askLines('placement', [{ ...ask('s4', 'c1'), ruleId: 'p1', current: { placementPct: 30 }, suggested: { placementPct: 21 }, ...o }], rowsOf('placement', [place], names), camp, now)[0]!
  it('a place is a whole percent, sent as the percent of the place', () => {
    const p = lane({ proposedAction: { type: 'placement_apply', placement: 'PLACEMENT_REST_OF_SEARCH', wouldChange: '30% → 21%' } })
    expect([p.sub, p.now, p.next, boxText(p, {}), means(p, {})]).toEqual(['Rest of search', '30%', '21%', '21', 'A click there costs about 7% less'])
    expect([boxProblem(p, { s4: '12.5' }), boxProblem(p, { s4: '250' })]).toEqual(['Type a whole number', 'The highest of this rule is 200%'])
    expect(opsOf('placement', [p], true, own({ s4: '10' }))).toEqual([{ id: 's4', kind: 'apply', shown: { now: 30, next: 21, stamp: null }, resultPlacementPct: 10 }])
  })
  it('a place that an hourly plan sets gets no yes: the server passes it over', () => {
    const planned = new Map<string, AskCampaign>([['c1', { ...camps.get('c1')!, planned: ['Top of search', 'Rest of search'] }]]), q = (placement: string) => lane({ proposedAction: { type: 'placement_apply', placement } }, planned).held
    expect([q('PLACEMENT_TOP'), q('PLACEMENT_PRODUCT_PAGE')]).toEqual(['An hourly plan sets this place, every 15 minutes', null])
  })
  it('a number nobody can see gets no yes, and a no is possible: a place and a budget', () => {
    const p = lane({ proposedAction: { type: 'placement_apply', placement: 'PLACEMENT_TOP' }, suggested: {} }), [b] = askLines('budget', [ask('s9', 'c1', { proposedAction: { type: 'budget_apply' }, suggested: { budgetEur: null } })], rows(base({ id: 'b1' })), camps, now)
    for (const [l, what] of [[p, '%'], [b!, 'budget']] as const) { const c = countAsks([l], all([l]), {}); expect([l.held, l.next, c.can, c.picked.length]).toEqual([`New ${what} not known. The next check of the rule asks again`, '–', [], 1]) }
  })
  it('reads the words of the server when the numbers are not sent', () => expect([fromTo('€4.20 → €5.00'), fromTo('30% → 21%'), fromTo(undefined)]).toEqual([[4.2, 5], [30, 21], null]))

  it('a yes is one press that can be stopped; a line says what became of it', async () => {
    const until = new Date(Date.now() + 18_000).toISOString(), three = ['s1', 's6', 's7'].map((id): AskLine => ({ ...list[0]!, id }))
    server((_p, _m, body) => [200, { ok: false, pressId: body!.pressId, stopUntil: until, results: [{ id: 's1', kind: 'apply', ok: true, queued: [{ outboundQueueId: 'q1' }] }, { id: 's6', kind: 'apply', ok: true, same: true }, { id: 's7', kind: 'apply', ok: false, refused: true, error: 'automation_halted' }] }])
    const out = await moneyAsks.budget.decide(three, true, own({ s1: '9' }))
    expect(asked[0]!.body).toMatchObject({ stopWindow: 'person', ops: [{ id: 's1', kind: 'apply', resultBudgetEur: 9 }, { id: 's6', kind: 'apply' }, { id: 's7', kind: 'apply' }] })
    expect(out.s1).toMatchObject({ ok: true, words: 'On its way', queue: [{ queueId: 'q1', pressId: asked[0]!.body!.pressId }] })
    expect([out.s6, out.s7]).toEqual([{ ok: true, words: 'It has this already' }, { ok: false, words: 'Refused: everything is stopped now' }])
  })
  it('a yes that Nexus stopped says so, and is not called refused', async () => {
    server((_p, _m, body) => [200, { ok: true, pressId: body!.pressId, stopped: true, stoppedBy: 'nexus', stopUntil: null, stoppedWhy: 'not sent: the server was started again, so Nexus stopped it. Send it again', results: [{ id: 's1', kind: 'apply', ok: true, queued: [{ outboundQueueId: 'q1' }] }] }])
    expect((await moneyAsks.budget.decide([list[0]!], true, own({}))).s1).toEqual({ ok: false, words: 'Nexus stopped it: the server was started again. Nothing was sent. Send it again' })
  })
  it('a no is no press, and waits again when it is taken back; a yes goes back from the History', async () => {
    server((_p, _m, body) => [200, { ok: true, results: (body!.ops as Array<{ id: string; kind: string }>).map((o) => ({ ...o, ok: true })) }])
    expect((await moneyAsks.budget.decide([list[0]!], false, own({}))).s1).toEqual({ ok: true, words: 'No, saved' }); expect(asked[0]!.body).toEqual({ ops: [{ id: 's1', kind: 'dismiss' }] })
    expect((await moneyAsks.budget.back([list[0]!], false, {})).s1).toEqual({ ok: true, words: 'It waits again' }); expect(asked[1]!.body).toEqual({ ops: [{ id: 's1', kind: 'restore' }] })
    expect([await moneyAsks.budget.canGoBack([], false), await moneyAsks.budget.canGoBack([], true), moneyAsks.budget.later]).toEqual([true, false, 'To take one back, open the History of its rule.'])
  })
})

describe('a new mode at the server', () => {
  const at = (control: string, refuse?: string) => server((path, method) => (refuse && path.includes(refuse) ? [409, { error: 'Not yet, it needs more days.' }] : [200, method === 'GET' ? { rule: { id: 'r', actions: [{ type: 'budget', control, campaigns: [{ id: 'c1' }] }, { type: 'notify' }] } } : {}]))
  const sent = () => asked.filter((q) => q.method === 'PATCH').map((q) => (q.body!.level ? `level ${String(q.body!.level)}` : `switch ${String((q.body!.actions as Array<{ control?: string }>)[0]!.control)}`)), [ask, watch, auto] = rows(base({ id: 'r' }), base({ id: 'r', mode: mode('WATCH') }), base({ id: 'r', mode: mode('AUTO') }))
  it('the switch goes first for Watch and Auto, last for “Ask me”, and only when it changes', async () => {
    at('manual'); expect((await page.write.mode(ask!, 'WATCH')).ok).toBe(true); expect(sent()).toEqual(['switch automate', 'level OBSERVE']); asked.length = 0
    at('automate'); expect((await page.write.mode(watch!, 'ASK')).ok).toBe(true); expect(sent()).toEqual(['level PROPOSE', 'switch manual']); asked.length = 0
    at('manual'); expect((await page.write.mode(ask!, 'OFF')).ok).toBe(true); expect(sent()).toEqual(['level OFF'])
  })
  it('a refused level puts the switch back, and says why', async () => {
    at('manual', 'autonomy')
    expect(await page.write.mode(ask!, 'AUTO')).toEqual({ ok: false, words: 'Not yet, it needs more days.', before: { level: 'PROPOSE', control: 'manual' } }); expect(sent()).toEqual(['switch automate', 'level AUTO', 'switch manual'])
  })
  it('a rule that may still work alone after “Ask me” is never called saved', async () => {
    server((_path, method, body) => (method === 'PATCH' && body?.actions ? [500, { error: 'No answer of the store.' }] : [200, method === 'GET' ? { rule: { id: 'r', actions: [{ type: 'budget', control: 'automate' }] } } : {}]))
    expect(await page.write.mode(auto!, 'ASK')).toEqual({ ok: false, words: 'The mode is saved, but the rule may still work alone: No answer of the store.', lost: true, before: { level: 'PROPOSE', control: 'automate' }, back: expect.any(Function) })
  })
  it('a step up whose answer is lost may stand there, so it has its way back: to the level and the switch of before', async () => {
    let level = 'PROPOSE', control = 'manual', deaf = true
    server((_path, method, body) => { if (method === 'GET') return [200, { rule: { id: 'r', enabled: true, autonomyLevel: level, actions: [{ type: 'budget', control }] } }]; if (body?.level) { level = String(body.level); return deaf ? [502, {}] : [200, {}] } control = (body!.actions as Array<{ control: string }>)[0]!.control; return [200, {}] })
    const out = await page.write.mode(ask!, 'AUTO'); expect(out).toMatchObject({ ok: false, lost: true }); deaf = false; expect((await out.back!()).ok).toBe(true); expect([level, control]).toEqual(['PROPOSE', 'manual'])
  })
  it('the archive is the one of these rules; back out of it, a rule gets the mode of before', async () => {
    at('manual'); await page.write.archive(ask!); expect(asked.map((q) => `${q.method} ${q.path}`)).toEqual(['POST money-pages/rules/budget/r/archive']); asked.length = 0
    // Out of the archive it is Off, and its own switch is what it was.
    server((_path, method) => [200, method === 'GET' ? { rule: { id: 'r', enabled: false, autonomyLevel: 'OFF', actions: [{ type: 'budget', control: 'manual' }] } } : {}])
    expect((await page.write.restore(ask!, { ok: true, body: null })).ok).toBe(true); expect([asked[0]!.path, sent()]).toEqual(['money-pages/rules/budget/r/unarchive', ['level PROPOSE']])
  })
})
