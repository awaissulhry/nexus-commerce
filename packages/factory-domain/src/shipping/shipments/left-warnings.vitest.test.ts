import { describe, expect, it } from 'vitest'
import { LEFT_WARNING_WORDS, leftWarningsAfter, leftWarningsOfSendOn, leftWarningsOfShipment } from './left-warnings'

/** owr-s3-4 step 1 (R6 B9): "Left with no carrier chosen" is a warning in the act's audit row, never a stop. */
describe('left warnings (owr-s3-4)', () => {
  it('Ship it: the carrier transport with no carrier code and no name warns; another transport never does', () => {
    expect(leftWarningsOfShipment({ transportBy: 'CARRIER', carrierCode: null, carrierName: null })).toEqual(['NO_CARRIER'])
    expect(leftWarningsOfShipment({ transportBy: 'CARRIER', carrierCode: '  ', carrierName: '' })).toEqual(['NO_CARRIER'])
    expect(leftWarningsOfShipment({ transportBy: 'CARRIER', carrierCode: 'BRT', carrierName: null })).toEqual([])
    expect(leftWarningsOfShipment({ transportBy: 'CARRIER', carrierCode: null, carrierName: 'Our courier' })).toEqual([])
    expect(leftWarningsOfShipment({ transportBy: 'SENDER', carrierCode: null, carrierName: null })).toEqual([])
    expect(leftWarningsOfShipment({ transportBy: 'RECIPIENT', carrierCode: null, carrierName: null })).toEqual([])
  })

  it('Send on: no carrier typed warns', () => {
    expect(leftWarningsOfSendOn({ carrier: null })).toEqual(['NO_CARRIER'])
    expect(leftWarningsOfSendOn({ carrier: ' ' })).toEqual(['NO_CARRIER'])
    expect(leftWarningsOfSendOn({ carrier: 'GLS' })).toEqual([])
  })

  it('the audit part only when there is a warning; words in both languages', () => {
    expect(leftWarningsAfter([])).toEqual({})
    expect(leftWarningsAfter(['NO_CARRIER'])).toEqual({ leftWarnings: ['NO_CARRIER'] })
    expect(LEFT_WARNING_WORDS.NO_CARRIER.en).toBe('Left with no carrier chosen')
    expect(LEFT_WARNING_WORDS.NO_CARRIER.it).not.toBe('')
  })
})
