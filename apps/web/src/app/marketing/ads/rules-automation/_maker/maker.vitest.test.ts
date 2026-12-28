/** The words, the holds, the mode and the save of the rule maker. Pure; the page only draws what these say. */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { RULE_KINDS, type RuleMakerPlaces, type RuleTryAnswer, type RuleTryRow } from '@nexus/shared/ads-rule-maker'
import { PC_METRICS_RANK, pcMetricsFor } from '../_shared/PerformanceCriteria'
import { PROTECT_DAYS_MAX } from '../_shared/ruleBuilderValues'
import { daysRead } from './Live'
import { newDraft, partsOf, type DraftGroup, type RuleDraft } from './draft'
import { exactHeld, known, pathName, suggest, toExactOnly, withWaste } from './groups'
import { KINDS, MAKER_PATH, actOf, inSign, listHref, makerHref, metricOf, signOf } from './kinds'
import { autoState, beltFor, modeOf, modeToSend, type Gate } from './mode'
import { againstLimits, askSaid, columnsOf, funnelOf, lineWhy, missSaid, numberSaid, reasonOf, staySaid, whyOf } from './outcome'
import { holdOf, missing, numberProblems, partProblems, pathGap, wasteProblems, wrongCount } from './problems'
import { outside, outsideSaid } from './reach'
import { saveRule, type Send } from './save'
import { tryRunner, type TryState } from './tryRun'

const CAMP = (id: string, market = 'IT', program = 'SP') => ({ id, name: `Campaign ${id}`, marketplace: market, adProduct: program, targetingType: 'MANUAL', dailyBudget: 10 })
const ready = (kind: RuleDraft['kind'], patch: Partial<RuleDraft> = {}): RuleDraft => ({ ...newDraft(kind, 'IT'), name: 'Test', campaigns: [CAMP('a')], ...patch })
const group = (id: string, patch: Partial<DraftGroup> = {}): DraftGroup => ({ id, name: id, campaignId: `c-${id}`, campaignName: `Campaign ${id}`, status: 'ENABLED', adProduct: 'SP', portfolioId: null, look: true, types: { E: true, P: false, product: false }, paused: false, ...patch })
const hold = (d: RuleDraft, o = {}) => holdOf(d, { out: 0, noNumbers: false, noSource: [], ...o })

describe('the choices of each kind', () => {
  it('every number and every action the page before this one offered is still there', () => {
    for (const kind of RULE_KINDS) {
      expect([kind, KINDS[kind].metrics.map((m) => m.metric).sort()]).toEqual([kind, (kind === 'keyword-tracker' ? PC_METRICS_RANK : pcMetricsFor(kind)).map((m) => m.value).sort()])
    }
    const ops = (k: RuleDraft['kind']) => KINDS[k].acts.map((a) => a.op).sort()
    const bids = ['curBidTargetAcos', 'decAbs', 'decPct', 'enableTarget', 'incAbs', 'incPct', 'pauseTarget', 'revPerClick', 'set', 'setCpc', 'targetAcos']
    expect([ops('bid'), ops('sov'), ops('keyword-tracker')]).toEqual([bids, bids, bids])
    expect([ops('budget'), ops('placement')]).toEqual([['decAbs', 'decPct', 'incAbs', 'incPct', 'set'], ['decPct', 'incPct', 'set']])
    expect(Object.fromEntries(RULE_KINDS.map((k) => [k, KINDS[k].starters.length]))).toEqual({ bid: 5, budget: 3, placement: 3, 'keyword-harvesting': 3, 'negative-targeting': 3, sov: 2, 'keyword-tracker': 1 })
  })
  it('an unknown number or action of an old rule keeps its name and is not lost', () => {
    expect(metricOf(KINDS.bid, 'Moon phase')).toMatchObject({ metric: 'Moon phase', label: 'Moon phase' })
    expect(actOf(KINDS.budget, 'someday').words('5')).toBe('someday 5')
  })
  it('each kind has its address; a stored rule and a market travel with it', () => {
    expect(new Set(Object.values(MAKER_PATH)).size).toBe(7)
    expect(makerHref('sov', { ruleId: 'r 1' })).toBe('/marketing/ads/rules-automation/keyword-tracker/new-sov?ruleId=r+1')
    expect(makerHref('bid', { market: 'all' })).toBe('/marketing/ads/rules-automation/bid/new-bid')
  })
  it('goes back to the list of its kind, with the rule open and said once', () => {
    expect([listHref('bid'), listHref('sov'), listHref('keyword-harvesting')].map((h) => h.replace('/marketing/ads/rules-automation/', ''))).toEqual(['bid', 'keyword-tracker?view=rules', 'keyword-harvest?view=rules'])
    expect(listHref('negative-targeting', { rule: 'r1', saved: 'made' })).toBe('/marketing/ads/rules-automation/negative-targeting?view=rules&rule=r1&tab=overview&saved=made')
  })
  it('money has the sign of its market', () => {
    expect([signOf('UK'), signOf('IT'), signOf(''), inSign('€5 spent: bid to €0.05', '£')]).toEqual(['£', '€', '€', '£5 spent: bid to £0.05'])
  })
})

describe('what is missing and what is wrong', () => {
  it('says what is missing, then what is wrong, then nothing', () => {
    expect(missing(newDraft('bid'))).toEqual(['a name', 'a campaign'])
    expect(hold(newDraft('keyword-harvesting'))).toBe('Add a name and an ad group first')
    expect(hold(ready('bid'))).toBeNull()
    expect(hold(ready('bid'), { out: 2 })).toBe('Take out the 2 that this rule can never change')
    expect(hold(ready('keyword-tracker'), { noSource: ['Organic Rank'] })).toBe('“Place in normal results” has no numbers. Take this check out first')
    expect(hold(ready('keyword-tracker'), { noNumbers: true })).toMatch(/no search numbers yet/)
  })
  it('short red words, one under each box', () => {
    const d = ready('bid', { numbers: { ...newDraft('bid').numbers, low: '1.80', high: '1.50', writes: '2.5', things: '0', spend: 'x' } })
    expect(numberProblems(d)).toEqual({ high: 'This is under the lowest (€1.80). Raise this one or lower that one.', writes: 'A whole number, please', things: 'At least 1', spend: 'Write a number, for example 0.50' })
    expect(numberProblems(ready('bid', { numbers: { ...d.numbers, low: '0.04', high: '', writes: '', things: '10', spend: '5' } }))).toEqual({ low: 'A rule never bids under €0.05' })
    expect(numberProblems(ready('budget', { numbers: { ...d.numbers, low: '0.5', high: '', writes: '', things: '10', spend: '5' } }))).toEqual({ low: 'Amazon’s lowest is €1' })
    expect(numberProblems(ready('placement', { numbers: { ...d.numbers, low: '0', high: '901', writes: '', things: '10', spend: '5' } }))).toEqual({ high: 'Amazon’s highest is 900%' })
    expect(numberProblems(ready('negative-targeting', { numbers: { ...d.numbers, writes: '', things: '10', spend: '5', protect: String(PROTECT_DAYS_MAX + 1) } }))).toEqual({ protect: 'At most 365' })
    expect(numberProblems(ready('keyword-harvesting', { bidMode: 'fixed', numbers: { ...d.numbers, writes: '', things: '10', spend: '5', bidValue: '' } }))).toEqual({ bidValue: 'Write a number' })
  })
  it('a check and an action without a number, or with a wrong one', () => {
    const d = ready('bid'), [p] = d.parts, at = (x: object, y = {}) => partProblems(d, { ...p, ...y, checks: [{ ...p.checks[0], ...x }] })
    expect(at({ value: '' }).checks).toEqual(['ACoS: write a number, for example 10'])
    expect([at({}, { value: '101' }).act, at({}, { value: '' }).act, at({}, { value: '-1' }).act, at({}, { op: 'revPerClick', value: '' }).act]).toEqual(['At most 100%', 'Write a number', 'Not under 0', null])
    expect(wrongCount({ ...d, parts: [{ ...p, value: '1o', checks: [{ ...p.checks[0], value: '1o' }] }] })).toBe(2)
  })
  it('the safe test has its own bounds, only while it is on', () => {
    const d = ready('negative-targeting'), bad = { ...d.waste, on: true, windowDays: '7', minClicks: '0', cpaMultiple: '20' }
    expect(wasteProblems({ ...d, waste: bad })).toEqual({ windowDays: '14 to 87 days', minClicks: 'A whole number, 1 to 10,000', cpaMultiple: '0.5 to 10 times' })
    expect(wasteProblems({ ...d, waste: { ...bad, on: false } })).toEqual({})
  })
  it('a path that can do nothing says so, and holds nothing (a stored rule may have one)', () => {
    const d = ready('keyword-harvesting')
    expect([pathGap(d, []), pathGap(d, [group('a', { look: false })]), pathGap(d, [group('a', { types: { E: false, P: false, product: false } })]), pathGap(d, [group('a')])]).toEqual(['No ad group yet.', 'Tick “Look here” for at least one ad group.', 'Tick Exact or Phrase where the new keyword must go.', null])
    expect(hold({ ...d, paths: [{ key: 1, groups: [group('a', { look: false })] }] })).toBeNull()
  })
})

describe('places a rule can never change', () => {
  const at = known({ campaigns: [{ id: 'a', name: 'a', market: 'DE', program: 'SP' }, { id: 'c-g', name: 'g', market: 'FR', program: 'SP' }] } as unknown as RuleMakerPlaces)
  it('another market, or a kind of ad without places; judged on the campaign as it is now', () => {
    const d = ready('placement', { campaigns: [CAMP('a', 'IT'), CAMP('b', 'IT', 'SD'), CAMP('c', 'IT')] })
    expect(outside(d, at)).toEqual([{ id: 'a', why: 'in Germany' }, { id: 'b', why: 'Sponsored Display' }])
    expect(outsideSaid(outside(d, at))).toBe('1 is in Germany, 1 is Sponsored Display')
    expect(outside({ ...d, kind: 'bid', market: '' }, at)).toEqual([])
    expect(outside(ready('keyword-harvesting', { paths: [{ key: 1, groups: [group('g')] }] }), at)).toEqual([{ id: 'g', why: 'in France' }])
  })
})

describe('the ad groups Nexus suggests', () => {
  const camp = (id: string, name: string, spend: number, market = 'IT') => ({ id, name, market, program: 'SP' as const, status: 'ENABLED', targeting: 'MANUAL' as const, portfolioId: null, spendCents: spend })
  const ag = (id: string, campaignId: string, match: string, status = 'ENABLED') => ({ id, name: id, campaignId, status, match: match as 'exact' })
  const p: RuleMakerPlaces = {
    campaigns: [camp('auto', 'Boot auto', 500), camp('broad', 'Boot broad', 900), camp('ex', 'Boot exact', 100), camp('brand', 'Boot brand', 9000), camp('de', 'Boot DE', 50, 'DE'), camp('alone', 'Hat broad', 9999)],
    adGroups: [ag('g-auto', 'auto', 'auto'), ag('g-broad', 'broad', 'broad'), ag('g-ex', 'ex', 'exact'), ag('g-brand', 'brand', 'exact'), ag('g-de', 'de', 'exact'), ag('g-off', 'broad', 'phrase', 'PAUSED'), ag('g-hat', 'alone', 'broad')],
    portfolios: [], protectedWords: 0, readsUntil: { sp: '2026-03-10', other: '2026-03-03' },
    products: [{ id: 'boot', sku: 'B', name: 'Boot', variations: 2, campaignIds: ['auto', 'broad', 'ex', 'brand', 'de'] }, { id: 'hat', sku: 'H', name: 'Hat', variations: 1, campaignIds: ['alone'] }],
  }
  it('a harvest: from the automatic, broad and phrase ones to the exact one of the same line and market, never the brand first', () => {
    const s = suggest('keyword-harvesting', p, 'IT')
    expect(s.paths[0].groups.map((g) => [g.id, g.look, g.types.E])).toEqual([['g-broad', true, false], ['g-auto', true, false], ['g-ex', false, true]])
    expect([s.used, s.of]).toEqual([1, 1])
    expect(pathName(s.paths[0], 0, p)).toBe('Boot')
    expect(pathName({ key: 1, groups: [group('x')] }, 1, p)).toBe('Path 2')
  })
  it('a negative rule: one list to look in, exact blocks only; nothing found is nothing changed', () => {
    expect(suggest('negative-targeting', p, '').paths).toHaveLength(1)
    expect(suggest('negative-targeting', p, '').paths[0].groups.map((g) => [g.id, g.types])).toEqual([['g-broad', { P: false, E: true, product: false }], ['g-auto', { P: false, E: true, product: false }], ['g-hat', { P: false, E: true, product: false }]])
    expect(suggest('keyword-harvesting', p, 'FR')).toEqual({ paths: [], used: 0, of: 0 })
  })
})

describe('"Stop waste alone"', () => {
  const start = ready('negative-targeting', { paths: [{ key: 7, groups: [group('a', { types: { E: false, P: true, product: true } }), group('b')] }] }), on = { ...start.waste, on: true }
  it('blocks exact words only while it is on, and gives the ticks back exactly', () => {
    const x = withWaste(start, on, new Map())
    expect(x.d.paths[0].groups.map((g) => g.types)).toEqual([{ E: true, P: false, product: false }, { E: true, P: false, product: false }])
    expect(exactHeld(x.d)).toBe(true)
    const back = withWaste(x.d, { ...on, on: false }, x.before)
    expect(back.d.paths).toEqual(start.paths)
    expect(withWaste(x.d, { ...on, kind: 'PAUSE_KEYWORD' }, x.before).d.paths).toEqual(start.paths)
  })
  it('a stored rule with a phrase keeps it until a person clears it', () => {
    const d = { ...start, waste: on }
    expect(exactHeld(d)).toBe(false)
    expect(exactHeld({ ...d, paths: toExactOnly(d.paths, new Map()).paths })).toBe(true)
  })
})

describe('the mode', () => {
  const gate = (days: number, checks: number, finds: number, open = false, live = true): Gate => ({ gateOpen: open, daysInDryRun: days, observationDaysRequired: 14, checks: [
    { id: 'RULE_ENABLED', label: '', detail: 'Enabled', passed: true }, { id: 'OBSERVATION_WINDOW', label: '', detail: `${days} days`, passed: days >= 14 }, { id: 'HAS_EVALUATIONS', label: '', detail: `${checks} evaluations`, passed: checks >= 10 },
    { id: 'HAS_MATCHES', label: '', detail: finds ? `${finds} matches` : 'Zero matches', passed: finds >= 1 }, { id: 'LIVE_MODE_ENV', label: '', detail: '', passed: live },
  ] })
  it('is what the rule really does today', () => {
    const rule = (autonomyLevel: string, control: string, enabled = true) => modeOf({ enabled, autonomyLevel, actions: [{ control }] })
    expect([rule('AUTO', 'automate'), rule('AUTO', 'manual'), rule('PROPOSE', 'automate'), rule('OBSERVE', 'automate'), rule('OBSERVE', 'manual'), rule('AUTO', 'automate', false)]).toEqual(['AUTO', 'ASK', 'ASK', 'WATCH', 'ASK', 'OFF'])
    expect([beltFor('OFF'), beltFor('WATCH'), beltFor('ASK'), beltFor('AUTO')]).toEqual([null, 'automate', 'manual', 'automate'])
  })
  it('a new rule is born off, so "Off" asks for nothing; a change asks only when it is another mode', () => {
    expect([modeToSend('OFF', null), modeToSend('ASK', null), modeToSend('ASK', 'ASK'), modeToSend('OFF', 'ASK'), modeToSend('AUTO', 'ASK')]).toEqual([null, 'ASK', null, 'OFF', 'AUTO'])
    // Never Auto for a new one, whatever the page holds.
    expect(modeToSend('AUTO', null)).toBe('ASK')
  })
  it('Auto stays closed until the server opens it, and says how far the rule is', () => {
    expect(autoState({ was: null, gate: null })).toMatchObject({ open: false, says: null, progress: 0 })
    expect(autoState({ was: 'ASK', gate: null }).open).toBe(false)
    expect(autoState({ was: 'ASK', gate: 'notRead' })).toMatchObject({ open: false, says: expect.stringMatching(/could not read/) })
    expect(autoState({ was: 'ASK', gate: gate(9, 6, 1) })).toMatchObject({ open: false, says: expect.stringMatching(/Now: 9 days, 6 checks, 1 find\.$/), progress: 75 })
    // Its own proof is there, but the server still says no: closed.
    expect(autoState({ was: 'ASK', gate: gate(20, 40, 3, false, false) })).toMatchObject({ open: false, ready: true })
    expect(autoState({ was: 'ASK', gate: gate(20, 40, 3, true) }).open).toBe(true)
    expect(autoState({ was: 'AUTO', gate: null }).open).toBe(true)
  })
  it('a negative rule: only its safe part may, and it says which', () => {
    expect(autoState({ was: 'AUTO', gate: null, held: 'Closed.' })).toMatchObject({ open: false, says: 'Closed.', progress: null })
    expect(autoState({ was: null, gate: null, only: 'Only for “Stop waste alone”.' }).says).toMatch(/^Only for “Stop waste alone”\. Opens when/)
  })
})

describe('saving', () => {
  const run = async (answers: Array<{ ok: boolean; status?: number; body?: unknown } | 'gone'>, o: Partial<Parameters<typeof saveRule>[1]> = {}) => {
    const sent: string[] = []
    const send: Send = async (method, path, body) => { sent.push(`${method} ${path} ${JSON.stringify(body)}`); const a = answers.shift(); if (!a || a === 'gone') throw new Error('gone'); return { status: a.ok ? 200 : 400, body: {}, ...a } }
    return { out: await saveRule(send, { kind: 'bid', id: null, body: { name: 'x' }, mode: 'ASK', was: null, ...o }), sent }
  }
  const made = { ok: true, body: { rule: { id: 'new' } } }
  it('a new rule: made, then its mode; Off asks for no mode', async () => {
    expect(await run([made, { ok: true }])).toEqual({ sent: ['POST automation-rules {"name":"x"}', 'PATCH autonomy/rules/new {"level":"PROPOSE"}'], out: { id: 'new', mode: 'ASK', saved: true, notice: null } })
    expect((await run([made], { mode: 'OFF' })).sent).toHaveLength(1)
    expect((await run([made, { ok: true, body: { results: [{ ok: true }] } }], { kind: 'keyword-harvesting', mode: 'WATCH' })).sent[1]).toBe('POST harvest/rules/mode {"ids":["new"],"mode":"WATCH"}')
  })
  it('a changed rule: one request when the mode stays; a lower mode goes first', async () => {
    expect((await run([{ ok: true }], { id: 'r', mode: 'AUTO', was: 'AUTO' })).sent).toEqual(['PATCH automation-rules/r {"name":"x"}'])
    expect((await run([{ ok: true }, { ok: true }], { id: 'r', mode: 'OFF', was: 'ASK' })).sent).toEqual(['PATCH autonomy/rules/r {"level":"OFF"}', 'PATCH automation-rules/r {"name":"x"}'])
  })
  it('a refusal is said in the server\'s own words, each one on its line', async () => {
    const { out, sent } = await run([{ ok: false, body: { error: 'One. Two.', problems: ['One.', 'Two.'] } }])
    expect(sent).toHaveLength(1)
    expect(out).toMatchObject({ saved: false, notice: { kind: 'refused', title: 'The rule was not created', text: 'The server names 2 things:', problems: ['One.', 'Two.'] } })
  })
  it('the mode is refused: the rule is saved, and the next press changes the same rule', async () => {
    const { out } = await run([made, { ok: false, status: 409, body: { error: 'gate_not_open', message: 'The rule is 9 days old.' } }])
    expect(out).toMatchObject({ id: 'new', saved: true, mode: null, notice: { kind: 'off', text: 'The mode did not change. The rule does nothing until you turn it on. The server says: The rule is 9 days old.' } })
    expect((await run([{ ok: true }, { ok: false, status: 409, body: { error: 'gate_not_open', message: 'Not yet, please.' } }], { id: 'r', mode: 'AUTO', was: 'ASK' })).out.notice).toMatchObject({ kind: 'mode', title: 'Your changes are saved, but the mode is still Ask me' })
    expect((await run([made, { ok: true, body: { results: [{ ok: false, error: 'Not this one, sorry.' }] } }], { kind: 'keyword-harvesting' })).out.notice).toMatchObject({ kind: 'off', text: expect.stringMatching(/Not this one, sorry\.$/) })
  })
  it('no answer is not a refusal: the page says what it does not know', async () => {
    expect((await run(['gone'])).out).toMatchObject({ saved: false, notice: { kind: 'noAnswer' } })
    expect((await run([made, 'gone'])).out).toMatchObject({ saved: true, id: 'new', notice: { kind: 'modeNoAnswer' } })
  })
})

describe('the test while a person types', () => {
  const make = () => {
    vi.useFakeTimers()
    const asked: Array<{ body: string; signal: AbortSignal; answer: (s: TryState) => void; fail: () => void }> = [], seen: TryState[] = []
    const r = tryRunner((body, signal) => new Promise((answer, fail) => { asked.push({ body, signal, answer, fail: () => fail(new Error('x')) }) }), (s) => seen.push(s), 400)
    return { r, asked, seen, last: () => seen[seen.length - 1] }
  }
  const answer = (n: number): TryState => ({ state: 'ready', answer: { changes: n } as RuleTryAnswer })
  it('asks once after the last key, stops the one before, and never shows an old answer', async () => {
    const t = make()
    t.r.put('1'); vi.advanceTimersByTime(300); t.r.put('2'); vi.advanceTimersByTime(300)
    expect(t.asked).toHaveLength(0)
    vi.advanceTimersByTime(100)
    expect(t.asked.map((a) => a.body)).toEqual(['2'])
    t.r.put('3')
    expect([t.asked[0].signal.aborted, t.last()]).toEqual([true, { state: 'reading' }])
    vi.advanceTimersByTime(400)
    t.asked[1].answer(answer(3)); t.asked[0].answer(answer(2))
    await vi.runAllTimersAsync()
    expect(t.last()).toEqual(answer(3))
    vi.useRealTimers()
  })
  it('the same rule is not asked twice; a failure is said, and "Try again" asks at once', async () => {
    const t = make()
    t.r.put('1'); vi.advanceTimersByTime(400); t.r.put('1'); vi.advanceTimersByTime(400)
    expect(t.asked).toHaveLength(1)
    t.asked[0].fail(); await vi.runAllTimersAsync()
    expect(t.last()).toEqual({ state: 'notRead' })
    t.r.again()
    expect(t.asked).toHaveLength(2)
    t.r.put(null)
    expect([t.last(), t.asked[1].signal.aborted]).toEqual([{ state: 'none' }, true])
    vi.useRealTimers()
  })
})

describe('what the test says', () => {
  const answer = (x: Partial<RuleTryAnswer> = {}): RuleTryAnswer => ({ ok: true, kind: 'bid', readAt: '', days: 14, total: 100, seen: 40, inMarket: 30, fits: 5, workedOut: 5, changes: 4, stays: 1, noAnswer: 0, asks: 0, low: 0, misses: [], rows: [], more: 0, others: [], schedules: 0, weeks: [], noSource: null, ...x })
  const why = (x: Partial<RuleTryAnswer>, o = {}) => whyOf({ state: 'ready', answer: answer(x) }, { wrong: false, picked: 3, ...o })
  it('names the first reason why nothing is found', () => {
    expect([why({}), why({ fits: 0 }), why({ inMarket: 0 }), why({ seen: 0 }), why({ seen: 0, kind: 'sov' }), why({ noSource: 'Organic Rank' }), why({}, { wrong: true }), why({}, { picked: 0 })]).toEqual([null, 'fit', 'market', 'bar', 'numbers', 'source', 'wrong', 'pick'])
    expect([whyOf({ state: 'reading' }, { wrong: false, picked: 1 }), whyOf({ state: 'notRead' }, { wrong: false, picked: 1 })]).toEqual([null, 'notRead'])
  })
  it('one sentence and one button for each', () => {
    const say = (w: Parameters<typeof reasonOf>[1], days = 14) => reasonOf(KINDS.bid, w, { answer: answer({ seen: 0 }), market: 'Italy', days, daysMay: true })
    expect(say('bar')).toEqual({ title: 'None of them had a click', text: 'None of the 100 keywords had a click in these 14 days, so Nexus never looks at them. Your checks are not the problem.', fix: 'Look at 90 days' })
    expect(say('bar', 90).fix).toBeUndefined()
    expect(reasonOf(KINDS.bid, 'bar', { answer: answer({ total: 0, seen: 0 }), market: '', days: 14, daysMay: true })).toMatchObject({ title: 'No keywords here', fix: 'Change campaigns' })
    expect(say('market').title).toBe('None of them is in Italy')
  })
  it('the way of the numbers ends at the first empty step', () => {
    expect(funnelOf(KINDS.bid, answer(), 'Italy')).toEqual({ stop: -1, steps: [{ n: 100, words: 'keywords in your campaigns' }, { n: 40, words: 'had a click' }, { n: 30, words: 'are in Italy' }, { n: 5, words: 'fit your checks' }] })
    expect(funnelOf(KINDS.bid, answer({ seen: 0, inMarket: 0, fits: 0 }), 'Italy').steps).toHaveLength(2)
  })
  it('no number is a dash, never a zero', () => {
    expect([numberSaid(KINDS.bid, 'ACOS', null, '€'), numberSaid(KINDS.bid, 'ACOS', 48.2, '€'), numberSaid(KINDS.sov, 'Share of Voice', 0.43, '€'), numberSaid(KINDS.bid, 'Spend', 1234.5, '£'), numberSaid(KINDS.bid, 'ROAS', 4.125, '€')]).toEqual(['–', '48%', '0.43%', '£1,234.50', '4.13'])
  })
  it('why a line is here, why it stays, why it asks', () => {
    const row = (x: Partial<RuleTryRow>): RuleTryRow => ({ id: 'k', name: 'k', campaign: 'c', market: 'IT', part: 0, reads: { ACOS: 48, Clicks: 1, Sales: 0, Spend: 5.5 }, ...x })
    expect(lineWhy(KINDS.bid, row({}), [{ metric: 'ACOS' }, { metric: 'Clicks' }, { metric: 'Sales' }], '€')).toBe('ACoS 48%, 1 click, no sale')
    expect([staySaid(KINDS.bid, row({ stays: 'noAnswer' })), staySaid(KINDS['negative-targeting'], row({ stays: 'there' })), staySaid(KINDS.bid, row({ stays: 'closed', words: 'The server says so.' }))]).toEqual(['No answer: no sale in these days', 'Blocked already', 'The server says so.'])
    expect([askSaid('"x" is a keyword of ours where the negative would land'), askSaid('Another reason.')]).toEqual(['It is one of our keywords', 'Another reason.'])
    expect(columnsOf(KINDS.bid, [{ checks: [{ metric: 'Sales', op: 'eq', value: '0' }, { metric: 'Clicks', op: 'gte', value: '5' }] }], row({})).map((c) => c.key)).toEqual(['ACOS', 'Clicks'])
    expect(missSaid(KINDS.placement, { key: 'ros:ACOS', metric: 'ACOS', scope: 'ros', op: 'gt', value: '35', none: 2, no: 3 }, '€')).toEqual([{ n: 3, words: 'ACoS not over 35% in rest of search' }, { n: 2, words: 'no sale, so no ACoS in rest of search' }])
  })
  it('a limit that pulls a line the other way is said before the rule is saved', () => {
    const rows = [{ part: 0, nowCents: 6000, nextCents: 4000 }, { part: 0, nowCents: 1000, nextCents: 1200 }, { part: 1, nowCents: 100, nextCents: 300 }, { part: 0, nowCents: 6000, nextCents: 4000, stays: 'same' }].map((r) => ({ id: '', name: '', campaign: null, market: null, reads: {}, ...r })) as RuleTryRow[]
    expect(againstLimits(rows, [{ op: 'incPct' }, { op: 'decPct' }])).toEqual({ down: 1, up: 1 })
    expect(againstLimits(rows, [{ op: 'set' }, { op: 'targetAcos' }])).toEqual({ down: 0, up: 0 })
  })
  it('the days a rule reads, the newest one last', () => {
    expect([daysRead(14, '2026-12-16'), daysRead(30, '2026-12-16'), daysRead(7, '2027-01-03')]).toEqual(['3 to 16 December', '17 November to 16 December', '28 December to 3 January'])
  })
})

describe('the page itself', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')
  it('asks nothing from a shop: it reads, tests, saves a rule and sets its mode', () => {
    const all = ['api.ts', 'save.ts', 'tryRun.ts', 'RuleMaker.tsx', 'RuleMakerPage.tsx', 'Windows.tsx', 'Places.tsx'].map(read).join('\n')
    const paths = [...all.matchAll(/(?:send\('(?:POST|PATCH)', |remove\()[`'"]([\w/-]+)/g)].map((m) => m[1])
    expect([...new Set(paths)].sort()).toEqual(['automation-rules/', 'autonomy/rules/', 'harvest/rules/mode', 'rule-templates', 'rule-templates/'].filter((p) => paths.includes(p)).sort())
    expect(all).not.toMatch(/\/campaigns|\/bids|\/budgets/)
  })
  it('every first part is a ready rule', () => { for (const k of RULE_KINDS) expect(partsOf(KINDS[k].starters[0])[0].checks).toEqual(KINDS[k].starters[0].checks) })
})
