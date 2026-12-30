import { describe, expect, it } from 'vitest'
import { dayTyped, fromBeforeProblems, rowsPasted } from './rules'

describe('what was open on the first day', () => {
  it('reads a day as people and sheets write it, the day first; never guesses one', () => {
    expect(['3/12/2026', '03.12.26', '3-12-2026', '2026-12-03', '46359', '03/12/2026 00:00:00'].map(dayTyped)).toEqual(Array(6).fill('2026-12-03'))
    expect(['3-dic-26', '3 dicembre 2026', '03-Dec-2026', '3-dic.-26', '03122026'].map(dayTyped)).toEqual(Array(5).fill('2026-12-03'))
    expect(['31-feb-26', '3-xyz-26', '99122026'].map(dayTyped)).toEqual(Array(3).fill(null))
    expect(['', '31/2/2026', '12/31/2026', 'ieri', '3/12', '1/1/1999', '463590'].map(dayTyped)).toEqual(Array(7).fill(null))
  })

  it('says what is missing in a row, each at its field', () => {
    const row = { who: 'Demo', number: '88', day: '2026-11-03', due: '2026-12-03', amount: 122_000 }
    expect(fromBeforeProblems(row, '2026-12-29')).toEqual([])
    expect(fromBeforeProblems({ ...row, due: undefined }, '2026-12-29')).toEqual([])
    expect(fromBeforeProblems({ who: ' ', number: '', day: null, due: null, amount: 0 }, '2026-12-29')).toEqual(['who', 'number', 'day', 'due', 'amount'])
    expect(fromBeforeProblems({ ...row, day: '2027-01-02', due: undefined }, '2026-12-29')).toEqual(['dayLater'])
    expect(fromBeforeProblems({ ...row, due: '2026-11-02' }, '2026-12-29')).toEqual(['due'])
  })

  it('takes cells copied from a sheet: by the names of its first line, in whatever order, or in the page’s own order', () => {
    const own = { who: 'Moda Demo S.r.l.', number: '88/2026', day: '03/11/2026', due: '03/12/2026', amount: '1.220,00' }
    expect(rowsPasted('Moda Demo S.r.l.\t88/2026\t03/11/2026\t03/12/2026\t1.220,00\r\n\r\n')).toEqual([own])
    expect(rowsPasted('Data\tCliente\tNumero\tNote\tResiduo\n03/11/2026\tModa Demo S.r.l.\t88/2026\tx\t1.220,00')).toEqual([{ ...own, due: '' }])
    expect(rowsPasted('Moda Demo S.r.l.\t88/2026\t03/11/2026\t1.220,00')).toEqual([{ ...own, due: '' }])
    // A customer called "Numero" is no first line of a sheet.
    expect(rowsPasted('Numero\t1\t03/11/2026\t03/12/2026\t5')).toHaveLength(1)
    expect(rowsPasted('  \n')).toEqual([])
  })
})
