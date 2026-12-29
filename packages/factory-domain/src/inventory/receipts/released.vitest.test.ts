import { expect, it } from 'vitest'
import { receiptAskedAgain, receiptStopOf } from './released'

const stop = (name: string, code: string, ...paths: string[]) => receiptStopOf({ name, code, paths })
it('says what stopped a released receipt', () => {
  expect(stop('PeriodLockedError', 'conflict', 'moves/0/occurredAt')).toBe('MONTH')
  expect(stop('ConflictError', 'conflict', 'period/HARD_LOCKED')).toBe('MONTH')
  expect(stop('ForbiddenError', 'forbidden')).toBe('RIGHT')
  expect(stop('ValidationError', 'validation_failed', 'body/locationId')).toBe('PLACE')
  expect(stop('InvalidStateError', 'invalid_state')).toBe('ORDER')
  expect(stop('ConflictError', 'conflict')).toBe('OTHER')
})
it('a closed month is not asked again: it would only find another month', () => {
  expect(receiptAskedAgain('MONTH')).toBe(false)
  expect(receiptAskedAgain('RIGHT')).toBe(true)
  expect(receiptAskedAgain(null)).toBe(true)
})
