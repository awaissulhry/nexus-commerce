import { describe, expect, it } from 'vitest'
import { ebayJob, engineAt, engineSteps, everyMs, inOrder, lookTrouble, ownerOf, proofLeft, ruleSteps, weekOf, type RuleFacts } from './pure.js'

const need = { observationDays: 14, evaluations: 10, matches: 1 }, done = { days: 20, checks: 40, finds: 2 }
const facts = (o: Partial<RuleFacts> = {}): RuleFacts => ({ step: 'ASK', ceiling: 'AUTO', ceilingSaid: '', noWords: false, shown: done, need, ...o })

describe('the steps a person may pick for a rule', () => {
  it('Auto needs the proof: days, looks, and that it found something', () => {
    expect(proofLeft(done, need)).toBeNull(); expect(proofLeft({ ...done, days: 5 }, need)).toBe(9); expect(proofLeft({ ...done, finds: 0 }, need)).toBe(0)
    expect(ruleSteps(facts())).toEqual({ steps: ['OFF', 'WATCH', 'ASK', 'AUTO'], closed: null })
    expect(ruleSteps(facts({ shown: { days: 5, checks: 3, finds: 0 } }))).toEqual({ steps: ['OFF', 'WATCH', 'ASK'], closed: { why: 'proof', daysLeft: 9 } })
  })
  it('one that is off has to run first, also with an old proof; one that is on Auto may stay', () => {
    expect(ruleSteps(facts({ step: 'OFF' })).steps).not.toContain('AUTO'); expect(ruleSteps(facts({ step: 'AUTO', shown: { days: 1, checks: 0, finds: 0 } })).steps).toContain('AUTO')
  })
  it('one that blocks words stays on asking, and says whether protected words are missing', () => {
    expect(ruleSteps(facts({ ceiling: 'ASK', ceilingSaid: 'Negates search terms', noWords: true }))).toEqual({ steps: ['OFF', 'WATCH', 'ASK'], closed: { why: 'no_words', said: 'Negates search terms' } })
    expect(ruleSteps(facts({ ceiling: 'ASK', ceilingSaid: 'Creates negatives' })).closed).toMatchObject({ why: 'person_decides' })
  })
})
describe('the steps of a helper of Nexus', () => {
  it('what it knows, up to what the server allows', () => {
    expect(engineSteps(['OFF', 'WATCH', 'AUTO'], 'AUTO')).toEqual({ steps: ['OFF', 'WATCH', 'AUTO'], closed: { why: 'cannot_ask' } }); expect(engineSteps(['OFF', 'AUTO'], 'AUTO')).toEqual({ steps: ['OFF', 'AUTO'], closed: { why: 'only_two' } })
    expect(engineSteps(['OFF', 'WATCH', 'AUTO'], 'WATCH')).toEqual({ steps: ['OFF', 'WATCH'], closed: { why: 'server' } }); expect(engineSteps(['OFF', 'WATCH', 'ASK', 'AUTO'], 'AUTO', 'ASK')).toEqual({ steps: ['OFF', 'WATCH', 'ASK'], closed: { why: 'own_yes' } })
  })
  it('one that nobody named here still has a place in the list', () => { expect(engineAt('something-new')).toMatchObject({ job: 'guards', kind: 'nexus' }); expect(engineAt('brain-new').kind).toBe('brain') })
})
it('trouble: it never looked, it fails, it is late; nothing when it is off', () => {
  const now = new Date('2026-12-26T12:00:00Z'), at = (min: number) => new Date(now.getTime() - min * 60_000), l = { step: 'AUTO' as const, runs7d: 100, failures7d: 0, lastAt: at(5), everyMs: 15 * 60_000 }
  expect([lookTrouble(l, now), lookTrouble({ ...l, lastAt: null }, now), lookTrouble({ ...l, failures7d: 30 }, now), lookTrouble({ ...l, lastAt: at(50) }, now), lookTrouble({ ...l, step: 'OFF', lastAt: null }, now)]).toEqual([null, 'never_ran', 'failed', 'late', null])
})
it('how often it looks, from its words', () => expect(['every 15 min', 'every 6 h', 'daily 07:10', 'nightly 04:45 UTC', 'every minute', 'on demand', null].map(everyMs)).toEqual([900_000, 21_600_000, 86_400_000, 86_400_000, 60_000, null, null]))
it('whose change a line of the log is', () => {
  const of = { rules: new Set(['r1']), schedules: new Map([['s1', 'plan:g1']]), engine: (a: string) => (a === 'automation:auto-bid' ? 'auto-bid' : a.startsWith('automation:rank-defend-') ? 'rank-defend' : null) }
  expect(['automation:r1', 'automation:rule-r1', 'automation:rank-defend-s1', 'automation:rank-defend-gone', 'automation:budget-schedule-b1', 'automation:autopilot-p1', 'automation:auto-bid', 'automation:who'].map((a) => ownerOf(a, of)))
    .toEqual(['rule:r1', 'rule:r1', 'plan:g1', 'engine:rank-defend', 'schedule:b1', 'goal:p1', 'engine:auto-bid', null])
})
it('seven days, the oldest first; a day without a change is 0', () => expect(weekOf([{ actor: 'a', day: '2026-12-26', n: 2 }, { actor: 'b', day: '2026-12-26', n: 1 }, { actor: 'a', day: '2026-12-20', n: 5 }, { actor: 'a', day: '2026-12-01', n: 9 }], '2026-12-26')).toEqual([5, 0, 0, 0, 0, 0, 3]))
it('who goes furthest stands first, then Nexus before the rules, then the name', () => {
  const h = (step: 'OFF' | 'ASK' | 'AUTO', kind: 'rule' | 'nexus', name: string) => ({ step, kind, name })
  expect([h('ASK', 'rule', 'b'), h('AUTO', 'rule', 'z'), h('ASK', 'rule', 'a'), h('AUTO', 'nexus', 'y'), h('OFF', 'nexus', 'x')].sort(inOrder).map((x) => x.name)).toEqual(['y', 'z', 'a', 'b', 'x'])
})
it('a rule of eBay that only tells somebody changes no ad', () => { expect(ebayJob({ type: 'alert' })).toEqual({ job: 'guards', onlyTells: true }); expect(ebayJob({ type: 'adjust_ad_rate' })).toEqual({ job: 'bids', onlyTells: false }) })
