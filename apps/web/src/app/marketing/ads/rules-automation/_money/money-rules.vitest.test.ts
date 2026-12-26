/** The rules of the money pages: what a line says, which mode a rule may have, what a question means, and what a yes sends. */
import { describe, expect, it } from 'vitest'
import { askLines, countAsks, faultOf, fromTo, meansOf, opsOf, valueText, type AskCampaign, type Suggestion } from './asks'
import { saveMany, saveMode } from './saveMode'
import { autoOf, changesCell, heldMode, helped, holdOf, limitsSay, linesOf, modesForMany, pickMode, raises, type MoneyRule } from './rules'

const mode = (set: MoneyRule['mode']['set'], more: Partial<MoneyRule['mode']> = {}): MoneyRule['mode'] => ({ set, acts: set, heldBy: null, also: [], autoLocked: null, ...more })
const base = (o: Partial<MoneyRule> & { id: string }): MoneyRule => ({
  name: `Rule ${o.id}`, archived: false, mode: mode('ASK'), market: 'IT', all: false, campaignIds: ['c1', 'c2'], open: 2, planned: 0, last7d: { runs: 7, none: 2, asks: 3, applied: 1, changed: 4, refused: 0, capped: 0 }, changedIds: [], lastChangeAt: null, waiting: 0,
  lastRunAt: null, nextRunAt: null, schedule: 'Every day at 06:00', effect: null, autoWay: { days: [7, 14], checks: [10, 10], finds: [1, 1] }, builderView: null,
  rule: { id: o.id, name: `Rule ${o.id}`, enabled: true, autonomyLevel: 'PROPOSE', scopeMarketplace: 'IT', conditions: [{ match: 'all', conditions: [{ metric: 'ACOS', op: 'lte', value: '20' }, { metric: 'Orders', op: 'gte', value: '2' }], action: { op: 'incPct', value: '20' } }], actions: [{ type: 'budget', control: 'manual', budgetFloor: 3, budgetCeiling: 40, campaigns: [{ id: 'c1', name: 'Lumen' }] }], maxExecutionsPerDay: 10, maxWritesPerDay: null, maxDailyAdSpendCentsEur: null }, ...o,
})
const place = base({ id: 'p1', rule: { id: 'p1', name: 'Place', enabled: true, conditions: [{ match: 'all', conditions: [{ metric: 'Sales', op: 'eq', value: '0', scope: 'ros' }, { metric: 'Clicks', op: 'gte', value: '20', scope: 'ros' }], action: { op: 'decPct', value: '30', placeTarget: 'ros' } }], actions: [{ type: 'placement', control: 'manual', placeFloor: 0, placeCeiling: 200, campaigns: [{ id: 'c1' }] }] } })
const lines = (rs: MoneyRule[]) => linesOf('budget', rs, {})

describe('a line of the list', () => {
  it('says what the rule asks for and what it does', () => {
    expect(lines([base({ id: 'b1' })])[0]!.says).toBe('ACoS at most 20%, orders at least 2: raise its budget by 20%')
    expect(linesOf('placement', [place], {})[0]!.says).toBe('No sales in rest of search, clicks at least 20: lower rest of search by 30%')
  })
  it('says its limits, and nothing about a limit it does not have', () => {
    expect(limitsSay(lines([base({ id: 'b1' })])[0]!)).toBe('Never under €3 and never over €40 a day. Checks every day at 06:00. At most 10 campaigns a day.')
  })
  it('names what a person should know about its changes', () => {
    const now = Date.parse('2026-12-24T12:00:00Z')
    expect(changesCell(base({ id: 'b1' }), now)).toEqual({ n: 4, under: 'never yet' })
    expect(changesCell(base({ id: 'b1', last7d: { runs: 1, none: 0, asks: 0, applied: 0, changed: 1, refused: 2, capped: 0 } }), now).under).toBe('2 refused')
    expect(changesCell(base({ id: 'b1', mode: mode('OFF') }), now).under).toBe('off')
  })
  it('compares ACoS, or orders where one side sold nothing', () => {
    const side = (acosPct: number | null, orders: number) => ({ clicks: 10, orders, acosPct }), e = (b: object, a: object) => ({ window: { settledThrough: '2026-12-20' }, keywords: 2, tooEarly: 0, days: 20, currency: 'EUR', before: b, after: a }) as never
    expect(helped(e(side(30, 4), side(24.4, 5)))).toEqual({ what: 'acos', from: 30, to: 24, good: true })
    expect(helped(e(side(null, 0), side(24, 5)))).toEqual({ what: 'orders', from: 0, to: 5, good: true })
    expect(helped(null)).toBeNull()
  })
})

describe('the mode', () => {
  const locked = base({ id: 'b1', mode: mode('ASK', { autoLocked: { kind: 'gate', label: 'Opens in 7 days', reason: 'Opens in 7 days.' } }) })
  it('Auto waits for the test of the rule, with its reason and how far it is', () => {
    expect(heldMode(locked, 'AUTO')).toBe('Opens in 7 days.')
    expect(autoOf(locked)).toMatchObject({ open: false, says: 'Closed. Opens in 7 days.', progress: 83 })
    expect(heldMode(base({ id: 'x', mode: mode('OFF') }), 'AUTO')).toBe('Pick Watch or Ask me first')
    expect(heldMode(base({ id: 'x', archived: true }), 'OFF')).toMatch(/bring it back/)
  })
  it('a pick that cannot be never enters the draft, and a pick back to what is set leaves it', () => {
    expect(pickMode({}, locked, 'AUTO')).toEqual({})
    expect(pickMode({ b1: 'OFF' }, locked, 'ASK')).toEqual({})
    expect(pickMode({}, locked, 'WATCH')).toEqual({ b1: 'WATCH' })
  })
  it('for many rules it says which ones keep their mode', () => {
    const o = modesForMany([locked, base({ id: 'b2' })]).find((x) => x.value === 'AUTO')!
    expect([o.held, o.note]).toEqual([null, '“Rule b1” keeps its mode: opens in 7 days.'])
    expect(modesForMany([locked]).find((x) => x.value === 'AUTO')!.held).toBe('Opens in 7 days.')
  })
  it('only more freedom asks for a tick', () => expect([raises('OFF', 'WATCH'), raises('WATCH', 'ASK'), raises('AUTO', 'ASK'), raises('ASK', 'AUTO')]).toEqual([false, true, false, true]))
  it('says what holds it lower than it is set', () => {
    expect(holdOf(base({ id: 'b1', mode: mode('AUTO', { acts: 'ASK', heldBy: { kind: 'channel', label: 'Amazon is on Ask me', reason: 'Amazon is on “Ask me”.' } }) }))).toEqual({ title: 'Set to Auto, now only Ask me', why: 'Amazon is on “Ask me”.', less: true })
    expect(holdOf(base({ id: 'b1' }))).toBeNull()
  })
})

describe('the questions', () => {
  const now = Date.parse('2026-12-24T12:00:00Z'), camps = new Map<string, AskCampaign>([['c1', { name: 'Lumen | IT', market: 'IT', currency: 'EUR', startCents: 500, noWrite: null, locked: null }], ['c2', { name: 'Brisa | ES', market: 'ES', currency: 'EUR', startCents: null, noWrite: { why: 'Nexus may only read Spain' }, locked: null }]])
  const ask = (id: string, campaign: string, o: Partial<Suggestion> = {}): Suggestion => ({ id, ruleId: 'b1', entityType: 'CAMPAIGN', entityId: campaign, entityName: 'old name', marketplace: 'IT', createdAt: '2026-12-24T10:00:00Z', proposedAction: { type: 'budget_apply', wouldChange: '€8.00 → €9.60' }, metrics: { windowDays: 30, clicks: 40, orders: 3, spendCents: 6200, salesCents: 40000, acos: 0.155 }, current: { dailyBudgetEur: 8 }, suggested: { budgetEur: 9.6 }, ...o })
  const list = askLines('budget', [ask('s1', 'c1'), ask('s2', 'c2'), ask('s3', 'c1', { ruleId: 'other' })], lines([base({ id: 'b1' })]), camps, now)
  it('takes only the questions of these rules, with the name and the numbers of today', () => {
    expect(list.map((l) => l.id)).toEqual(['s1', 's2'])
    expect(list[0]).toMatchObject({ name: 'Lumen | IT', sub: '€62 spent in 30 days', why: '3 orders, ACoS 16% in 30 days', now: 800, next: 960, held: null, low: 300, high: 4000 })
    expect(list[1]!.held).toBe('Nexus may only read Spain')
  })
  it('says what a yes means, also for a number of one’s own', () => {
    expect(meansOf(list[0]!, {})).toBe('At most €1.60 more a day')
    expect(meansOf(list[0]!, { s1: '7' })).toBe('At most €1 less a day')
    expect(meansOf(list[1]!, {})).toBe('Nothing happens')
  })
  it('refuses a number that is none, or outside the limits of the rule', () => {
    expect([faultOf(list[0]!, { s1: 'x' }), faultOf(list[0]!, { s1: '' }), faultOf(list[0]!, { s1: '50' }), faultOf(list[0]!, { s1: '2' }), faultOf(list[0]!, { s1: '12,5' })]).toEqual(['Type a number, for example 12.50', 'Type a budget', 'The highest of this rule is €40', 'The lowest of this rule is €3', null])
  })
  it('counts, and sends the person’s number as the result, never as a new percent', () => {
    expect(countAsks(list, new Set(), { s1: '9' })).toMatchObject({ shut: 1, own: 1, bad: 0 })
    expect(opsOf([list[0]!], true, {})).toEqual([{ id: 's1', kind: 'apply', shown: { now: 800, next: 960, stamp: null } }])
    expect(opsOf([list[0]!], true, { s1: '9,50' })).toEqual([{ id: 's1', kind: 'apply', shown: { now: 800, next: 960, stamp: null }, resultBudgetEur: 9.5 }])
    expect(opsOf(list, false, { s1: '9' })).toEqual([{ id: 's1', kind: 'dismiss' }, { id: 's2', kind: 'dismiss' }])
  })
  it('a place is a whole percent, sent as the percent of the place', () => {
    const p = askLines('placement', [{ ...ask('s4', 'c1'), ruleId: 'p1', proposedAction: { type: 'placement_apply', placement: 'PLACEMENT_REST_OF_SEARCH', wouldChange: '30% → 21%' }, current: { placementPct: 30 }, suggested: { placementPct: 21 } }], linesOf('placement', [place], {}), camps, now)[0]!
    expect([p.sub, p.now, p.next, valueText(p, {}), meansOf(p, {})]).toEqual(['Rest of search', 30, 21, '21', 'A click there costs about 7% less'])
    expect([faultOf(p, { s4: '12.5' }), faultOf(p, { s4: '250' })]).toEqual(['Type a whole number', 'The highest of this rule is 200%'])
    expect(opsOf([p], true, { s4: '10' })).toEqual([{ id: 's4', kind: 'apply', shown: { now: 30, next: 21, stamp: null }, resultPlacementPct: 10 }])
  })
  it('a place that an hourly plan sets gets no yes: the server passes it over', () => {
    const planned = new Map<string, AskCampaign>([['c1', { ...camps.get('c1')!, planned: ['Top of search', 'Rest of search'] }]]), q = (lane: string) => askLines('placement', [{ ...ask('s4', 'c1'), ruleId: 'p1', proposedAction: { type: 'placement_apply', placement: lane }, current: { placementPct: 30 }, suggested: { placementPct: 21 } }], linesOf('placement', [place], {}), planned, now)[0]!.held
    expect([q('PLACEMENT_TOP'), q('PLACEMENT_PRODUCT_PAGE')]).toEqual(['An hourly plan sets this place, every 15 minutes', null])
  })
  it('a place without a known new % gets no yes', () => {
    const p = askLines('placement', [{ ...ask('s4', 'c1'), ruleId: 'p1', proposedAction: { type: 'placement_apply', placement: 'PLACEMENT_TOP' }, current: { placementPct: 30 }, suggested: {} }], linesOf('placement', [place], {}), camps, now)
    expect([p[0]!.held, countAsks(p, new Set(), {}).can]).toEqual(['New % not known. The next check of the rule asks again', []])
  })
  it('a budget whose new number is not known gets no yes either, and a no is possible', () => {
    const [b] = askLines('budget', [ask('s9', 'c1', { proposedAction: { type: 'budget_apply' }, suggested: { budgetEur: null } })], lines([base({ id: 'b1' })]), camps, now), c = countAsks([b!], new Set(), {})
    expect([b!.held, c.can, c.picked.length]).toEqual(['New budget not known. The next check of the rule asks again', [], 1])
  })
  it('reads the words of the server when the numbers are not sent', () => expect([fromTo('€4.20 → €5.00'), fromTo('30% → 21%'), fromTo(undefined)]).toEqual([[4.2, 5], [30, 21], null]))
})

describe('a new mode at the server', () => {
  const server = (control: string, refuse?: string) => {
    const sent: string[] = [], actions = [{ type: 'budget', control, campaigns: [{ id: 'c1' }] }, { type: 'notify' }]
    const send = async (method: string, path: string, body?: unknown) => { const b = body as { level?: string; actions?: Array<{ control?: string }> } | undefined; if (method === 'PATCH') sent.push(b?.level ? `level ${b.level}` : `switch ${b?.actions?.[0]?.control}`); return refuse && path.includes(refuse) ? { ok: false, status: 409, body: null, error: 'Not yet.' } : { ok: true, status: 200, body: method === 'GET' ? { rule: { actions } } : {}, error: '' } }
    return { sent, send }
  }
  it('the switch goes first for Watch and Auto, last for “Ask me”, and only when it changes', async () => {
    const a = server('manual'), b = server('automate'), c = server('manual')
    expect([await saveMode('r', 'WATCH', a.send), a.sent]).toEqual([{ ok: true, before: { level: 'PROPOSE', control: 'manual' } }, ['switch automate', 'level OBSERVE']])
    expect([await saveMode('r', 'ASK', b.send), b.sent]).toEqual([{ ok: true, before: { level: 'PROPOSE', control: 'automate' } }, ['level PROPOSE', 'switch manual']])
    expect([await saveMode('r', 'OFF', c.send), c.sent]).toEqual([{ ok: true, before: { level: 'PROPOSE', control: 'manual' } }, ['level OFF']])
  })
  it('a refused level puts the switch back, and says why', async () => {
    const a = server('manual', 'autonomy')
    expect([await saveMode('r', 'AUTO', a.send), a.sent]).toEqual([{ ok: false, words: 'Not yet.', before: { level: 'PROPOSE', control: 'manual' } }, ['switch automate', 'level AUTO', 'switch manual']])
  })
  it('a step up whose answer is lost may stand there: the way back knows how the rule stood; a clear no has none', async () => {
    const gone = server('manual'), send: typeof gone.send = async (method, path, body) => (path.includes('autonomy') && gone.sent.push('level') ? { ok: false, status: 0, body: null, error: 'No answer.' } : gone.send(method, path, body)), r = await saveMany([{ id: 'r', next: 'AUTO' }], send)
    expect(r).toMatchObject({ results: { r: { ok: false, words: 'No answer.' } }, lost: ['r'] }); expect(r.before.get('r')).toEqual({ level: 'PROPOSE', control: 'manual' })
    const no = await saveMany([{ id: 'r', next: 'AUTO' }], server('manual', 'autonomy').send); expect([no.lost, no.before.size]).toEqual([[], 0]); expect((await saveMany([{ id: 'r', next: 'WATCH' }], server('manual').send)).before.size).toBe(1)
  })
})
