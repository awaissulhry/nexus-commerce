import { expect, it } from 'vitest'
import { ownNumberProblems } from './own-numbers'

const at = (numbers: object, country = 'IT') => ownNumberProblems({ country, ...numbers }).map((problem) => problem.path)
it('our own numbers have their check digit, as a customer’s', () => {
  expect(at({ vatNumber: 'IT12345670009', fiscalCode: '12345670009' })).toEqual([])
  expect(at({ vatNumber: '123 4567 0009' })).toEqual([])
  for (const wrong of ['IT12345670008', 'IT123', 'DE123456789', '1234567000A']) expect(at({ vatNumber: wrong }), wrong).toEqual(['vatNumber'])
  for (const wrong of ['12345670008', '123', 'RSSMRA80A01H501X']) expect(at({ fiscalCode: wrong }), wrong).toEqual(['fiscalCode'])
  expect(at({ fiscalCode: 'rssmra80a01h501u' })).toEqual([])
})
it('an empty one is missing, not wrong; abroad they stand as typed', () => {
  expect(at({ vatNumber: null, fiscalCode: ' ' })).toEqual([])
  expect(at({ vatNumber: '1234567-8', fiscalCode: 'NTN 5' }, 'PK')).toEqual([])
})
