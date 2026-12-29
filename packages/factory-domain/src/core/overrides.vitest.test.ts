import { describe, expect, it } from 'vitest'
import { overrideField } from './contracts'
import { CONFIRM_TICK_CODES, inBoth, joinedCheck, PRINT_TICK_CODES, mergeOverridden, onlyOverridable, OVERRIDE_TICK_CODES, OverrideNeededError, overriddenNoteOf, overrideInputIssues, overrideIssues, overrideNeededOf, overrideOutcome, planStopIssues, TICKED_WORDS, tickPasses, type CheckResult } from './overrides'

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

describe('a tick for each stop', () => {
  const NUMBER: CheckResult = { code: 'PO_NUMBER_REQUIRED', words: 'Their order number is not there (made-up).', overridable: true }
  const WEIGHT: CheckResult = { code: 'PACK_WITHOUT_WEIGHTS', words: 'Parcel 1 not weighed (made-up).', overridable: true }
  const HELD: CheckResult = { code: 'ACCOUNT_ON_HOLD', words: 'The customer is on hold (made-up).', overridable: true }

  it('the one list: a missing number, a short material, a missing weight, a change the customer has not answered, an empty part of a product — nothing about money, a second person, a law or a right', () => {
    expect(OVERRIDE_TICK_CODES).toEqual(['PO_NUMBER_REQUIRED', 'MATERIAL', 'PACK_WITHOUT_WEIGHTS', 'PACKAGE_CHANGE_WAITS', 'SAME_FILE_KNOWN', ...CONFIRM_TICK_CODES, ...PRINT_TICK_CODES, 'OLD_VERSION', 'SIZE_ADDED', 'NO_START_SIZE', 'MEASURES_NOT_COMPARED', 'DESIGN_WAITS', 'DESIGN_BEFORE', 'LEATHER_NOT_FOLLOWED', 'MADE_FOR', 'SHEET_KEPT_BACK', 'DRAWING_NOT_PRINTED', 'PAGE_BEFORE', 'NO_PAGE', 'DESIGN_NO', 'JUST_ORDERED'])
    // What a new product may leave empty: a tick passes each of it.
    expect(['NO_LINES', 'NO_STEPS', 'MINUTES_NOT_POSITIVE', 'QUANTITY_NOT_POSITIVE', 'SIZE_QUANTITY_MISSING', 'SIZE_QUANTITIES_ALL_ZERO', 'COLOUR_MISSING', 'OLD_VERSION'].every(tickPasses)).toBe(true)
    expect(tickPasses('NO_MEASURE_COMPARED')).toBe(false)
    // Kept back from the release, a protective product's leather and class, a change nobody approved: in words.
    for (const code of ['RELEASE_SCOPE', 'NO_LEATHER', 'NO_CE_CLASS', 'CHANGE_ORDER_NOT_APPROVED', 'CHANGE_ORDER_NOT_EFFECTIVE']) expect(tickPasses(code), code).toBe(false)
    expect(CONFIRM_TICK_CODES).toEqual(expect.arrayContaining(['SIZES_TO_FOLLOW', 'ADDRESS_LATER', 'MTM_AS_ORDER']))
    // What a law asks of a product is never on it.
    expect(['NO_LEATHER', 'NO_CE_CLASS'].filter(tickPasses)).toEqual([])
    for (const code of ['ACCOUNT_ON_HOLD', 'PRICE_TO_FOLLOW', 'CREDIT_LIMIT', 'SHIP_UNRELEASED', 'CRITICAL_FAILED', 'QUALITY_HOLD', 'RELEASE_WITHOUT_PASSED_INSPECTION']) expect(tickPasses(code), code).toBe(false)
  })
  it('a listed code passes with no words; one not on the list does not; a hard stop never, listed or not', () => {
    expect(overrideOutcome([NUMBER], { reason: '', codes: ['PO_NUMBER_REQUIRED'] })).toEqual({ refused: [], overridden: [NUMBER] })
    expect(overrideOutcome([NUMBER, HELD], { reason: '', codes: ['PO_NUMBER_REQUIRED', 'ACCOUNT_ON_HOLD'] })).toEqual({ refused: [HELD], overridden: [NUMBER] })
    expect(overrideOutcome([{ ...NUMBER, overridable: false }], { reason: 'Urgent', codes: ['PO_NUMBER_REQUIRED'], ticked: ['PO_NUMBER_REQUIRED'] }).overridden).toEqual([])
    // Not ticked by the person: still a stop, though a tick would do.
    expect(overrideOutcome([NUMBER, WEIGHT], { reason: '', codes: ['PO_NUMBER_REQUIRED'] }).refused).toEqual([WEIGHT])
    expect(overrideOutcome([NUMBER], null).refused).toEqual([NUMBER])
  })
  it('a tick on a code that needs words passes nothing, even beside the words of another stop', () => {
    expect(overrideOutcome([HELD, NUMBER], { reason: 'They paid by phone', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'], ticked: ['ACCOUNT_ON_HOLD'] })).toEqual({ refused: [HELD], overridden: [NUMBER] })
  })
  it('the command\'s field: ticks alone, ticks beside words, and the old one reason for every code', () => {
    expect(overrideField().parse({ codes: ['PO_NUMBER_REQUIRED'] })).toEqual({ reason: '', codes: ['PO_NUMBER_REQUIRED'] })
    expect(overrideField().parse({ reason: ' They paid ', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'], ticked: ['PO_NUMBER_REQUIRED'] })).toEqual({ reason: 'They paid', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'], ticked: ['PO_NUMBER_REQUIRED'] })
    const pathsOf = (value: unknown) => overrideField().safeParse(value).error?.issues.map((issue) => issue.path.join('/'))
    expect(pathsOf({ codes: ['ACCOUNT_ON_HOLD'] })).toEqual(['reason'])
    expect(pathsOf({ reason: '', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'] })).toEqual(['reason'])
    expect(pathsOf({ reason: 'no', codes: ['PO_NUMBER_REQUIRED'] })).toEqual(['reason'])
    expect(pathsOf({ reason: 'They paid', codes: ['ACCOUNT_ON_HOLD'], ticked: ['ACCOUNT_ON_HOLD'] })).toEqual(['ticked'])
    expect(pathsOf({ reason: 'They paid', codes: ['ACCOUNT_ON_HOLD'], ticked: ['PO_NUMBER_REQUIRED'] })).toEqual(['ticked'])
    expect(overrideInputIssues({ reason: 'Urgent', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'] })).toEqual([])
  })
  it('the history says which stops were ticked and which had words; an old client\'s one reason is for all', () => {
    const codes = ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED']
    expect(overriddenNoteOf(codes, { reason: ' They paid ', codes, ticked: ['PO_NUMBER_REQUIRED'] })).toEqual({ codes, reason: 'They paid', ticked: ['PO_NUMBER_REQUIRED'] })
    expect(overriddenNoteOf(codes, { reason: 'They paid', codes })).toEqual({ codes, reason: 'They paid' })
    expect(overriddenNoteOf(['PO_NUMBER_REQUIRED'], { reason: '', codes: ['PO_NUMBER_REQUIRED'] })).toEqual({ codes: ['PO_NUMBER_REQUIRED'], reason: '', ticked: ['PO_NUMBER_REQUIRED'] })
    // What the database is told in place of words is long enough for it.
    expect(TICKED_WORDS.length).toBeGreaterThanOrEqual(3)
  })
  it('two checks of one command make one note: the words stay, a code is "ticked" only when nothing had words for it', () => {
    const held = { codes: ['ACCOUNT_ON_HOLD'], reason: 'They paid' }
    const number = { codes: ['PO_NUMBER_REQUIRED'], reason: '', ticked: ['PO_NUMBER_REQUIRED'] }
    expect(mergeOverridden(null, held)).toEqual(held)
    const both = { codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'], reason: 'They paid', ticked: ['PO_NUMBER_REQUIRED'] }
    expect(mergeOverridden(held, number)).toEqual(both)
    expect(mergeOverridden(number, held)).toEqual({ ...both, codes: ['PO_NUMBER_REQUIRED', 'ACCOUNT_ON_HOLD'] })
    expect(mergeOverridden(number, { codes: ['PO_NUMBER_REQUIRED'], reason: 'It follows' })).toEqual({ codes: ['PO_NUMBER_REQUIRED'], reason: 'It follows' })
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
    // The second language goes with it.
    const words = { en: 'Below the minimum.', it: 'Sotto il minimo.' }
    expect(overrideNeededOf([{ path: 'override/BELOW_MINIMUM', message: words.en, words }]).issues).toEqual([{ path: 'override/BELOW_MINIMUM', message: words.en, words }])
  })
})

describe('two checks of one code as one', () => {
  const soft: CheckResult = { code: 'HELD', ...inBoth('The lot is held.', 'Il lotto è fermo.'), overridable: true }
  const hard: CheckResult = { code: 'HELD', words: 'The order is held.', overridable: false }

  it('may be passed only when both may, whichever comes first', () => {
    expect(joinedCheck(soft, hard).overridable).toBe(false)
    expect(joinedCheck(hard, soft).overridable).toBe(false)
    expect(joinedCheck(soft, soft).overridable).toBe(true)
  })
  it('says both in each language; one that has no second language is said as it is', () => {
    expect(joinedCheck(soft, hard)).toMatchObject({ code: 'HELD', words: 'The lot is held. The order is held.', said: { en: 'The lot is held. The order is held.', it: 'Il lotto è fermo. The order is held.' } })
    expect(joinedCheck(hard, hard)).toEqual({ code: 'HELD', words: 'The order is held. The order is held.', overridable: false })
  })
})
