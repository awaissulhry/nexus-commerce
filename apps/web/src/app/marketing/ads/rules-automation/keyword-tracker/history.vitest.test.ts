import { describe, expect, it } from 'vitest'
import { changed } from './fixtures'
import { linesOf, whoOf } from './history'

describe('the history of a search', () => {
  it('bids that were set together are one line and go back together', () => {
    const [l, ...rest] = linesOf([changed('a'), changed('b', { oldValue: '38' })], 'IT', 'u1')
    expect(rest).toEqual([])
    expect(l).toMatchObject({ label: 'You set 2 bids to €0.44', detail: 'Before: €0.38 to €0.40, in 2 campaigns. Amazon said yes', tone: 'success', n: 2, undo: 'log-a', held: '' })
  })
  it('who did it: you, somebody else, a rule, the hourly plan, the Brain, outside Nexus', () => {
    const who = (o: object) => whoOf({ ...changed('a'), ...o }, 'u1')
    expect([who({}), who({ actor: 'user:u2', origin: { kind: 'manual', name: 'Sam' } }), who({ actor: 'automation:r1', source: 'automation', origin: { kind: 'rule', name: 'Season' } }), who({ actor: 'automation:plan', source: 'automation', origin: { kind: 'schedule', name: '' } }), who({ actor: 'automation:bid-brain', source: 'automation', origin: { kind: 'job', name: 'x' } }), who({ actor: null, source: 'external', origin: { kind: 'unknown', name: '' } })])
      .toEqual(['You', 'Sam', 'The rule “Season”', 'The hourly plan', 'The Brain', 'Somebody, outside Nexus,'])
  })
  it('a stop, a refusal and a change that went back say so; only what can go back has a way back', () => {
    const one = (o: object) => linesOf([{ ...changed('a'), ...o }], 'IT', 'u1')[0]!, none = { eligible: false, reason: 'Over 24 hours', groupedWith: 1, changeSetId: null }
    expect(one({ delivery: { state: 'CANCELLED', lastError: null }, undo: none })).toMatchObject({ detail: expect.stringContaining('Stopped: nothing was sent'), undo: null, held: '', tone: 'neutral' })
    expect(one({ delivery: { state: 'FAILED', lastError: 'the campaign is locked' }, undo: none })).toMatchObject({ detail: expect.stringContaining('1 bid refused: the campaign is locked'), tone: 'danger' })
    expect(one({ undo: { ...none, reason: 'Already undone.' } })).toMatchObject({ detail: expect.stringContaining('Taken back since'), held: '' })
    expect(one({ undo: none })).toMatchObject({ undo: null, held: 'Over 24 hours' })
  })
})
