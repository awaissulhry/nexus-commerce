import { describe, expect, it } from 'vitest'
import { adSaid, stillEmpty, withCampaigns, worksAlone, type RuleNow, gapShut, rulesWords } from './gaps'

describe('start ads: what each listing got', () => {
  // The answer of the server as it is: the listing stands in `key`.
  const said = [
    { key: '900', ok: false, blocked: 'rate 30% exceeds break-even 6% (pass an explicit override with a reason to force)' },
    { key: '901', ok: false, error: 'ad rate must be between 2% and 100%' },
    { key: '902', ok: true, id: 'a1' },
    { key: '903', ok: true, warning: 'already in this campaign — skipped' },
    { key: '904', ok: true, warning: 'break-even unknown (no cost) — margin not verified' },
  ]
  it('a refused one is never a good one, and says why', () => {
    expect(adSaid('900', said, 'Lamps')).toEqual({ ok: false, words: '30% is over what a sale earns, 6%. Type a lower rate' })
    expect(adSaid('905', [{ key: '905', ok: false, blocked: 'rate 30% exceeds break-even (pass an explicit override with a reason to force)' }], 'Lamps').words).toBe('30% is over what a sale earns. Type a lower rate')
    expect(adSaid('901', said, 'Lamps').ok).toBe(false); expect(adSaid('901', said, 'Lamps').words).toMatch(/2% and 100%/)
  })
  it('one that the answer does not name is not good either', () => {
    expect(adSaid('999', said, 'Lamps')).toEqual({ ok: false, words: 'No answer for this one. Look at the campaign before you start it again' })
    expect(adSaid('900', undefined, 'Lamps').ok).toBe(false)
  })
  it('one that went, one that was there, one that nobody can count', () => {
    expect(adSaid('902', said, 'Lamps')).toEqual({ ok: true, words: 'Has an ad in “Lamps”' })
    expect(adSaid('903', said, 'Lamps')).toEqual({ ok: true, words: 'It was in “Lamps” already, with its own rate' })
    expect(adSaid('904', said, 'Lamps')).toMatchObject({ ok: true, words: expect.stringMatching(/Nobody knows if it earns/) })
  })
})

describe('give a rule: counted from the rule as it stands now', () => {
  const rule = (o: Partial<RuleNow> = {}): RuleNow => ({ id: 'r', name: 'Low rates', enabled: true, mode: 'SUGGEST', scope: { campaignIds: ['a', 'b'] }, ...o })
  it('keeps what somebody else gave it meanwhile, and what they took out stays out', () => {
    expect(withCampaigns(rule({ scope: { campaignIds: ['a', 'new'] } }), ['c'], false)).toEqual({ scope: { campaignIds: ['a', 'new', 'c'] } })
  })
  it('one that works alone needs the yes for it', () => {
    const auto = rule({ mode: 'AUTOPILOT' }); expect(worksAlone(auto)).toBe(true); expect(worksAlone(rule({ mode: 'AUTOPILOT', enabled: false }))).toBe(false)
    expect(withCampaigns(auto, ['c'], false)).toEqual({ why: '“Low rates” was set to Auto a moment ago. Look at it again' }); expect(withCampaigns(auto, ['c'], true)).toEqual({ scope: { campaignIds: ['a', 'b', 'c'] } })
  })
  it('a rule for a whole market is not made smaller', () => { expect(withCampaigns(rule({ scope: null }), ['c'], true)).toHaveProperty('why'); expect(withCampaigns(rule({ scope: { campaignIds: [] } }), ['c'], true)).toHaveProperty('why') })
})

it('a cost that somebody typed meanwhile is not written over', () => {
  expect(stillEmpty(['a', 'b', 'c'], (x) => x, new Set(['a', 'c', 'd']))).toEqual({ save: ['a', 'c'], kept: ['b'] })
})
describe('who may not see or change it', () => {
  it('🔴 a hidden cost is not "nothing is missing"', () => expect([gapShut('cost', false), gapShut('cost', true), gapShut('no_ad', false)]).toEqual(['You need the permission to see margins', null, null]))
  it('the rules of eBay: a missing right, or no answer', () => { expect(rulesWords('Access denied')).toMatch(/^You need the permission/); expect(rulesWords('Nexus did not answer. Try again in a minute.')).toMatch(/not read/) })
})
