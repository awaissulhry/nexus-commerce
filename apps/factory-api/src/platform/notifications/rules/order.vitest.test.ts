import { describe, expect, it } from 'vitest'
import { FAN_OUT_RULES } from '.'

/** A person is told once for an event, by the first rule that names them. */
describe('the order of the notices', () => {
  it('"a record you follow changed" is the last word: a rule that says what happened stands before it', () => {
    expect(FAN_OUT_RULES.slice(-2).map((rule) => rule.name)).toEqual(['following.view', 'following.recordChanged'])
  })
  it('no rule stands there twice', () => {
    const names = FAN_OUT_RULES.map((rule) => rule.name)
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })
})
