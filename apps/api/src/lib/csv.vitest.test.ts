import { expect, it } from 'vitest'
import { csvDocument, textCell } from './csv.js'

it('🔴 a text from outside is never a formula; a number stays a number', () => {
  expect(['=1+1', '+cmd', '-x', '@SUM(A1)', '\tx'].map(textCell)).toEqual(["'=1+1", "'+cmd", "'-x", "'@SUM(A1)", "'\tx"])
  expect(['-4.10', '+39', '1 × glove', 'Marco', '', null, undefined].map(textCell)).toEqual(['-4.10', '+39', '1 × glove', 'Marco', '', '', ''])
  expect(csvDocument(['a'], [[textCell('=a,b')]])).toBe('a\r\n"\'=a,b"\r\n')
})
