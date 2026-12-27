import { expect, it } from 'vitest'
import { csvDocument, forExcel, textCell } from './csv.js'

it('🔴 a text from outside is never a formula; a number stays a number', () => {
  expect(['=1+1', '+cmd', '-x', '@SUM(A1)', '\tx'].map(textCell)).toEqual(["'=1+1", "'+cmd", "'-x", "'@SUM(A1)", "'\tx"])
  expect(['-4.10', '+39', '1 × glove', 'Marco', '', null, undefined].map(textCell)).toEqual(['-4.10', '+39', '1 × glove', 'Marco', '', '', ''])
  expect(csvDocument(['a'], [[textCell('=a,b')]])).toBe('a\r\n"\'=a,b"\r\n')
})

it('a file for a person starts with the mark that lets Excel read é, í and ü, once', () => {
  expect(forExcel(csvDocument(['Buyer'], [['Lucía']]))).toBe('\uFEFFBuyer\r\nLucía\r\n')
  expect(forExcel(forExcel('a'))).toBe('\uFEFFa')
})
