import { describe, expect, it } from 'vitest'
import type { RuleChange } from '../bid/rules/bidRulesModel'
import { backOf, checkSaid, checksOf, refusedOf, wayBack } from './checks'
import type { RunRow } from './ruleSettings'

const NOW = Date.parse('2026-05-10T12:00:00Z')
const change = (id: string, at: string, over: Partial<RuleChange> = {}): RuleChange => ({ id, at, target: { id: `t-${id}`, name: id }, adGroup: null, campaign: { id: 'c', name: 'C' }, portfolio: null, field: 'bid', fromCents: 72, toCents: 61, who: { kind: 'rule', id: 'r', name: 'R' }, delivery: 'APPLIED', changeId: id, undoBlocked: null, ...over })
const run = (at: string, over: Partial<RunRow> = {}): RunRow => ({ id: at, status: 'SUCCESS', dryRun: false, startedAt: at, errorMessage: null, ...over })

describe('the history of a rule, check by check', () => {
  const list = checksOf(
    [change('a', '2026-05-10T06:01:00Z'), change('b', '2026-05-10T06:03:00Z', { delivery: 'FAILED', changeId: null, undoBlocked: 'Never sent.' }), change('c', '2026-05-10T08:20:00Z', { who: { kind: 'person', id: 'u', name: 'x' } }), change('d', '2026-05-08T06:00:30Z', { changeId: null })],
    [run('2026-05-10T06:00:10Z'), run('2026-05-10T06:00:11Z'), run('2026-05-09T06:00:00Z', { status: 'NO_MATCH' }), run('2026-05-10T07:00:00Z', { dryRun: true }), run('2026-05-10T07:00:01Z', { dryRun: true }), run('2026-04-01T06:00:00Z')], NOW - 7 * 86_400_000)
  it('one block for each look, the newest first; a yes of yours stands apart', () => {
    expect(list.map((c) => [c.by, checkSaid(c)])).toEqual([
      ['you', 'You said yes to 1 bid'], ['rule', '2 new questions wait'], ['rule', 'Changed 1 bid'], ['rule', 'Looked, nothing to change'], ['rule', 'Changed 1 bid'],
    ])
  })
  it('only what has a way back goes back with the block', () => {
    const six = list[2]!
    expect([six.changes.length, refusedOf(six), backOf(six, NOW).map((c) => c.id)]).toEqual([2, 1, ['a']])
    expect(wayBack(list[4]!.changes[0]!, NOW)).toMatchObject({ kind: 'cant', reason: 'Only within 24 h' })
  })
  it('says what stopped it', () => {
    expect(checkSaid(checksOf([], [run('2026-05-10T06:00:00Z', { status: 'CAP_EXCEEDED' })], 0)[0]!)).toBe('It reached its limit of the day')
  })
})
