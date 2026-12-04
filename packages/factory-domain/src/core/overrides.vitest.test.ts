import { describe, expect, it } from 'vitest'
import { overrideField } from './contracts'
import { onlyOverridable, OverrideNeededError, overrideIssues, overrideNeededOf, overrideOutcome, planStopIssues, type CheckResult } from './overrides'

/** owr-b-61 — the override kit's rules (pure). */
const WARN: CheckResult = { code: 'ORDER_NO_PRICE', words: 'No price for this colour (made-up).', overridable: true }
const WARN2: CheckResult = { code: 'ORDER_LATE', words: 'The date has passed (made-up).', overridable: true }
const HARD: CheckResult = { code: 'WALL_BRAND', words: 'Another brand\'s order (made-up).', overridable: false }

describe('owr-b-61: overrideOutcome', () => {
  it('no override: every check refuses', () => {
    expect(overrideOutcome([WARN, HARD], null)).toEqual({ refused: [WARN, HARD], overridden: [] })
  })
  it('a reason (≥ 3, trimmed) passes the named warnings only; a hard stop never', () => {
    expect(overrideOutcome([WARN, WARN2, HARD], { reason: ' Urgent ', codes: ['ORDER_NO_PRICE', 'WALL_BRAND'] })).toEqual({ refused: [WARN2, HARD], overridden: [WARN] })
    expect(overrideOutcome([WARN], { reason: ' ab ', codes: ['ORDER_NO_PRICE'] })).toEqual({ refused: [WARN], overridden: [] })
  })
  it('the refusal: 409 conflict, the first stop\'s words, each stop as override/<CODE> or check/<CODE>', () => {
    expect(overrideIssues([WARN, HARD])).toEqual([{ path: 'override/ORDER_NO_PRICE', message: WARN.words }, { path: 'check/WALL_BRAND', message: HARD.words }])
    const error = new OverrideNeededError([WARN, HARD])
    expect(error).toMatchObject({ code: 'conflict', message: WARN.words, issues: overrideIssues([WARN, HARD]) })
  })
})

describe('owr-b-61: the command\'s override field', () => {
  it('a reason of 3 to 500 characters and 1 to 20 UPPER_SNAKE codes; nothing else', () => {
    expect(overrideField().parse({ reason: '  Urgent  ', codes: ['ORDER_NO_PRICE'] })).toEqual({ reason: 'Urgent', codes: ['ORDER_NO_PRICE'] })
    expect(overrideField().safeParse({ reason: 'ok', codes: ['ORDER_NO_PRICE'] }).success).toBe(false)
    expect(overrideField().safeParse({ reason: 'Urgent', codes: [] }).success).toBe(false)
    expect(overrideField().safeParse({ reason: 'Urgent', codes: ['order no price'] }).success).toBe(false)
    expect(overrideField().safeParse({ reason: 'Urgent', codes: ['ORDER_NO_PRICE'], by: 'me' }).success).toBe(false)
    expect(overrideField()).toBe(overrideField())
  })
})

describe('owr-s4-ov4a — a plan\'s stops (shared with S2\'s ov3 / ov5)', () => {
  const checks: CheckResult[] = [
    { code: 'BELOW_MINIMUM', words: 'Below the minimum.', overridable: true },
    { code: 'PRIVATE_LABEL', words: 'Another customer\'s label.', overridable: false },
  ]
  it('a stop not passed is override/ (or check/) in its words; a passed one is dropped', () => {
    expect(planStopIssues(checks, null)).toEqual([
      { path: 'override/BELOW_MINIMUM', message: 'Below the minimum.' },
      { path: 'check/PRIVATE_LABEL', message: 'Another customer\'s label.' },
    ])
    expect(planStopIssues([checks[0]!], { reason: 'A small run.', codes: ['BELOW_MINIMUM'] })).toEqual([])
    expect(planStopIssues([checks[0]!], { reason: 'no', codes: ['BELOW_MINIMUM'] })).toEqual([{ path: 'override/BELOW_MINIMUM', message: 'Below the minimum.' }])
  })
  it('only override/ problems answer the kit\'s 409; a plain problem or none does not', () => {
    expect(onlyOverridable([{ path: 'override/BELOW_MINIMUM', message: 'x' }])).toBe(true)
    expect(onlyOverridable([{ path: 'override/BELOW_MINIMUM', message: 'x' }, { path: 'body/lines', message: 'y' }])).toBe(false)
    expect(onlyOverridable([{ path: 'override/', message: 'x' }])).toBe(false)
    expect(onlyOverridable([])).toBe(false)
    const error = overrideNeededOf([{ path: 'override/BELOW_MINIMUM', message: 'Below the minimum.' }])
    expect(error).toBeInstanceOf(OverrideNeededError)
    expect(error.issues).toEqual([{ path: 'override/BELOW_MINIMUM', message: 'Below the minimum.' }])
  })
})
