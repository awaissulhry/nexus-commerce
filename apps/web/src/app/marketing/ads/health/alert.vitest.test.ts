/** The alerts in words, what their buttons write, the health number and the limits. Made-up names and numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsTodayAlert, AdsTodayAlerts, AdsTodayChoice, AdsTodayHealth, AdsTodayRepair } from '@nexus/shared/ads-today'
import { bundlesOf } from '../campaigns/_manager/send'
import { jobsOf } from '../campaigns/_manager/changes'
import { atOnce, healthOf, inAll, limitOf, limitText, LIMITS, moneyOf, ofShops, pageOf, sinceOf, outWords, pullWords, repairWords, textOf, titleOf, TROUBLE, troubleOf, writes } from './alert'
import { stepsOf } from './repair'
import { markOf } from './mark'
import type { Happened, Outcome } from '../campaigns/_manager/send'

const eur = (v: number) => ({ unit: 'money' as const, v })
const choice = (repair: AdsTodayRepair, more: Partial<AdsTodayChoice> = {}): AdsTodayChoice => ({ repair, more: null, held: null, lines: [{ id: 'c1', name: 'Lamp exact', campaign: { id: 'c1', name: 'Lamp exact' }, now: eur(1000), next: eur(700), more: null }], ...more })
const alert = (p: Partial<AdsTodayAlert> = {}): AdsTodayAlert => ({ id: 'no_sale|p1|EUR', trouble: 'no_sale', serious: true, channel: 'amazon', market: 'IT', currency: 'EUR', product: { id: 'p1', name: 'Lamp' }, campaigns: [{ id: 'c1', name: 'Lamp exact' }], facts: { days: 7, cost: 2400, sales: 0, clicks: 31, markets: 1 }, moneyCents: 2400, since: null, chart: null, choices: [choice('bids_low')], mark: null, ...p })

describe('an alert is one sentence', () => {
  it('says what, how much and how long', () => {
    expect([titleOf(alert()), textOf(alert())]).toEqual(['Lamp: €24 spent, no sale', '31 clicks in 7 days in the campaign “Lamp exact”, and nobody bought.'])
    expect(titleOf(alert({ trouble: 'too_expensive', facts: { cost: 5800, sales: 10_000, goal: 28 } }))).toBe('Lamp costs too much: ACoS 58%, the goal is 28%')
    expect(titleOf(alert({ trouble: 'month_budget', product: null, campaigns: [], facts: { month: '2026-03', endDay: 9 } }))).toBe('Italy uses up its month budget on 9 Mar')
    expect(titleOf(alert({ trouble: 'changed_there', channel: 'ebay', facts: { kind: 'budget', n: 3 } }))).toBe('Somebody changed 3 budgets at eBay Italy')
  })
  it('a month that will be empty, with the stop on: how many campaigns are paused then', () => { expect(textOf(alert({ trouble: 'month_budget', facts: { spent: 1, budget: 2, perDay: 1, stops: 1, goesOn: 1, pauses: 2 } }))).toContain('“Stop at the limit” is on: then its bids go very low, and 2 campaigns of Brands and Display are paused.') })
  it('the same with “Pause Brands at the limit”: off, it can be switched on; on, only some go on, and why', () => {
    const at = (pauses: number, n = 2) => alert({ trouble: 'month_goes_on', product: null, campaigns: [], choices: [choice('look', { lines: [] })], facts: { month: '2026-03', spent: 101_000, budget: 100_000, perDay: 420, n, pauses } })
    expect([textOf(at(0)), pageOf(at(0)), repairWords(at(0), at(0).choices[0]!).says]).toEqual(['€1,010 are spent, the limit is €1,000. Very low bids do not stop Sponsored Brands and Display: 2 campaigns go on, for about €4.20 a day. Switch on “Pause Brands at the limit” in the Budget Manager if the money must stop.', '/marketing/ads/budget-manager?open=amazon-IT', expect.stringMatching(/Switch it on in the Budget Manager/)])
    expect([textOf(at(1, 1)), new URLSearchParams(pageOf(at(1)).split('?')[1]).get('kind')]).toEqual(['€1,010 are spent, the limit is €1,000. Nexus pauses Brands and Display there, but 1 campaign goes on, for about €4.20 a day: somebody switched it on again, or Nexus may not change it. Pause it at Amazon if the money must stop.', 'sb,sd'])
  })
  it('a campaign that Nexus paused at the limit, and that is not on again a day after: which, and the way to it', () => {
    const at = (...names: string[]) => alert({ trouble: 'still_paused', product: null, campaigns: names.map((name) => ({ id: name, name })), choices: [choice('look', { lines: [] })], facts: { n: names.length }, moneyCents: null })
    expect([titleOf(at('Lamp brand')), titleOf(at('a', 'b')), pageOf(at('a'))]).toEqual(['“Lamp brand” is still paused by Nexus', '2 campaigns in Italy are still paused by Nexus', '/marketing/ads/budget-manager?win=paused&market=IT'])
    expect(textOf(at('a'))).toBe('Nexus paused it at the month limit. That is over for more than a day, but Amazon does not have it on again. Nexus asks on by itself.'); expect(repairWords(at('a'), at('a').choices[0]!).says).toMatch(/Press “Bring back” there/)
    // Nobody knows who switched it off: it waits for a person.
    const asks = (...names: string[]) => ({ ...at(...names), facts: { n: names.length, asks: 1 } })
    expect([troubleOf(asks('a')), troubleOf(at('a'))]).toEqual(['Waits for you', 'Still paused by Nexus'])
    expect([titleOf(asks('Lamp brand')), titleOf(asks('a', 'b')), textOf(asks('a')), repairWords(asks('a'), asks('a').choices[0]!).says]).toEqual(['“Lamp brand” is off and waits for you', '2 campaigns in Italy are off and wait for you', 'Amazon gave no answer when Nexus switched it at the month limit, so Nexus does not know if a person switched it off. It stays off until you choose: switch it on, or leave it off.', '“Open the page” shows them. Press “Switch it on” or “Leave it off” there.'])
  })
  it('a market at its month limit while Brands and Display go on: what is spent, how many, for how much a day, and that only Amazon can pause them', () => {
    const a = alert({ trouble: 'month_goes_on', product: null, campaigns: [], choices: [choice('look', { lines: [] })], moneyCents: 5_040, facts: { month: '2026-03', spent: 101_000, budget: 100_000, perDay: 420, n: 3 } })
    expect([titleOf(a), textOf(a)]).toEqual(['Italy is at its month limit, but Brands and Display go on', '€1,010 are spent, the limit is €1,000. Very low bids do not stop Sponsored Brands and Display: 3 campaigns go on, for about €4.20 a day. Pause them at Amazon if the money must stop.'])
    expect([pageOf(a), moneyOf(a), sinceOf(a, 7), inAll(a)]).toEqual(['/marketing/ads/campaigns?level=campaigns&kind=sb,sd&status=on&chs=amazon&mks=IT', { sum: '€50', under: 'until the month ends' }, 'This month', null])
    // The list has to stand on the campaigns: on the first tab, the products, nobody can filter by the kind of a campaign.
    expect(new URLSearchParams(pageOf(a).split('?')[1]).get('level')).toBe('campaigns')
    expect(repairWords(a, a.choices[0]!).says).toBe('Nexus cannot stop them. “Open the page” shows which campaigns these are. Pause them at Amazon to stop them. If they may go on, there is nothing to do.')
    expect(repairWords({ ...a, facts: { ...a.facts, n: 1 } }, a.choices[0]!).says).toBe('Nexus cannot stop it. “Open the page” shows which campaign it is. Pause it at Amazon to stop it. If it may go on, there is nothing to do.')
    // Who may not see money hears what it is about too.
    expect(titleOf({ ...a, choices: [], facts: { n: 0 } })).toBe('Not stopped at the month limit: Italy')
    const month = (goesOn: number) => textOf(alert({ trouble: 'month_budget', facts: { spent: 1, budget: 2, perDay: 1, stops: 1, goesOn } })); expect([month(0), month(2)].map((t) => /very low\. Sponsored Brands and Display do not stop\.$/.test(t))).toEqual([false, true])
  })
  it('every kind of trouble has its words, also with no number at all', () => { for (const trouble of Object.keys(TROUBLE) as Array<keyof typeof TROUBLE>) for (const say of [titleOf, textOf]) { const w = say(alert({ trouble, facts: { month: '2026-03', day: '2026-03-02' } })); expect(w, trouble).toBeTruthy(); expect(w, trouble).not.toMatch(/undefined|NaN|null/) } })
  it('without the right to see money it says only what the trouble is', () => expect(titleOf(alert({ choices: [], facts: { n: 1 } }))).toBe('Clicks, no sale: Lamp'))
})

describe('what a button writes', () => {
  it('a budget waits for its Stop, and is held to the value that stood there', () => {
    const [s] = stepsOf(alert(), choice('budget_down'))
    expect(s!.req).toEqual({ method: 'PATCH', path: '/api/advertising/campaigns/c1', body: { dailyBudget: 7, expectedDailyBudget: 10, stopWindow: 'person', reason: 'Repair of an alert' } })
  })
  it('many bids and budgets are one press; very low bids go beside it, at once', () => {
    const steps = [...stepsOf(alert(), choice('budget_more')), ...stepsOf(alert(), choice('bids_down', { lines: ['t1', 't2'].map((id) => ({ id, name: id, campaign: null, now: eur(50), next: eur(40), more: null })) })), ...stepsOf(alert(), choice('bids_low'))]
    const bundles = bundlesOf(jobsOf(steps))
    expect(bundles.map((b) => [!!b.press, b.jobs.length])).toEqual([[true, 2], [false, 1]])
    expect(bundles[0]!.jobs[1]!.req.body.entries).toEqual([{ adTargetId: 't1', bidCents: 40 }, { adTargetId: 't2', bidCents: 40 }])
    expect(bundles[1]!.jobs[0]!.req.body).toEqual({ changes: [{ entityType: 'campaign', entityId: 'c1', kind: 'suppress' }] })
  })
  it('never a pause, never another bidding type, never an archive', () => {
    for (const r of ['bids_low', 'bids_down', 'give_back', 'budget_more', 'budget_down', 'month_more', 'drift_back', 'drift_keep', 'block', 'look'] as const) expect(JSON.stringify(stepsOf(alert({ facts: { planId: 'm1' } }), choice(r)).map((s) => [s.req, s.back]))).not.toMatch(/PAUSED|ARCHIVED|biddingStrategy|quantity/i)
  })
  it('eBay: the rate of one listing, with the way back; what somebody changed there goes back or is kept', () => {
    const a = alert({ channel: 'ebay', trouble: 'ebay_over_earn' }), line = { id: 'l1', name: 'Red lamp', campaign: { id: 'e1', name: 'Lamps' }, now: { unit: 'percent' as const, v: 14 }, next: { unit: 'percent' as const, v: 9 }, more: null }
    const [s] = stepsOf(a, choice('bids_down', { lines: [line] }))
    expect([s!.req.path, s!.req.body, s!.back!.body]).toEqual(['/api/ebay-ads/campaigns/e1/ad-rates', { items: [{ listingId: 'l1', ratePct: 9 }] }, { items: [{ listingId: 'l1', ratePct: 14 }] }])
    expect(stepsOf(a, choice('drift_keep', { lines: [{ ...line, id: 'e1|ad_rate|l1' }] }))[0]!.req.body).toEqual({ campaignId: 'e1', kind: 'ad_rate', listingId: 'l1', action: 'accept' })
  })
  it('"Repair all" leaves out what is a choice: slowing down a market, more money for a month, keeping what somebody changed', () => {
    expect(inAll(alert({ trouble: 'month_budget', choices: [choice('budget_down'), choice('month_more')] }))).toBeNull()
    expect(inAll(alert({ choices: [choice('look'), choice('block')] }))).toBeNull()
    expect(inAll(alert({ choices: [choice('drift_keep'), choice('drift_back')] }))?.repair).toBe('drift_back')
  })
  it('what is left out is said, with its reason', () => {
    const lower = (out: AdsTodayChoice['out']) => outWords(choice('bids_down', { out }))
    expect([lower({ other: 3, limit: 0, lately: 0 }), lower({ other: 0, limit: 1, lately: 12 }), outWords(choice('budget_more', { out: { other: 1, limit: 2, lately: 0 } })), lower(undefined)]).toEqual([
      '3 keywords of Sponsored Brands or Display are not in it: change them at Amazon.', '1 keyword is not in it: it cannot go lower inside your own limits. 12 keywords were lowered in the last 3 days: the numbers do not show it yet.',
      '1 campaign of Sponsored Brands or Display is not in it: change it at Amazon. 2 campaigns are not in it: they cannot go higher inside your own limits.', ''])
  })
  it('nothing left to lower: the way on says why', () => {
    const says = (trouble: AdsTodayAlert['trouble']) => repairWords(alert({ trouble }), choice('look', { lines: [], out: { other: 0, limit: 0, lately: 1 } })).says
    expect([says('too_expensive'), says('out_of_budget'), says('spend_jump')]).toEqual(['1 keyword was lowered in the last 3 days: the numbers do not show it yet.', '1 campaign was raised in the last 3 days: the numbers do not show it yet.', '1 campaign was lowered in the last 3 days: the numbers do not show it yet.'])
  })
  it('🔴 repaired is what went, and only after the question about the limits is answered', () => {
    const of = (...states: Happened[]) => markOf(states.map((state) => ({ state }) as Outcome))
    expect([of('on_its_way', 'on_its_way'), of('saved'), of('on_its_way', 'waits'), of('refused', 'refused'), of('waits'), of('on_its_way', 'refused', 'failed'), of('on_its_way', 'on_its_way', 'refused'), of('on_its_way', 'not_sent')]).toEqual(['fixed', 'fixed', null, null, null, null, 'fixed', 'fixed'])
    expect([of('stopped', 'not_sent'), of('back', 'back'), of('stopped', 'waits')]).toEqual(['open', 'open', null])
  })
  it('what goes at once is known before', () => expect([atOnce({ channel: 'amazon' }, choice('budget_more')), atOnce({ channel: 'amazon' }, choice('bids_down')), atOnce({ channel: 'amazon' }, choice('bids_low')), atOnce({ channel: 'amazon' }, choice('give_back')), atOnce({ channel: 'ebay' }, choice('bids_down'))]).toEqual([false, false, true, true, true]))
  it('a choice that only leads to a page is no button that writes', () => { expect([writes(choice('block')), writes(choice('look')), writes(choice('budget_more', { lines: [] })), writes(choice('budget_more'))]).toEqual([false, false, false, true]); expect(repairWords(alert(), choice('budget_down')).label).toBe('Lower 1 budget by 30%') })
})

describe('the health', () => {
  const alerts = (list: AdsTodayAlert[], unread: string[] = []): AdsTodayAlerts => ({ at: '', days: 7, alerts: list, fixed: [], quiet: [], unread, looked: { campaigns: 1, products: 1 } })
  const health = (p: Partial<AdsTodayHealth> = {}): AdsTodayHealth => ({ at: '', holds: [], helpers: [], rules: { steps: { OFF: 0, WATCH: 0, ASK: 1, AUTO: 1 }, looks: 9, failed: 0 }, unread: [], ...p })
  it('all well is 100; one trouble counts once, and each kind has its most', () => {
    expect(healthOf(alerts([]), health())).toEqual({ now: 100, pulls: [], unread: [] })
    expect(healthOf(alerts([alert(), alert({ id: 'b', serious: false })]), health())!.now).toBe(92)
    expect(healthOf(alerts(Array.from({ length: 9 }, (_, i) => alert({ id: String(i) }))), health())!.now).toBe(70)
  })
  it('one on quiet or repaired does not pull; one that is only seen still does', () => {
    const with_ = (state: 'seen' | 'quiet' | 'fixed') => healthOf(alerts([alert({ mark: { state, until: null, by: null, at: '' } })]), health())!.now
    expect([with_('quiet'), with_('fixed'), with_('seen')]).toEqual([100, 100, 94])
  })
  it('a part that was not read is named: the number is too good', () => { expect(healthOf(alerts([], ['stock']), health({ holds: null, unread: ['helpers'] }))!.unread).toEqual(['stock', 'helpers']); expect(healthOf(alerts([]), null)!.unread).toEqual(['stock and helpers']); expect(healthOf(null, health())).toBeNull() })
  it('the tile says what pulls most, and how many more there are', () => {
    const pulls = healthOf(alerts([alert(), alert({ id: 'b', serious: false })]), health({ rules: { steps: { OFF: 1, WATCH: 0, ASK: 0, AUTO: 0 }, looks: 500, failed: 101 } }))!.pulls
    expect([pullWords(pulls), pullWords(pulls.slice(0, 1)), pullWords([])]).toEqual(['−8 no rule runs alone, −7 looks that failed, and 2 more', '−6 serious alerts', ''])
  })
  it('no rule that runs alone, and many failed looks', () => expect(healthOf(alerts([]), health({ rules: { steps: { OFF: 1, WATCH: 0, ASK: 0, AUTO: 0 }, looks: 500, failed: 101 } }))!.now).toBe(85))
})

describe('when to warn me', () => {
  const of = (t: string) => LIMITS.find((l) => l.trouble === t)!
  it('a number as a person writes it, kept in its own unit', () => { expect([limitOf(of('no_sale'), '10'), limitText(of('no_sale'), 1000), limitOf(of('too_expensive'), '1,5'), limitOf(of('sales_drop'), '50')]).toEqual([1000, '10', 1.5, 50]) })
  it('one that makes no sense is not kept', () => { for (const [t, v] of [['no_sale', ''], ['no_sale', '-3'], ['sales_drop', '100'], ['out_of_budget', '15'], ['old_stock', 'many']] as const) expect(limitOf(of(t), v), `${t} ${v}`).toBeNull() })
  it('every kind of trouble stands in the list once', () => expect(LIMITS.map((l) => l.trouble).sort()).toEqual(Object.keys(TROUBLE).sort()))
})
it('the helpers of the chosen shops: with only eBay its rules, with only Amazon all others, and one that was not read stays so', () => {
  const h = { helpers: ['rules', 'brain', 'ebay', 'send'].map((id) => ({ id })) } as never, ids = (amazon: boolean, ebay: boolean) => ofShops(h, { amazon, ebay })!.helpers!.map((x) => x.id)
  expect([ids(false, true), ids(true, false), ids(true, true), ids(false, false)]).toEqual([['ebay'], ['rules', 'brain', 'send'], ['rules', 'brain', 'ebay', 'send'], ['rules', 'brain', 'ebay', 'send']])
  expect([ofShops(null, { amazon: false, ebay: true }), ofShops({ helpers: null } as never, { amazon: false, ebay: true })!.helpers]).toEqual([null, null])
})
