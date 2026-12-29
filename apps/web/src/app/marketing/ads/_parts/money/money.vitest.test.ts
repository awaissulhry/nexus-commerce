/** The words of the money pages: amounts, a typed budget, and the lines of the change log. */
import { describe, expect, it } from 'vitest'
import { checksOf, moneyChanges, whySaid, type ChangeRow } from './changes'
import { budgetFault, centsOf, clock, euro, many, oneCurrency } from './format'

describe('amounts', () => {
  it('writes and reads them', () => {
    expect([euro(700), euro(1050), euro(null), euro(500, null), clock(822), many(1, 'campaign'), many(2, 'campaign')]).toEqual(['€7', '€10.50', '–', '–', '13:42', '1 campaign', '2 campaigns'])
    expect([centsOf('12,5'), centsOf('12.50'), centsOf(''), centsOf('ten'), centsOf('1.234')]).toEqual([1250, 1250, null, NaN, NaN])
  })
  it('says what is wrong with a budget, before it is sent', () => {
    expect([budgetFault(null), budgetFault(NaN), budgetFault(99), budgetFault(100)]).toEqual(['Type a budget: an empty box changes nothing', 'Type a number, for example 12.50', 'Amazon’s smallest budget a day is €1', null])
  })
  it('two kinds of money are never one sum', () => expect([oneCurrency([{ currency: 'EUR' }, { currency: null }]), oneCurrency([{ currency: 'EUR' }, { currency: 'GBP' }]), oneCurrency([])]).toEqual(['EUR', null, 'EUR']))
})

describe('the change log', () => {
  const row = (o: Partial<ChangeRow>): ChangeRow => ({ id: 'x', at: '2026-12-24T06:04:00Z', actor: null, origin: { kind: 'rule', id: 'r', name: 'Feed' }, entity: { type: 'CAMPAIGN', id: 'c1', name: 'Lumen' }, campaign: { id: 'c1', name: 'Lumen' }, field: 'dailyBudget', oldValue: '8', newValue: '9.6', reason: 'rule: ACoS 18%', delivery: { state: 'SUCCESS', lastError: null }, undoActionLogId: 'a1', ...o })
  it('a budget in money, a place in percent, and nothing else', () => {
    const l = moneyChanges([row({}), row({ id: 'y', field: 'PLACEMENT_TOP', oldValue: null, newValue: '30' }), row({ id: 'z', field: 'AD_BUDGET_UPDATE' })], () => 'EUR')
    expect(l.map((c) => [c.id, c.place, c.from, c.to, c.why, c.state, c.back])).toEqual([['x', null, '€8', '€9.60', 'ACoS 18%', 'live', 'a1'], ['y', 'Top of search', '0%', '30%', 'ACoS 18%', 'live', 'a1']])
  })
  it('says why one cannot go back', () => {
    const of = (undoBlockedReason: string) => moneyChanges([row({ undoActionLogId: null, undoBlockedReason })], () => 'EUR')[0]!.blocked
    expect([of('Already undone.'), of('This change never reached Amazon, so there is nothing to reverse.'), of('Older than the 7 days undo window for this kind of change.')]).toEqual(['Taken back', 'Nothing was sent', 'Too old to take back'])
  })
  it('puts the changes of one check together', () => {
    const l = moneyChanges([row({}), row({ id: 'y', at: '2026-12-24T06:05:00Z' }), row({ id: 'z', at: '2026-12-23T06:04:00Z' })], () => 'EUR')
    expect(checksOf(l).map((c) => c.changes.map((x) => x.id))).toEqual([['y', 'x'], ['z']])
  })
  it('says the code of the engine in words, without the number of the rule', () => expect([whySaid('budget_apply via rule ckv81x0000abc'), whySaid('bid_down 20% via rule ckv81x0000abc'), whySaid('Rule: spend without sales over 14 days')]).toEqual(['All its checks were true', 'All its checks were true', 'Spend without sales over 14 days']))
  it('keeps the words of the writer without its signs', () => expect([whySaid('🔴 budget used 96%'), whySaid(null), whySaid('Undo: operator undo'), whySaid('Rollback: Undo: operator undo from the change log')]).toEqual(['Budget used 96%', '', 'Taken back by hand', 'Taken back by hand']))
})
