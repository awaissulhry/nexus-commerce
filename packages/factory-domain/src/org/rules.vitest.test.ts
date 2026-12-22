import { describe, expect, it } from 'vitest'
import { answerAt, changesOf, FACTORY_RULES, lastChangeOf, RULE_IDS, RULE_TABS, sameAnswer } from './rules'

describe('the list of rules', () => {
  it('names each rule once, and every tab has at least one', () => {
    expect(new Set(RULE_IDS).size).toBe(RULE_IDS.length)
    for (const tab of RULE_TABS) expect(FACTORY_RULES.some((rule) => rule.tab === tab), tab).toBe(true)
  })

  it('one answer written in two ways is one answer; nothing set is not zero and not "no"', () => {
    expect([sameAnswer('20', '20.0000'), sameAnswer('100.00', '100'), sameAnswer(null, null), sameAnswer(true, true)]).toEqual([true, true, true, true])
    expect([sameAnswer(null, 0), sameAnswer(null, false), sameAnswer('WARN', 'STRICT'), sameAnswer('20', '20.5'), sameAnswer('05:00', null)]).toEqual([false, false, false, false, false])
  })
})

describe('who changed a rule last', () => {
  const row = (recordType: string, before: unknown, after: unknown, who: string) => ({ recordType, before, after, who })

  it('is the newest row that gave it another answer: not one that saved the same, nor one of another rule or record', () => {
    const changes = [
      row('S', { quantityGuard: 'WARN', limit: null }, { quantityGuard: 'WARN', limit: 3 }, 'third'),
      row('Q', { quantityGuard: 'OFF' }, { quantityGuard: 'WARN' }, 'another record'),
      row('S', { quantityGuard: 'STRICT' }, { quantityGuard: 'WARN' }, 'second'),
      row('S', null, { quantityGuard: 'STRICT' }, 'first'),
    ]
    expect(lastChangeOf(changes, 'S', ['quantityGuard'])?.who).toBe('second')
    expect(lastChangeOf(changes, 'S', ['limit'])?.who).toBe('third')
    expect(lastChangeOf(changes, 'S', ['idle'])).toBeNull()
  })

  it('a press that saved the same again says so and is no change', () => {
    const changes = [row('S', undefined, { on: true, unchanged: true }, 'pressed again'), row('S', { on: false }, { on: true }, 'switched it on')]
    expect(lastChangeOf(changes, 'S', ['on'])?.who).toBe('switched it on')
  })

  it('reads inside a group of answers, and the first save counts as a change', () => {
    const changes = [row('P', { review: { percent: 10, bundles: 5 } }, { review: { percent: 10, bundles: 8 } }, 'later'), row('P', null, { review: { percent: 12, bundles: 5 } }, 'first')]
    expect(lastChangeOf(changes, 'P', ['review.bundles'])?.who).toBe('later')
    expect(lastChangeOf(changes, 'P', ['review.percent'])?.who).toBe('first')
  })
})

describe('how often a rule was changed', () => {
  const change = (who: string, before: unknown, after: unknown) => ({ recordType: 'S', who, before, after })
  it('every change of its answer, newest first, also when it was put back', () => {
    const list = [change('put it back', { on: false }, { on: true }), change('something else', { on: false, limit: 3 }, { on: false, limit: 5 }), change('switched it off', { on: true }, { on: false })]
    expect(changesOf(list, 'S', ['on'], true).map((entry) => entry.who)).toEqual(['put it back', 'switched it off'])
  })
  it('who makes the settings for the first time changed only what is not usual there', () => {
    const made = [change('made it', null, { days: 45, percent: '15.0000' })]
    expect(changesOf(made, 'S', ['days'], 30)).toHaveLength(1)
    expect(changesOf(made, 'S', ['percent'], '15')).toEqual([])
  })
  it('reads a figure under its money mark, and "20" as "20.0000"', () => {
    const money = (value: string) => ({ floor: { $money: 'margin', value } })
    expect(changesOf([change('same', money('20.0000'), money('20'))], 'S', ['floor'], '20')).toEqual([])
    expect(changesOf([change('raised', money('20'), money('25'))], 'S', ['floor'], '20')).toHaveLength(1)
    expect(answerAt(money('25'), ['floor'])).toBe('25')
    expect(answerAt({ floor: { a: 1 } }, ['floor'])).toBeUndefined()
  })
})
