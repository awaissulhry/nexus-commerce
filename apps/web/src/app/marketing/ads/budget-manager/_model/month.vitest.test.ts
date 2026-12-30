import { describe, expect, it } from 'vitest'
import type { AdsMonthBrands, AdsMonthPlan, AdsMonthRow } from '@nexus/shared/ads-month'
import { asksWords, backWords, curveOf, endAt, firstFault, goesOnWords, guardWords, haltOf, haltWords, hasPaused, keptOffWords, laneTag, lineOf, monthName, oldLimits, pausedLine, pausedWhy, pausedWords, placeWords, reviewOf, saveBrands, savesOf, sums, sumWords, troubleWords, withChange, withoutPlan, type MonthDraft } from './month'

const plan = (x: Partial<AdsMonthPlan> = {}): AdsMonthPlan => ({ id: 'p1', budgetCents: 100_000, pace: false, stop: false, calendar: [], ...x })
const row = (x: Partial<AdsMonthRow> = {}): AdsMonthRow => ({
  id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: false, plan: plan(), next: plan({ id: null, budgetCents: null }), last: { spendCents: 90_000, budgetCents: 100_000 },
  settingsLimitCents: null, spendCents: 80_000, dailySpendCents: Array(20).fill(4_000), campaigns: 4, withBudget: 4, withLimit: 1, closed: 0, noWrite: null, stopped: null, goesOn: null, ...x,
})
const ebay = row({ id: 'ebay-UK', place: 'ebay-UK', channel: 'EBAY', market: 'UK', name: 'United Kingdom', currency: 'GBP', standing: true, plan: plan({ id: 'c', budgetCents: 9_000, pace: null, stop: true }), next: plan({ id: 'c', budgetCents: 9_000, pace: null, stop: true }), dailySpendCents: Array(20).fill(100) })
const AT = { days: 31, done: 20, engine: { state: 'on' as const } }, line = (r = row(), d: MonthDraft = {}, state: 'on' | 'off' | 'ask' = 'on') => lineOf(r, d, { ...AT, engine: { state } })

describe('a line with its changes', () => {
  it('a typed budget changes at once where the month ends; the stored value back is no change', () => {
    expect(line()).toMatchObject({ fits: false, stops: false, look: { lineCents: 124_000, overCents: 24_000, emptyDay: 25 } })
    const more = withChange({}, row(), 'budget', 130_000); expect(line(row(), more)).toMatchObject({ budget: 130_000, fits: true })
    expect(withChange(more, row(), 'budget', 100_000)).toEqual({}); expect(withChange({}, row(), 'pace', false)).toEqual({})
  })
  it('stops only where a helper works: by the switch, or by the limit of the settings', () => {
    expect(line(row({ plan: plan({ stop: true }) }))).toMatchObject({ stops: true, look: { endsCents: 100_000 } })
    for (const state of ['off', 'ask'] as const) expect(line(row({ plan: plan({ stop: true }) }), {}, state)).toMatchObject({ stops: false, look: { endsCents: 124_000 } })
    expect(line(row({ settingsLimitCents: 85_000 }))).toMatchObject({ cap: 85_000, stops: true })
    expect(line(ebay)).toMatchObject({ pace: 'NONE', stops: false })
  })
  it('Brands and Display go on at the limit: said with how many and what they cost a day, and counted where the month ends', () => {
    const on = row({ plan: plan({ stop: true }), goesOn: { campaigns: 3, dayCents: 420 } }), pound = row({ currency: 'GBP', goesOn: { campaigns: 1, dayCents: 150 } })
    expect([goesOnWords([on]), goesOnWords([on, pound]), goesOnWords([row()]), goesOnWords([])]).toEqual(['Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day.', 'Sponsored Brands and Display do not stop: 4 campaigns go on, about €4.20 and £1.50 a day.', '', ''])
    // Once the market is stopped, also what a person can do. The sentence stands behind "all bids come back on the 1st" too, so it says by itself what goes on.
    expect([goesOnWords([on], true), goesOnWords([pound], true), goesOnWords([row()], true)]).toEqual(['Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day. To stop them too, pause them at Amazon.', 'Sponsored Brands and Display do not stop: 1 campaign goes on, about £1.50 a day. To stop it too, pause it at Amazon.', ''])
    // They are on and nobody clicked: no "about €0 a day".
    expect([goesOnWords([row({ goesOn: { campaigns: 2, dayCents: 0 } })]), goesOnWords([on, row({ currency: 'GBP', goesOn: { campaigns: 1, dayCents: 0 } })])]).toEqual(['Sponsored Brands and Display do not stop: 2 campaigns go on. They cost nothing in the last 7 days.', 'Sponsored Brands and Display do not stop: 4 campaigns go on, about €4.20 a day.'])
    // Money nobody read, or that this person may not see: how many, and no amount.
    for (const goesOn of [{ campaigns: 1, dayCents: null }, { campaigns: 1 }]) expect(goesOnWords([row({ goesOn })])).toBe('Sponsored Brands and Display do not stop: 1 campaign goes on.')
    expect(line(on)).toMatchObject({ stops: true, look: { emptyDay: 25, endsCents: 100_000 + 6 * 420 } })
    expect(reviewOf([line(on)], { 'amazon-IT:stop': true }, '2026-12')[0]!.note).toBe('Its ads get very low bids from about 25 December. Sponsored Brands and Display do not stop')
    expect([troubleWords(line(on), '2026-12'), troubleWords(line(row({ plan: plan({ stop: true }) })), '2026-12')]).toEqual(['Amazon Italy: no money left from about 25 December, then very low bids until 1 January. Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day', 'Amazon Italy: no money left from about 25 December, then very low bids until 1 January'])
  })
  it('with “Pause Brands at the limit”: they are paused and cost nothing more; what goes on all the same says why; off, it says how to stop them', () => {
    const c = (id: string, x: object = {}) => ({ id, name: id, since: '2026-12-29T09:00:00Z', arrived: true, coming: false, late: false, ...x }), brands = (x: Partial<AdsMonthBrands> = {}): AdsMonthBrands => ({ on: true, campaigns: 2, paused: null, ...x })
    const will = row({ plan: plan({ stop: true }), brands: brands() }), off = row({ plan: plan({ stop: true }), brands: brands({ on: false, campaigns: 0 }), goesOn: { campaigns: 3, dayCents: 420 } })
    expect([goesOnWords([will]), line(will).look.endsCents, troubleWords(line(will), '2026-12')]).toEqual(['', 100_000, 'Amazon Italy: no money left from about 25 December, then very low bids until 1 January, and 2 campaigns of Sponsored Brands and Display are paused'])
    expect(reviewOf([line(will)], { 'amazon-IT:stop': true }, '2026-12')[0]!.note).toBe('Its ads get very low bids from about 25 December, and 2 campaigns of Sponsored Brands and Display are paused')
    expect(goesOnWords([off], true)).toBe('Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day. To stop them too, switch on “Pause Brands at the limit”.')
    const some = (x: object) => goesOnWords([row({ brands: brands(), goesOn: { campaigns: 1, dayCents: 120, ...x } })], true)
    expect([some({ kept: 1 }), some({ closed: 1 }), some({}), some({ campaigns: 4, kept: 1, closed: 2 })]).toEqual([
      '1 campaign of Sponsored Brands or Display goes on, about €1.20 a day: one that somebody switched on again. To stop it too, pause it at Amazon.', '1 campaign of Sponsored Brands or Display goes on, about €1.20 a day: one that Nexus may not change. To stop it too, pause it at Amazon.',
      '1 campaign of Sponsored Brands or Display goes on, about €1.20 a day: one that Nexus cannot stop. To stop it too, pause it at Amazon.', '4 campaigns of Sponsored Brands or Display go on, about €1.20 a day: 1 that somebody switched on again, 2 that Nexus may not change and 1 that Nexus cannot stop. To stop them too, pause them at Amazon.',
    ])
    const at = row({ stopped: { since: '2026-12-29T10:00:00Z', campaigns: 9 }, brands: brands({ campaigns: 0, paused: { since: '2026-12-29T09:00:00Z', backOn: '2027-01-01', campaigns: [c('a'), c('b', { arrived: false }), c('d', { coming: true })] } }) }), only = row({ brands: at.brands })
    expect([haltOf(at), haltOf(only), haltOf(row())]).toEqual([{ since: '2026-12-29T09:00:00Z', low: 9, paused: 2 }, { since: '2026-12-29T09:00:00Z', low: 0, paused: 2 }, null])
    expect([haltWords([at]), haltWords([only]), haltWords([row({ stopped: { since: 'x', campaigns: 1 } })], '1 January'), haltWords([at], '1 January')]).toEqual(['9 campaigns have very low bids, and 2 are paused', '2 campaigns are paused', '1 campaign has very low bids until 1 January. Nothing is paused', '9 campaigns have very low bids, and 2 are paused until 1 January'])
    expect([pausedWords([at]), pausedWords([row()])]).toEqual(['Nexus paused 2 campaigns of Sponsored Brands and Display, because very low bids do not stop them. 1 campaign is on the way back.', ''])
    expect([pausedWhy([at]), pausedWhy([row()])]).toEqual(['Very low bids do not stop Sponsored Brands, and Display that pays for views: those are paused. 1 campaign is on the way back.', ''])
    expect([backWords('1 January', 'on'), backWords('1 January', 'on', true), backWords('1 January', 'stopped')]).toEqual(['All of it comes back on 1 January, or when you raise the budget.', 'All of it comes back on 1 January, or in at most 30 minutes after you raise the budget.', 'Everything is stopped now, so it comes back only after you press Start, on 1 January or when you raise the budget.'])
    // The Overview: only paused is stopped too, and never "Stops …" or "… over" beside "Nexus stopped".
    const tag = (x: Parameters<typeof row>[0]) => laneTag(line(row(x)), '2026-12'), spent = { plan: plan({ stop: true }), spendCents: 200_000 }
    expect([tag({ ...spent, brands: at.brands }), tag({ ...spent, stopped: at.stopped, brands: at.brands }), tag(spent)?.word, tag({ ...spent, plan: plan({ stop: false }) })?.tone, tag({ plan: plan({ stop: true }), spendCents: 0, dailySpendCents: [] })]).toEqual([{ word: 'Stopped: paused', tone: 'danger' }, { word: 'Stopped: very low bids', tone: 'danger' }, expect.stringMatching(/^Stops/), 'warning', null])
    // Nobody knows who switched it off: it waits for a person. The limit does not hold it, and it is said with what to do.
    const waits = (n: number, x = {}) => row({ brands: brands({ paused: { since: 'x', backOn: '2027-01-01', campaigns: Array.from({ length: n }, (_, i) => c(`w${i}`, { asks: true, ...x })) } }) })
    expect([haltOf(waits(1)), asksWords([waits(1)]), asksWords([waits(2), row()]), asksWords([row()]), pausedWords([waits(1)]), pausedWhy([waits(1)])]).toEqual([null, '1 campaign waits for you: switch it on, or leave it off.', '2 campaigns wait for you: switch them on, or leave them off.', '', '1 campaign waits for you: switch it on, or leave it off.', ''])
    const line_ = (rows: AdsMonthRow[], stopped = false) => pausedLine(rows, '1 January', stopped), comes = row({ brands: brands({ paused: { since: 'x', backOn: '2027-01-01', campaigns: [c('d', { coming: true })] } }) })
    expect([line_([waits(1)]), line_([waits(2)]), line_([comes]), line_([comes, comes, waits(1)]), line_([row()])]).toEqual(['It stays off until you choose.', 'They stay off until you choose.', 'Nexus asks Amazon to switch it on again.', 'Nexus asks Amazon to switch them on again. 1 campaign waits for you: switch it on, or leave it off.', 'Nexus holds no campaign off now.'])
    expect([line_([only]), line_([row({ brands: brands({ paused: { since: 'x', backOn: '2027-01-01', campaigns: [c('a')] } }) }), waits(3)], true)]).toEqual([expect.stringMatching(/So Nexus paused them\. They come back by themselves on 1 January, or when you raise the limit\.$/), expect.stringMatching(/So Nexus paused it\. Everything is stopped now: it comes back only after you press Start, on 1 January/)])
    // What is on its way back does not hold the market any more.
    expect(haltOf(row({ brands: brands({ paused: { since: 'x', backOn: '2027-01-01', campaigns: [c('d', { coming: true })] } }) }))).toBeNull()
    const save = saveBrands(at, false); expect([save.send, save.back(null)]).toEqual([{ method: 'POST', path: 'money-pages/month/brands', body: { place: 'amazon-IT', on: false } }, { method: 'POST', path: 'money-pages/month/brands', body: { place: 'amazon-IT', on: true } }])
  })
  it('🔴 what somebody keeps off is named as long as it is off, and never “Nothing is paused” beside it', () => {
    const kept = (...names: string[]) => names.map((name) => ({ id: name, name, since: '2026-12-29T09:00:00Z' })), low = { stopped: { since: '2026-12-29T10:00:00Z', campaigns: 9 } }
    const at = (keptOff: AdsMonthBrands['keptOff'], paused: AdsMonthBrands['paused'] = null) => row({ ...low, brands: { on: true, campaigns: 0, paused, ...(keptOff ? { keptOff } : {}) } }), held = { since: 'x', backOn: '2027-01-01', campaigns: [{ id: 'd', name: 'd', since: 'x', arrived: true, coming: false, late: false }] }
    expect([haltWords([at(kept('Lamp'))]), haltWords([at(kept('Lamp'))], '1 January'), haltWords([at(kept('Lamp'), held)]), haltWords([at(undefined)])]).toEqual(['9 campaigns have very low bids', '9 campaigns have very low bids until 1 January', '9 campaigns have very low bids, and 1 is paused', '9 campaigns have very low bids. Nothing is paused'])
    expect([keptOffWords([at(kept('Lamp'))]), keptOffWords([at(kept('Lamp')), at(kept('Tent'))]), keptOffWords([at(kept('A', 'B', 'C', 'D', 'E'))]), keptOffWords([at(undefined), row()])]).toEqual([
      '“Lamp” stays off: somebody chose that. To switch it on again, go to Amazon.', '“Lamp” and “Tent” stay off: somebody chose that. To switch them on again, go to Amazon.', '“A”, “B” and 3 more stay off: somebody chose that. To switch them on again, go to Amazon.', ''])
    // It stops nothing, and the window that lists what is paused opens for it too.
    expect([haltOf(row({ brands: at(kept('Lamp')).brands })), hasPaused(at(kept('Lamp'))), hasPaused(at(undefined, held)), hasPaused(at(undefined)), hasPaused(row())]).toEqual([null, true, true, false, false])
  })
  it('a text that is no number is held with whose it is, and does not break the curve', () => {
    const d = { 'amazon-IT:budget': NaN }; expect(firstFault([row()], d)).toBe('Amazon Italy: Type the budget as a number, for example 1500')
    expect(line(row(), d).look.lineCents).toBe(124_000); expect(firstFault([row()], { 'amazon-IT:next': null, 'amazon-IT:stop': true })).toBeNull()
  })
})

describe('what a save sends, and what takes it back', () => {
  it('this month and the next one are two plans; a new one starts with the helpers of this month', () => {
    const [now, next] = savesOf([row()], { 'amazon-IT:budget': 150_000, 'amazon-IT:stop': true, 'amazon-IT:next': 120_000 }, '2026-12')
    expect(now).toMatchObject({ keys: ['amazon-IT:budget', 'amazon-IT:stop'], send: { method: 'POST', body: { id: 'p1', monthlyBudgetCents: 150_000, stopOverSpend: true } } })
    expect(now!.back(null).body).toEqual({ id: 'p1', monthlyBudgetCents: 100_000, stopOverSpend: false })
    expect(next!.send.body).toEqual({ marketplace: 'IT', month: '2027-01', tag: null, monthlyBudgetCents: 120_000, switchesFromMonth: '2026-12' })
    // What was not there before goes away again, and nothing else.
    expect(next!.back({ id: 'new1' })).toEqual({ method: 'DELETE', path: 'budget-manager/plans/new1' })
  })
  it('an empty box is no budget; a helper alone does not touch the budget', () => {
    expect(savesOf([row()], { 'amazon-IT:budget': null }, '2026-12')[0]!.send.body).toEqual({ id: 'p1', monthlyBudgetCents: 0 })
    expect(savesOf([row()], { 'amazon-IT:pace': true }, '2026-12')[0]!.send.body).toEqual({ id: 'p1', autoPacing: true })
  })
  it('eBay: one limit for every month, under the code of eBay', () => {
    const all = savesOf([ebay], { 'ebay-UK:next': 12_000 }, '2026-12'); expect(all).toHaveLength(1)
    expect(all[0]!.send.body).toEqual({ marketplace: 'EBAY_GB', monthlyCapCents: 12_000 }); expect(all[0]!.back(null).body).toEqual({ marketplace: 'EBAY_GB', monthlyCapCents: 9_000 })
  })
})

describe('words', () => {
  it('the look before a save says what follows', () => {
    const d = { 'amazon-IT:stop': true, 'amazon-IT:next': 120_000 }, r = reviewOf([line(row(), d)], d, '2026-12')
    expect(r).toEqual([
      { id: 'amazon-IT:stop', where: 'Amazon Italy', what: 'Stop at the limit', now: 'Off', next: 'On', raise: true, note: 'Its ads get very low bids from about 25 December' },
      { id: 'amazon-IT:next', where: 'Amazon Italy', what: 'Budget of January 2027', now: 'Not set', next: '€1,200', raise: false, note: 'Its two helpers start as in December' },
    ])
  })
  it('what goes wrong, and who stops it', () => {
    expect(troubleWords(line(row({ plan: plan({ stop: true }) })), '2026-12')).toBe('Amazon Italy: no money left from about 25 December, then very low bids until 1 January')
    expect(troubleWords(line(), '2026-12')).toBe('Amazon Italy: about €240 over, and nothing stops it')
    expect(troubleWords(line(row({ noWrite: 'only read' })), '2026-12')).toMatch(/may only read it/)
    expect([monthName('2026-12'), monthName('2027-01', '2026-12'), placeWords(row({ tag: 'gifts' }))]).toEqual(['December', 'January 2027', 'Amazon Italy “gifts”'])
  })
  it('markets that nothing guards next month: only those that had a budget and that Nexus may change', () => {
    const lines = [line(), line(row({ id: 'b', noWrite: 'only read' })), line(row({ id: 'c', plan: plan({ budgetCents: null }), last: { spendCents: 1, budgetCents: null } })), line(ebay)]
    expect(withoutPlan(lines, (l) => l.next).map((l) => l.id)).toEqual(['amazon-IT'])
  })
  it('🔴 a new month without a budget: a limit in Ads settings still guards, so nobody reads "nothing guards"', () => {
    const none = plan({ id: null, budgetCents: null }), bare = line(row({ plan: none })), kept = line(row({ id: 'amazon-DE', name: 'Germany', plan: none, settingsLimitCents: 2_400_000 }))
    expect(guardWords([bare])).toBe('Nothing guards this market now: no limit, no helper.')
    expect(guardWords([kept])).toBe('It has only its limit from Ads settings (€24,000), and no helper.')
    expect(guardWords([bare, kept])).toBe('Nothing guards Amazon Italy now: no limit, no helper. Amazon Germany has only its limit from Ads settings (€24,000), and no helper.')
  })
})

describe('sums and the curve', () => {
  it('two currencies stand beside each other, and a second budget of a market is not added again', () => {
    const lines = [line(), line(ebay), line(row({ id: 'amazon-IT#gifts', tag: 'gifts' }))]
    expect(sumWords(sums(lines, (l) => l.budget))).toBe('€1,000 + £90'); expect(sumWords([])).toBe('–')
  })
  it('stops at the last finished day, goes on as a line, and a day nobody read does not jump', () => {
    const c = curveOf([line(row({ dailySpendCents: [4_000, null, 4_000] }))], 31, 3)
    expect(c.slice(0, 4).map((p) => p.actual)).toEqual([40, 40, 80, null]); expect(c[2]).toMatchObject({ forecast: 80 }); expect(c.at(-1)).toMatchObject({ expected: 1000, forecast: 80 + 40 * 28 }); expect(c[0]!.forecast).toBeNull()
    expect(curveOf([line(row({ dailySpendCents: [] }))], 31, 0).every((p) => p.actual === null && p.forecast === null)).toBe(true)
    expect(endAt([line()], 31, 20, 7)).toBe(124_000)
  })
})

describe('a limit of the old page, kept for one month only', () => {
  it('is offered only where the campaign has none of its own, and is never taken for a stored one', () => {
    const out = oldLimits([
      { id: 'a', minCents: null, maxCents: null, oldMonthLimit: { minCents: 400, maxCents: 1_200 } }, { id: 'b', minCents: 200, maxCents: null, oldMonthLimit: { minCents: 900, maxCents: null } },
      { id: 'c', minCents: null, maxCents: null, oldMonthLimit: null }, { id: 'd', minCents: null, maxCents: null, oldMonthLimit: { minCents: null, maxCents: null } },
    ])
    expect([...out]).toEqual([['a', { min: 400, max: 1_200 }]])
  })
})
