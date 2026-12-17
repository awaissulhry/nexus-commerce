import { describe, expect, it } from 'vitest'
import { newId } from '../../core/ids'
import type { Permission } from '../../core/permissions'
import { DEADLINE, dayPasses, listFilters, PAST, readTerm, rowTest, withAsk, wordRange, type Ask } from './spec'
import { FILTER_LIMITS, filterTerm, formatTerm, parseTerm } from './term'

/** N33: the filter bar's one term and a list's description (pure). Made-up ids, codes and amounts only. */

const A = newId()
const B = newId()
const SPEC = listFilters({
  list: 'lab.rows',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['OPEN', 'DONE'] },
    { key: 'carrier', kind: 'choice', codes: true },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'total', kind: 'amount', needs: ['money.price'] },
    { key: 'pieces', kind: 'number' },
  ],
})
const all = () => true
const noPrice = (permission: Permission) => permission !== 'money.price'
const TODAY = '2026-12-17' // a Thursday

describe('the term', () => {
  it('reads and writes several values, words and bounds, the same both ways', () => {
    const term = `customer:${A},${B};status:OPEN;due:late,this-week;total>=1000;total<=250000`
    const { clauses, problems } = parseTerm(term)
    expect(problems).toEqual([])
    expect(formatTerm(clauses)).toBe(term)
  })

  it('keeps a value with the signs of the term itself', () => {
    const written = formatTerm([{ key: 'carrier', op: 'any', values: ['A,B;C%', 'à/è'] }])
    expect(written).toBe('carrier:A%2CB%3BC%25,à/è')
    expect(parseTerm(written).clauses[0]!.values).toEqual(['A,B;C%', 'à/è'])
  })

  it('says what it cannot read and never drops it in silence', () => {
    expect(parseTerm('status=OPEN').problems).toHaveLength(1)
    expect(parseTerm('status:').problems).toHaveLength(1)
    expect(parseTerm(`status:${Array.from({ length: FILTER_LIMITS.values + 1 }, (_, i) => i).join(',')}`).problems).toHaveLength(1)
    expect(filterTerm().safeParse('x'.repeat(FILTER_LIMITS.term + 1)).success).toBe(false)
    expect(parseTerm('').clauses).toEqual([])
  })
})

describe('a term against its list', () => {
  it('gives what each field asks', () => {
    const { asks, problems, refused } = readTerm(SPEC, `customer:${A};due:none;due>=2026-12-01;pieces<=3.5`, all)
    expect({ problems, refused }).toEqual({ problems: [], refused: [] })
    expect(Object.fromEntries(asks)).toEqual({
      customer: { kind: 'choice', values: [A] },
      due: { kind: 'day', words: ['none'], from: '2026-12-01', to: null },
      pieces: { kind: 'number', min: null, max: 3.5 },
    })
  })

  it('refuses a field the list does not have, a wrong value and a wrong sign', () => {
    for (const term of ['colour:RED', 'status:LOST', 'customer:apex', 'due:someday', 'due>=2026-02-30', 'total>=10.50', 'total:1000', 'status>=OPEN']) {
      const read = readTerm(SPEC, term, all)
      expect(read.problems, term).toHaveLength(1)
      expect(read.asks.size, term).toBe(0)
    }
  })

  it('refuses a price field without the price right by its name, and asks nothing with it', () => {
    const read = readTerm(SPEC, 'status:OPEN;total>=1000', noPrice)
    expect(read.refused).toEqual(['total'])
    expect([...read.asks.keys()]).toEqual(['status'])
  })

  it('changes one field and leaves the others, also one the person may not use', () => {
    const term = 'status:OPEN;total>=1000'
    const due: Ask = { kind: 'day', words: ['late'], from: null, to: null }
    expect(withAsk(term, 'due', due)).toBe('status:OPEN;total>=1000;due:late')
    expect(withAsk(term, 'status', { kind: 'choice', values: ['DONE', 'OPEN'] })).toBe('status:DONE,OPEN;total>=1000')
    expect(withAsk(term, 'status', null)).toBe('total>=1000')
    expect(withAsk('', 'pieces', { kind: 'number', min: 1, max: 2 })).toBe('pieces>=1;pieces<=2')
  })
})

describe('days', () => {
  it('turns a word into days from today', () => {
    expect(wordRange('late', TODAY)).toEqual({ from: null, to: '2026-12-16' })
    expect(wordRange('this-week', TODAY)).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(wordRange('next-30-days', TODAY)).toEqual({ from: TODAY, to: '2027-01-15' })
    for (const word of PAST) expect(wordRange(word, TODAY).from).not.toBeNull()
  })

  it('late is only a row still open; no date is only a row without one; words are OR, a window is AND', () => {
    const ask = (words: readonly (typeof DEADLINE)[number][], from: string | null = null, to: string | null = null) => ({ kind: 'day' as const, words, from, to })
    expect(dayPasses(ask(['late']), '2026-12-16', TODAY)).toBe(true)
    expect(dayPasses(ask(['late']), '2026-12-16', TODAY, false)).toBe(false)
    expect(dayPasses(ask(['late']), TODAY, TODAY)).toBe(false)
    expect(dayPasses(ask(['none']), null, TODAY)).toBe(true)
    expect(dayPasses(ask(['late', 'none']), null, TODAY)).toBe(true)
    expect(dayPasses(ask(['today']), null, TODAY)).toBe(false)
    expect(dayPasses(ask([], '2026-12-17', '2026-12-18'), '2026-12-18', TODAY)).toBe(true)
    expect(dayPasses(ask([], '2026-12-17', null), null, TODAY)).toBe(false)
  })
})

describe('rows in memory', () => {
  it('keeps the rows that meet every field', () => {
    const rows = [
      { id: 1, customer: A, status: 'OPEN', carriers: ['X', 'Y'], due: '2026-12-10', total: 5000, pieces: 2 },
      { id: 2, customer: B, status: 'DONE', carriers: [], due: '2026-12-10', total: null, pieces: 9 },
      { id: 3, customer: A, status: 'OPEN', carriers: ['X'], due: null, total: 900, pieces: 4 },
    ]
    const kept = (term: string) => {
      const test = rowTest<typeof SPEC, (typeof rows)[number]>(
        SPEC,
        readTerm(SPEC, term, all).asks,
        {
          customer: (row) => row.customer,
          status: (row) => row.status,
          carrier: (row) => row.carriers,
          due: (row) => ({ day: row.due, open: row.status === 'OPEN' }),
          total: (row) => row.total,
          pieces: (row) => row.pieces,
        },
        TODAY,
      )
      return rows.filter(test).map((row) => row.id)
    }
    expect(kept('')).toEqual([1, 2, 3])
    expect(kept(`customer:${A}`)).toEqual([1, 3])
    expect(kept('carrier:Y')).toEqual([1])
    expect(kept('due:late')).toEqual([1])
    expect(kept('due:late,none')).toEqual([1, 3])
    expect(kept('total>=1000')).toEqual([1])
    expect(kept(`customer:${A};pieces>=3`)).toEqual([3])
  })
})
