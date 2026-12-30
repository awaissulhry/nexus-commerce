/** The plan of the day: what stands first, what each thing says, and that "not read" never looks like good news. Made-up numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsMonthAnswer, AdsMonthPlan, AdsMonthRow } from '@nexus/shared/ads-month'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'
import type { AdsTodayAlert } from '@nexus/shared/ads-today'
import { needsOf, planHead, saysIt } from './needs'

const plan = (x: Partial<AdsMonthPlan> = {}): AdsMonthPlan => ({ id: 'p1', budgetCents: 100_000, pace: false, stop: false, calendar: [], ...x })
const row = (x: Partial<AdsMonthRow> = {}): AdsMonthRow => ({
  id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: false, plan: plan(), next: plan({ id: null, budgetCents: null }), last: { spendCents: 90_000, budgetCents: 100_000 },
  settingsLimitCents: null, spendCents: 80_000, dailySpendCents: Array(20).fill(4_000), campaigns: 4, withBudget: 4, withLimit: 1, closed: 0, noWrite: null, stopped: null, goesOn: null, ...x,
})
const month = (...rows: AdsMonthRow[]) => ({ month: '2026-03', days: 31, done: 20, engine: { state: 'on' }, rows }) as unknown as AdsMonthAnswer
const gaps = (x: Partial<AdsOverviewGaps> = {}): AdsOverviewGaps => ({ gaps: [{ id: 'no_ad', amazon: 0, ebay: 3, names: ['Lamp'] }, { id: 'cost', amazon: 1, ebay: 1, names: ['Cup'] }, { id: 'match', amazon: 0, ebay: 0, names: [] }, { id: 'rules', amazon: 2, ebay: 0, names: [] }], covered: null, rates: null, ...x }) as AdsOverviewGaps
const all = () => true, ids = (n: ReturnType<typeof needsOf>) => n.map((x) => x.id)

describe('the things to do', () => {
  it('money that runs out first, then what loses money, then what waits, and what earns more last', () => {
    const n = needsOf({ month: month(row()), gaps: gaps({ rates: { over: 2, worst: { name: 'Lamp', ratePct: 12, earnsPct: 8 }, highest: null } as never }), empty: 1, waste: { n: 7, money: '€99', ready: 5, days: 60, first: { text: 'free lamp', clicks: 31 } } }, all)
    expect(ids(n)).toEqual(['month-amazon-IT', 'rates', 'empty', 'waste', 'cost', 'no_ad'])
    expect(n[0]).toMatchObject({ tone: 'warning', title: 'Amazon Italy goes over its month budget', text: 'Nothing stops it there.', money: '€240', under: 'over', yes: { href: '/marketing/ads/budget-manager?open=amazon-IT' } })
    expect(n[3]).toMatchObject({ title: '7 searches and keywords brought clicks and no sale', text: 'Like “free lamp”: 31 clicks, nobody bought.', money: '€99', yes: { win: 'block' } })
    expect(needsOf({ waste: { n: 1, money: null, ready: 0, days: 60, first: null } }, all)[0]).toMatchObject({ title: '1 search or keyword brought clicks and no sale', under: null, yes: { label: 'Look at them', href: '/marketing/ads/rules-automation/negative-targeting?show=wasting' } })
    expect(n[2]!.title).toBe('1 campaign has no money left today'); expect(n.at(-1)!.yes).toEqual({ label: 'Start their ads…', win: 'gap-no_ad' })
  })
  it('a market that is stopped or will be: Brands and Display do not stop, with what they cost and what a person can do', () => {
    const goesOn = { campaigns: 3, dayCents: 420 }, stop = plan({ stop: true }), of = (x: Partial<AdsMonthRow>) => needsOf({ month: month(row({ plan: stop, ...x })) }, all)[0]!.text
    expect(of({ stopped: { since: '2026-03-20T09:00:00Z', campaigns: 9 }, goesOn })).toBe('9 campaigns have very low bids until 1 April. Nothing is paused. Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day. To stop them too, pause them at Amazon.')
    // What somebody keeps off is named, and nobody reads "Nothing is paused" beside it.
    expect(of({ stopped: { since: '2026-03-20T09:00:00Z', campaigns: 9 }, brands: { on: true, campaigns: 0, paused: null, keptOff: [{ id: 'k', name: 'Lamp', since: '2026-03-20T09:00:00Z' }] } })).toBe('9 campaigns have very low bids until 1 April. “Lamp” stays off: somebody chose that. To switch it on again, go to Amazon.')
    expect([of({ goesOn }), of({})]).toEqual(['Then Nexus puts its bids very low until 1 April. Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day.', 'Then Nexus puts its bids very low until 1 April.'])
  })
  it('a market whose Brands are paused at the limit says so, also when nothing else of it is stopped', () => {
    const paused = { since: '2026-03-20T09:00:00Z', backOn: '2026-04-01', campaigns: ['a', 'b'].map((id) => ({ id, name: id, since: '2026-03-20T09:00:00Z', arrived: true, coming: false, late: false })) }, stop = plan({ stop: true }), of = (x: Partial<AdsMonthRow>) => needsOf({ month: month(row({ plan: stop, ...x })) }, all)[0]!
    expect(of({ stopped: { since: '2026-03-20T09:00:00Z', campaigns: 9 }, brands: { on: true, campaigns: 0, paused } }).text).toBe('9 campaigns have very low bids, and 2 are paused until 1 April.')
    expect(of({ brands: { on: true, campaigns: 0, paused } })).toMatchObject({ id: 'stopped-amazon-IT', text: '2 campaigns are paused until 1 April.' })
    expect(of({ brands: { on: true, campaigns: 1, paused: null } }).text).toBe('Then Nexus puts its bids very low until 1 April, and 1 campaign of Sponsored Brands and Display is paused.')
  })
  it('the alert about the same campaigns is left out while the market itself says it', () => {
    const a = (trouble: string, market: string) => ({ trouble, market, channel: 'amazon' }) as AdsTodayAlert, said = needsOf({ month: month(row({ stopped: { since: '2026-03-20T09:00:00Z', campaigns: 9 }, goesOn: { campaigns: 3, dayCents: 420 } })) }, all)
    expect([a('month_goes_on', 'IT'), a('month_goes_on', 'DE'), a('no_sale', 'IT')].map((x) => saysIt(said, x))).toEqual([true, false, false]); expect(saysIt([], a('month_goes_on', 'IT'))).toBe(false)
  })
  it('what the alerts say themselves is not said twice; a limit of eBay is not in them', () => {
    const p = { month: month(row(), row({ id: 'ebay-IT', channel: 'EBAY', standing: true, plan: plan({ pace: null, stop: true }) })), gaps: gaps({ rates: { over: 2, worst: null, highest: null } as never }), empty: 1 }
    expect(ids(needsOf({ ...p, alerts: true }, all))).toEqual(['month-ebay-IT', 'cost', 'no_ad']); expect(ids(needsOf(p, all))).toEqual(['month-amazon-IT', 'month-ebay-IT', 'rates', 'empty', 'cost', 'no_ad'])
  })
  it('🔴 an eBay market that its month limit holds is no "goes over" any more: its own banner says it, once', () => {
    const r = (x: Partial<AdsMonthRow>) => row({ id: 'ebay-IT', channel: 'EBAY', standing: true, plan: plan({ pace: null, stop: true }), ...x })
    expect([{}, { heldSince: '2026-03-20T09:00:00Z' }].map((x) => ids(needsOf({ month: month(r(x)) }, all)))).toEqual([['month-ebay-IT'], []])
  })
  it('a limit of the settings under the budget is said here: the alerts look at the month budget only', () => {
    const r = row({ settingsLimitCents: 85_000, plan: plan({ budgetCents: 900_000 }) }); expect(ids(needsOf({ month: month(r), alerts: true }, all))).toEqual(['month-amazon-IT'])
  })
  it('a market that stops says on which day, and what happens then', () => {
    expect(needsOf({ month: month(row({ plan: plan({ stop: true }) })) }, all)[0]).toMatchObject({ tone: 'danger', title: 'Amazon Italy runs out of money on about 25 March', text: 'Then Nexus puts its bids very low until 1 April.', under: 'missing' })
    expect(needsOf({ month: month(row({ stopped: { campaigns: 2 } as never })) }, all)[0]).toMatchObject({ title: 'The money of Amazon Italy is spent', yes: { label: 'Raise the budget…' } })
  })
  it('a new month in which a market has no budget yet stands above all', () => {
    const n = needsOf({ month: month(row({ plan: plan({ id: null, budgetCents: null }) }), row({ id: 'amazon-DE', market: 'DE', name: 'Germany', plan: plan({ id: null, budgetCents: null }), last: { spendCents: null, budgetCents: null } as never })), empty: 3 }, all)
    expect(n[0]).toMatchObject({ id: 'month-none', title: 'March has begun: Amazon Italy has no budget', yes: { href: '/marketing/ads/budget-manager' } })
  })
  it('only the chosen places; a budget that fits is no thing to do', () => {
    expect(needsOf({ month: month(row()) }, (channel) => channel === 'EBAY')).toEqual([]); expect(needsOf({ month: month(row({ plan: plan({ budgetCents: 900_000 }) })) }, all)).toEqual([])
  })
})

describe('the sentence on top', () => {
  const o = { unread: [] as string[], reading: false }
  it('counts the things, and says that the ads earn only when it is known', () => {
    expect([planHead(1, true, o), planHead(2, null, o), planHead(9, false, o), planHead(0, true, o)]).toEqual(['Your ads earn money. One thing needs you today.', 'Two things need you today.', '9 things need you today.', 'Your ads earn money. Nothing needs you here today.'])
  })
  it('more behind them: start with these; all repaired: done', () => {
    expect([planHead(5, true, { ...o, more: true }), planHead(1, null, { ...o, more: true })]).toEqual(['Your ads earn money. Start with these five.', 'Start with this one.'])
    expect([planHead(3, true, { ...o, done: true }), planHead(5, true, { ...o, more: true, done: true })]).toEqual(['All done. Your ads are in good hands.', 'These are done. The rest can wait a little.'])
  })
  it('never "nothing needs you" while a part is read or could not be read', () => {
    expect(planHead(0, null, { ...o, reading: true })).toBe('Nexus looks what needs you today.'); expect(planHead(0, null, { ...o, unread: ['the alerts'] })).toBe('What needs you today, Nexus could not read.')
  })
})
