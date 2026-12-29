import { expect, it } from 'vitest'
import { RECEIPT_STOPS, receiptAskedAgain, receiptStopOf } from './released'

const stop = (name: string, code: string, paths: string[] = [], more: { mayReceive?: boolean; counted?: boolean } = {}) => receiptStopOf({ name, code, paths, ...more })
it('says what stopped a released receipt, by the paths the ledger and the page really give', () => {
  expect(stop('PeriodLockedError', 'conflict', ['moves/0/occurredAt'])).toBe('MONTH')
  for (const path of ['moves/0/occurredAt', 'body/moves/0/occurredAt', 'period/HARD_LOCKED']) expect(stop('ConflictError', 'conflict', [path]), path).toBe('MONTH')
  for (const path of ['body/locationId', 'body/moves/0/toLocationId', 'warehouse/LOCATION_BLOCKED', 'override/LOCATION_BLOCKED']) {
    expect(stop('ConflictError', 'conflict', [path]), path).toBe('PLACE')
    expect(stop('ConflictError', 'conflict', [path], { counted: true }), path).toBe('COUNT')
  }
  expect(stop('ConflictError', 'conflict', ['lines/1/moreCame'])).toBe('MORE_CAME')
  expect(stop('ConflictError', 'conflict', ['lines/1/countedSince'])).toBe('COUNT')
  expect(stop('ForbiddenError', 'forbidden')).toBe('RIGHT')
  expect(stop('ForbiddenError', 'forbidden', [], { mayReceive: true })).toBe('OTHER')
  expect(stop('InvalidStateError', 'invalid_state')).toBe('ORDER')
  expect(stop('ConflictError', 'conflict')).toBe('OTHER')
})
it('what only a person can say is not asked again', () => {
  expect(RECEIPT_STOPS.filter((each) => !receiptAskedAgain(each))).toEqual(['MONTH', 'COUNT', 'MORE_CAME'])
  expect(receiptAskedAgain(null)).toBe(true)
})
