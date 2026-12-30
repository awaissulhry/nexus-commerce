import { describe, expect, it } from 'vitest'
import type { AdsRoomHelper } from '@nexus/shared/ads-room'
import type { ClaudeRule } from '@/app/settings/ai/claude/claudeWords'
import { CLAUDE_AD_TOOLS } from '../claudeKinds'
import { byJob, changeOf, claudeLines, claudeNow, claudeSays, closedWords, ENGINE, fits, headOf, heldWords, inPlaces, logOf, mixOf, nameOf, NONE, NOT_TAKEN, pick, pickMany, runSays, startSays, tidy, told, underName } from './model'

const h = (o: Partial<AdsRoomHelper> = {}): AdsRoomHelper => ({
  id: 'rule:a', job: 'bids', kind: 'rule', channel: 'amazon', name: 'Too expensive', key: null, step: 'ASK', steps: ['OFF', 'WATCH', 'ASK'], switchedAt: 'rule', closed: { why: 'proof', daysLeft: 5 }, atMost: null, onlyTells: false, canAsk: true,
  reach: { n: 21, of: 174 }, market: 'IT', perDay: 10, lastAt: '2026-12-26T06:00:00Z', week: 3, waits: 2, trouble: null, ready: false, madeBy: 'person', order: 100, href: '/x', rule: null, ...o,
})
const on = { step: 'AUTO' as const, stopped: false, why: null, by: null, since: null, bySelf: false }, tool = (name: string, level: ClaudeRule['level']) => ({ name, level }) as ClaudeRule

describe('what stands in the list', () => {
  it('reach and limit under the name; no campaign is said in red, and never as "all"', () => {
    expect(underName(h(), 174)).toEqual({ words: '21 of 174 campaigns', more: 'at most 10 a day' }); expect(underName(h({ reach: { n: 0, of: 174 } }), 174)).toEqual({ words: '0 campaigns. It can do nothing', bad: true }); expect(underName(h({ reach: null, perDay: null }), 174)).toEqual({ words: 'All campaigns' })
    // What the budget guard holds off at a month limit, and what brings it back.
    const guard = h({ kind: 'nexus', key: 'budget-enforce', reach: null, perDay: null, holds: { n: 2, until: '2027-01-01' } }); expect([underName(guard, 174).words, underName(guard, 174, true).words]).toEqual(['It paused 2 campaigns at the month limit, until 1 Jan', 'It paused 2 campaigns at the month limit, and brings them back only after you press Start'])
    expect(underName(h({ kind: 'nexus', key: 'auto-bid', reach: null, perDay: null }), 174).words).toBe(ENGINE['auto-bid']!.says); expect(underName(h({ kind: 'seen', reach: null }), 174).words).toMatch(/no switch/)
  })
  it('a helper of Nexus has a plain name; one that nobody named here keeps its own', () => { expect(nameOf(h({ key: 'budget-enforce', name: 'Budget enforcement' }))).toBe('Month budget'); expect(nameOf(h({ key: 'new-one', name: 'New one' }))).toBe('New one') })
  it('why a step is closed, in one line and in one sentence', () => {
    expect(closedWords({ why: 'proof', daysLeft: 1 }, h())!.short).toBe('Auto opens in 1 day'); expect(closedWords({ why: 'proof', daysLeft: 0 }, h())!.short).toBe('Auto is still closed'); expect(closedWords(null, h())).toBeNull()
    for (const why of ['cannot_ask', 'only_two', 'no_watch', 'no_words', 'server', 'own_yes', 'plan_sets_it', 'person_decides'] as const) expect(closedWords({ why }, h())!.why, why).toMatch(/\.$/)
  })
  it('what holds it now, only when something does', () => { expect(heldWords({ step: 'ASK', held: 'dial_ask' }, 'amazon', 'AUTO')).toBe('Now it asks: Amazon is on Ask me'); expect(heldWords({ step: 'OFF', held: 'stopped' }, 'ebay', 'AUTO')).toBe('Now stopped'); expect(heldWords({ step: 'ASK', held: null }, 'amazon', 'ASK')).toBeNull() })
  it('how many stand where, who goes furthest first', () => expect(mixOf(['OFF', 'ASK', 'AUTO', 'ASK'])).toEqual([{ step: 'AUTO', n: 1 }, { step: 'ASK', n: 2 }, { step: 'OFF', n: 1 }]))
  it('the jobs keep their order, and a job without a helper is no line', () => expect(byJob([h({ id: 'x', job: 'guards' }), h()]).map((g) => g.job)).toEqual(['bids', 'guards']))
})
describe('the choice of a person', () => {
  it('search, kind, market, what it may do now, and the tiles', () => {
    const f = (o: object, now: 'ASK' | 'AUTO' | 'OFF' = 'ASK', x: Partial<AdsRoomHelper> = {}, show: Parameters<typeof fits>[3] = null) => fits(h(x), now, { ...NONE, ...o }, show)
    expect([f({ q: 'EXPENSIVE' }), f({ q: 'gloves' }), f({ kind: ['plan'] }), f({ market: ['DE'] }), f({ market: ['DE'] }, 'ASK', { market: null }), f({ now: ['AUTO'] }), f({ reach: 'trouble' }), f({ by: 'nexus' })]).toEqual([true, false, false, false, true, false, false, false])
    expect([f({}, 'AUTO', {}, 'AUTO'), f({}, 'AUTO', { onlyTells: true }, 'AUTO'), f({}, 'AUTO', { onlyTells: true }, 'quiet'), f({}, 'OFF', {}, 'quiet')]).toEqual([true, false, true, true])
  })
  it('the bar "Where": a helper of all markets works in each, UK and GB are one, the guards of Nexus always stand there', () => {
    const at = { amazon: { on: true, markets: ['UK'] }, ebay: { on: false, markets: null } }
    expect([h(), h({ market: 'GB' }), h({ market: null }), h({ channel: 'ebay' })].map((x) => inPlaces(x, at))).toEqual([false, true, true, false]); expect(inPlaces(h({ kind: 'nexus', job: 'guards', market: null }), { amazon: { on: false, markets: null }, ebay: { on: true, markets: null } })).toBe(true)
  })
})
describe('what is picked and not saved', () => {
  it('a closed step cannot be picked; the step of now takes it out of the draft', () => { expect(pick({}, h(), 'AUTO')).toEqual({}); expect(pick({}, h(), 'WATCH')).toEqual({ 'rule:a': 'WATCH' }); expect(pick({ 'rule:a': 'WATCH' }, h(), 'ASK')).toEqual({}) })
  it('for many: those that may, the others stay', () => expect(pickMany({}, [h(), h({ id: 'rule:b', steps: ['OFF', 'WATCH', 'ASK', 'AUTO'] })], 'AUTO')).toEqual({ 'rule:b': 'AUTO' }))
  it('after a new reading what is saved, gone or closed leaves the draft', () => { const d = { 'rule:a': 'WATCH' as const, gone: 'OFF' as const }; expect(tidy(d, [h()])).toEqual({ 'rule:a': 'WATCH' }); expect(tidy({ 'rule:a': 'WATCH' }, [h({ step: 'WATCH' })])).toEqual({}); const same = { 'rule:a': 'WATCH' as const }; expect(tidy(same, [h()])).toBe(same) })
  it('Auto needs the tick, and the line says what it will do; one that only tells needs none', () => {
    expect(changeOf(h(), 'AUTO', on)).toMatchObject({ now: 'Ask me', next: 'Auto', raise: true, note: 'Changes 21 campaigns by itself, at most 10 times a day' }); expect(changeOf(h({ onlyTells: true }), 'AUTO', on).raise).toBeUndefined()
    expect(changeOf(h(), 'AUTO', { ...on, step: 'ASK' }).note).toMatch(/Now it asks: Amazon is on Ask me$/); expect(changeOf(h({ key: 'budget-enforce', kind: 'nexus' }), 'OFF', on).note).toBe('Nobody stops a month that goes over its money')
  })
})
it('a setting of the server is never shown by its name', () => {
  for (const said of ['NEXUS_ENABLE_RANK_DEFEND is not 1', 'NEXUS_ENABLE_AMAZON_ADS_CRON is off.']) { expect(told(said)).toBe('The server keeps it off'); expect(told(said, NOT_TAKEN)).toBe('Nexus did not take it') }
  expect(told('Hourly bid plans (NEXUS_ENABLE_AMAZON_ADS_CRON is off — the whole ads fleet is dormant).')).toBe('Hourly bid plans'); expect(told('12 changed, 3 asked')).toBe('12 changed, 3 asked')
})
it('"Run now" says what it still does while its shop only asks, or is stopped, and asks for the tick then', () => {
  const run = (key: string | null, step: 'AUTO' | 'WATCH', now: { step: 'OFF' | 'WATCH' | 'ASK' | 'AUTO'; held: 'stopped' | 'dial_watch' | null }, onlyTells = false) => runSays({ key, onlyTells }, step, now), asks = { step: 'WATCH' as const, held: 'dial_watch' as const }, stopped = { step: 'OFF' as const, held: 'stopped' as const }
  expect(run('budget-enforce', 'AUTO', asks)).toEqual({ says: 'It changes nothing new by itself now. It still gives back the bids that it had put low.', ask: true }); expect(run('budget-schedules', 'AUTO', asks).says).toContain('gives back a budget'); expect(run('rank-defend', 'AUTO', stopped)).toMatchObject({ says: expect.stringContaining('put bids to the lowest'), ask: true })
  for (const no of [run('budget-schedules', 'AUTO', stopped), run('budget-enforce', 'WATCH', { step: 'WATCH', held: null }), run('auto-bid', 'AUTO', asks), run(null, 'AUTO', { step: 'AUTO', held: null }, true)]) expect(no).toEqual({ says: 'It does not change your ads by itself.', ask: false }); expect(run('auto-bid', 'AUTO', { step: 'AUTO', held: null }).ask).toBe(true)
})
it('one shop started again: what begins, by the step of its switch', () => { expect(startSays('amazon', 'AUTO').map((x) => x[1])).toEqual(['Work alone if they are on Auto', 'Go back to the old bid', 'Still wait for you']); expect(startSays('ebay', 'ASK').map((x) => x[0])).toEqual(['Rules of eBay', 'Your own changes on eBay', 'Questions that wait']); expect(startSays('amazon', 'OFF')[0]![1]).toContain('Stay quiet') })
describe('Claude', () => {
  it('every kind of the ads stands in one of the four lines, also one that is new', () => { const rules = { tools: CLAUDE_AD_TOOLS.map((t) => tool(t.tool, 'ask')).concat(tool('send-buyer-message', 'ask')) }, lines = claudeLines(rules); expect(lines).toHaveLength(4); expect(lines.flatMap((l) => l.tools.map((t) => t.name)).sort()).toEqual(CLAUDE_AD_TOOLS.map((t) => t.tool).sort()); expect(claudeLines(null)).toEqual([]) })
  it('says how many ask, and what a pause does', () => { expect(claudeSays([tool('a', 'ask'), tool('b', 'ask'), tool('c', 'watch')])).toBe('2 ask you, 1 is watched'); expect(claudeSays([tool('a', 'off'), tool('b', 'off')])).toBe('All 2 are off'); expect(claudeNow(tool('a', 'auto'), true)).toBe('ASK'); expect(claudeNow(tool('a', 'auto'), false)).toBe('AUTO') })
})
describe('the card on top', () => {
  const a = { ...on, test: false, serverStop: false }, n = { alone: 3, ask: 2, today: 142 }
  it('on, held, stopped, and never "on" about something nobody could read', () => {
    expect(headOf({ amazon: a, ebay: on }, n, null)).toMatchObject({ tone: 'on', title: 'Nexus is on' }); expect(headOf({ amazon: a, ebay: { ...on, step: 'ASK' } }, n, null)).toMatchObject({ tone: 'held', title: 'Nexus is on. eBay asks you first' })
    expect(headOf({ amazon: null, ebay: on }, n, null)).toMatchObject({ tone: 'unread', title: 'Not sure if Amazon is on' }); expect(headOf(null, null, null).tone).toBe('unread'); expect(headOf({ amazon: { ...a, serverStop: true }, ebay: on }, n, null).tone).toBe('stopped')
    const s = { stopped: true, by: 'Bea', why: 'too much' }; expect(headOf({ amazon: { ...a, ...s }, ebay: { ...on, ...s } }, n, 'today 10:42')).toMatchObject({ tone: 'stopped', title: 'Everything is stopped' }); expect(headOf({ amazon: { ...a, ...s }, ebay: on }, n, 'today 10:42')).toMatchObject({ tone: 'held', title: 'Amazon is stopped, eBay is on', says: expect.stringMatching(/^By Bea, today 10:42: too much\./) })
  })
  it('one shop stopped: its own words. On eBay nothing changes until Start; on Amazon a bid may still go down', () => {
    const s = { stopped: true, by: 'Bea', why: 'too much' }, says = (amazon: object, ebay: object) => headOf({ amazon: { ...a, ...amazon }, ebay: { ...on, ...ebay } }, n, 'today 10:42').says, AMAZON = /[Bb]ids may still go down.*[Ll]ow bids come back after you press Start/
    const ebay = says({}, s); expect(ebay).toMatch(/^By Bea, today 10:42: too much\. Nothing changes on eBay until you press Start, not even by you\. The ads go on\.$/); expect(ebay).not.toMatch(/[Bb]ids/)
    const amazon = says(s, {}); expect(amazon).toMatch(AMAZON); expect(amazon).not.toContain('eBay')
    const both = says(s, s); expect(both).toMatch(AMAZON); expect(both).toMatch(/On eBay nothing changes until then, not even by you/)
  })
})
it('where the change log shows what one of them did, and where it cannot say which', () => { expect(logOf(h())).toEqual({ query: 'by=a', exact: true }); expect(logOf(h({ channel: 'ebay', id: 'ebay:x' }))).toMatchObject({ exact: false }); expect(logOf(h({ kind: 'nexus', key: 'tos-defense', id: 'engine:tos-defense' }))).toEqual({ query: 'by=tos%20defense', exact: true }); expect(logOf(h({ kind: 'brain', key: 'bid-brain' }))).toEqual({ query: 'maker=brain', exact: false }) })
