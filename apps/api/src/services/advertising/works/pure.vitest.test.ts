import { expect, it } from 'vitest'
import type { AdsTodayHelp } from '@nexus/shared/ads-today'
import { lessonsOf, leverOf, verdictOf, type Case } from './pure.js'

const rule = { kind: 'rule' as const, id: 'r1', name: 'Down when dear' }, many = (help: AdsTodayHelp, n: number, o: Partial<Case> = {}): Case[] => Array.from({ length: n }, () => ({ lever: 'bid', up: false, market: 'IT', maker: rule, help, ...o }))
it('one lesson for each kind of change and maker, from 10 answers on; "too few numbers" is no answer', () => {
  const r = lessonsOf([...many('better', 7), ...many('worse', 3), ...many('few', 4), ...many('better', 9, { up: true, market: 'DE' }), ...many('few', 2, { lever: 'budget' })])
  expect(r.counts).toEqual({ better: 16, same: 0, worse: 3, few: 6 }); expect(r.lessons).toMatchObject([{ lever: 'bid', up: false, n: 10, better: 7, few: 4, verdict: 'helps', markets: ['IT'] }]); expect(r.early.map((l) => [l.lever, l.up, l.n, l.few])).toEqual([['bid', true, 9, 0], ['budget', false, 0, 2]])
})
it('two rules that do the same are two lessons, one rule under a new name is one', () => expect(lessonsOf([...many('same', 10), ...many('same', 5, { maker: { ...rule, name: 'New name' } }), ...many('same', 10, { maker: { ...rule, id: 'r2' } })]).lessons.map((l) => l.n)).toEqual([15, 10]))
it('the verdict: harm comes first', () => expect([{ better: 4, same: 0, worse: 6 }, { better: 6, same: 2, worse: 2 }, { better: 3, same: 6, worse: 1 }, { better: 4, same: 3, worse: 3 }].map((c) => verdictOf({ ...c, few: 0 }))).toEqual(['worse', 'helps', 'little', 'mixed']))
it('only the levers that are judged', () => expect(['bid', 'dailyBudget', 'placement:PLACEMENT_TOP', 'other'].map(leverOf)).toEqual(['bid', 'budget', 'place', null]))
