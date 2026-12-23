import { describe, expect, it } from 'vitest'
import { ACT_BACK_COMMAND, actBackOf, actKindOf, actPrefixOf, GIVE_COMMAND, partPrefixOf, type ActFacts } from './acts'
import { countDifference, stillSays } from './count'
import { shareGive } from './give'
import { LOCATION_KIND_PROFILES } from '../locations-depth/kinds'
import { AWAY_PLACES, HOLD_WHYS, holdWhyOf, onlyWaits, stockGroupOf } from './rows'

describe('an act is all the moves one press made', () => {
  it('reads the shared front of the keys', () => {
    expect(actPrefixOf('inventory.transfer:k-1:1')).toBe('inventory.transfer:k-1')
    expect(actPrefixOf(`${GIVE_COMMAND}:k-1:2:1`)).toBe(`${GIVE_COMMAND}:k-1`)
    expect(partPrefixOf(`${GIVE_COMMAND}:k-1:2:1`)).toBe(`${GIVE_COMMAND}:k-1:2`)
    // Only a give has parts: another command's key may end with a number of its own.
    expect(actPrefixOf('inventory.count:4f0c:7')).toBe('inventory.count:4f0c')
    expect(actPrefixOf('move:0199')).toBe(null)
    expect(actPrefixOf(`${ACT_BACK_COMMAND}:k-1:0:3`)).toBe(`${ACT_BACK_COMMAND}:k-1`)
    // A substitute given hide by hide was one press.
    expect(actPrefixOf('inventory.issueSubstitute:k-1:1:1')).toBe('inventory.issueSubstitute:k-1')
  })

  const facts = (over: Partial<ActFacts> = {}): ActFacts => ({ kind: 'GIVEN', isReversal: false, takenBack: false, ofRecord: false, cut: false, partBack: false, signed: false, second: null, offHold: false, mayReverse: true, ownNow: false, ...over })
  it('goes back whole in one press, or says why not', () => {
    expect(actBackOf(facts())).toEqual({ way: 'PRESS' })
    expect(actBackOf(facts({ mayReverse: false, ownNow: true }))).toEqual({ way: 'PRESS' })
    expect(actBackOf(facts({ mayReverse: false }))).toEqual({ way: 'NONE', why: 'MAY_NOT' })
    expect(actBackOf(facts({ takenBack: true }))).toEqual({ way: 'NONE', why: 'TAKEN_BACK' })
    // Goods it put on hold: only Quality, or the one who put them there a moment ago.
    expect(actBackOf(facts({ offHold: true }))).toEqual({ way: 'NONE', why: 'QUALITY' })
    expect(actBackOf(facts({ offHold: true, ownNow: true }))).toEqual({ way: 'PRESS' })
    // A count that needed a second person asks one for its way back, once.
    expect(actBackOf(facts({ second: 'OPEN', ownNow: true, offHold: true }))).toEqual({ way: 'PRESS', second: true })
    expect(actBackOf(facts({ second: 'OPEN' }))).toEqual({ way: 'PRESS', second: true })
    // Who wrote it a moment ago takes their own press back alone.
    expect(actBackOf(facts({ second: 'OPEN', ownNow: true, mayReverse: false }))).toEqual({ way: 'PRESS' })
    expect(actBackOf(facts({ second: 'WAITS' }))).toEqual({ way: 'NONE', why: 'WAITS' })
    expect(actBackOf(facts({ second: 'DONE' }))).toEqual({ way: 'NONE', why: 'TAKEN_BACK' })
    expect(actBackOf(facts({ second: 'OPEN', mayReverse: false }))).toEqual({ way: 'NONE', why: 'MAY_NOT' })
    expect(actBackOf(facts({ isReversal: true, takenBack: true }))).toEqual({ way: 'NONE', why: 'IS_BACK' })
    expect(actBackOf(facts({ kind: 'CAME' }))).toEqual({ way: 'DELIVERY' })
    expect(actBackOf(facts({ kind: 'CAME', mayReverse: false, ownNow: true }))).toEqual({ way: 'NONE', why: 'MAY_NOT' })
    expect(actBackOf(facts({ cut: true }))).toEqual({ way: 'NONE', why: 'CUT' })
    expect(actBackOf(facts({ partBack: true, ownNow: true }))).toEqual({ way: 'NONE', why: 'PART_BACK' })
    expect(actBackOf(facts({ kind: 'COUNTED', signed: true }))).toEqual({ way: 'NONE', why: 'SIGNED' })
    for (const kind of ['LEFT', 'MADE', 'FROM_CUSTOMER', 'TO_SUPPLIER', 'BETWEEN_PLANTS', 'START'] as const) expect(actBackOf(facts({ kind }))).toEqual({ way: 'NONE', why: 'ITS_PAGE' })
    expect(actBackOf(facts({ kind: 'MOVED', ofRecord: true }))).toEqual({ way: 'NONE', why: 'ITS_PAGE' })
  })

  it('every reason of the ledger has its word', () => {
    expect(['ISSUE', 'REMNANT', 'TRANSFER', 'SHIPMENT'].map(actKindOf)).toEqual(['GIVEN', 'BROUGHT_BACK', 'MOVED', 'LEFT'])
  })
})

describe('giving to an order', () => {
  const two = [
    { workOrderId: 'wo-1', toIssue: '20' },
    { workOrderId: 'wo-2', toIssue: '15' },
  ]
  it('the first due work order first, the oldest lot first', () => {
    expect(shareGive('30', two, [{ lotId: 'old', free: '25' }, { lotId: 'new', free: '100' }])).toEqual({
      parts: [
        { workOrderId: 'wo-1', lotId: 'old', quantity: '20.0000', over: false },
        { workOrderId: 'wo-2', lotId: 'old', quantity: '5.0000', over: false },
        { workOrderId: 'wo-2', lotId: 'new', quantity: '5.0000', over: false },
      ],
      short: '0.0000',
      over: '0.0000',
    })
  })
  it('more than it needs goes to the last one and is said; more than there is is short', () => {
    expect(shareGive('40', two, [{ lotId: null, free: '100' }])).toMatchObject({ over: '5.0000', short: '0.0000', parts: [{ quantity: '20.0000' }, { quantity: '15.0000' }, { workOrderId: 'wo-2', quantity: '5.0000', over: true }] })
    expect(shareGive('40', two, [{ lotId: null, free: '12.5' }])).toMatchObject({ short: '27.5000', over: '0.0000', parts: [{ workOrderId: 'wo-1', quantity: '12.5000' }] })
    expect(shareGive('5', [{ workOrderId: 'wo-1', toIssue: '-2' }], [{ lotId: null, free: '-3' }])).toEqual({ parts: [], short: '5.0000', over: '0.0000' })
  })
})

describe('counting', () => {
  it('says only what is different', () => {
    expect(countDifference('310.0000', '304')).toEqual({ state: 'LESS', by: '6.0000' })
    expect(countDifference('40.0000', '40')).toEqual({ state: 'SAME' })
    expect(countDifference('18', '18.5')).toEqual({ state: 'MORE', by: '0.5000' })
    expect(countDifference('18', '')).toEqual({ state: 'NO_NUMBER' })
    expect(countDifference('18', '-1')).toEqual({ state: 'NO_NUMBER' })
    expect(stillSays('18', '18.0000')).toBe(true)
    expect(stillSays('18', '17')).toBe(false)
  })
})

describe('rows', () => {
  it('three kinds of material and the finished pieces', () => {
    expect(['LEATHER', 'LINING', 'TRIM', 'PACKAGING', 'FINISHED'].map(stockGroupOf)).toEqual(['LEATHER', 'FABRIC', 'TRIMS', 'TRIMS', 'FINISHED'])
  })
  it('says why it is on hold', () => {
    const lot = (over: Partial<Parameters<typeof holdWhyOf>[0] & object> = {}) => ({ qualityStatus: 'RELEASED', requiresCrViTest: false, crViStatus: 'NOT_REQUIRED', noted: false, ...over })
    const none = { byHold: false, atHoldPlace: false }
    expect(holdWhyOf(lot(), none)).toBe(null)
    expect(holdWhyOf(lot(), { byHold: true, atHoldPlace: false })).toBe('HOLD')
    expect(holdWhyOf(lot({ qualityStatus: 'QUARANTINE', requiresCrViTest: true, crViStatus: 'PENDING' }), none)).toBe('TEST_WAITS')
    expect(holdWhyOf(lot({ qualityStatus: 'REJECTED', requiresCrViTest: true, crViStatus: 'FAIL' }), none)).toBe('TEST_FAILED')
    expect(holdWhyOf(lot({ qualityStatus: 'QUARANTINE', noted: true }), none)).toBe('NOT_GOOD')
    expect(holdWhyOf(lot({ requiresCrViTest: true, crViStatus: 'PENDING' }), none)).toBe('TEST_WAITS')
    expect(holdWhyOf(lot({ qualityStatus: 'QUARANTINE' }), none)).toBe('CHECK')
    expect(holdWhyOf(lot({ qualityStatus: 'BLOCKED', requiresCrViTest: true, crViStatus: 'PENDING' }), none)).toBe('HOLD')
    expect(holdWhyOf(null, { byHold: false, atHoldPlace: true })).toBe('NOT_GOOD')
    expect(holdWhyOf(null, none)).toBe(null)
    // Only what waits for a test or a look helps an order one day.
    expect([HOLD_WHYS.filter(onlyWaits), onlyWaits(null)]).toEqual([['TEST_WAITS', 'CHECK'], false])
  })
})

describe('what is away', () => {
  it('is what lies outside the house: every outside and transit place, no other', () => {
    expect([...AWAY_PLACES].sort()).toEqual(Object.values(LOCATION_KIND_PROFILES).filter((place) => place.group === 'OUTSIDE' || place.group === 'TRANSIT').map((place) => place.kind).sort())
  })
})
