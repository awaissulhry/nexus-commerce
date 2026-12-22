import { describe, expect, it } from 'vitest'
import { readyDesign, readyOf, withTemplateWords } from './design'
import { endOf, inUse, lookFor, type LookVersion } from './in-use'
import { PAPERS } from './papers'

/* Which look dresses which paper: the newest in use of the customer that names it, else of everybody. Made-up days. */
const at = (day: number): string => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`
const look = (id: string, fields: Partial<LookVersion> = {}): LookVersion => ({ id, scope: 'EVERYBODY', partyId: null, revision: 1, papers: ['INVOICE', 'QUOTE'], usedAt: at(1), stoppedAt: null, ...fields })

describe('the look of a paper', () => {
  const everybody = look('all')
  const newer = look('all2', { revision: 2, usedAt: at(5), papers: ['QUOTE'] })
  const own = look('own', { scope: 'CUSTOMER', partyId: 'p1', papers: ['INVOICE'], usedAt: at(2) })

  it("is the customer's own, else everybody's newest that names it, else none", () => {
    const looks = [everybody, newer, own]
    expect(lookFor(looks, 'INVOICE', 'p1')?.id).toBe('own')
    expect(lookFor(looks, 'QUOTE', 'p1')?.id).toBe('all2')
    expect(lookFor(looks, 'INVOICE', 'p2')?.id).toBe('all')
    expect(lookFor(looks, 'INVOICE', null)?.id).toBe('all')
    expect(lookFor(looks, 'DDT', 'p1')).toBeNull()
  })

  it('is never a draft, a stopped one, or the look of one invoice', () => {
    expect(lookFor([look('draft', { usedAt: null, papers: [] })], 'INVOICE', null)).toBeNull()
    expect(lookFor([look('stopped', { stoppedAt: at(3) }), look('old', { usedAt: at(1) })], 'INVOICE', null)?.id).toBe('old')
    expect(lookFor([look('one', { scope: 'PAPER', partyId: 'p1' })], 'INVOICE', 'p1')).toBeNull()
  })
})

describe('the versions of one group of people', () => {
  const first = look('v1', { revision: 1, usedAt: at(1), papers: [...PAPERS] })
  const second = look('v2', { revision: 2, usedAt: at(4), papers: ['INVOICE'] })
  const third = look('v3', { revision: 3, usedAt: at(8), papers: [...PAPERS] })

  it('share the papers: each paper is dressed by the newest that names it', () => {
    expect(inUse([first, second], PAPERS).map((entry) => [entry.look.id, entry.papers.length])).toEqual([['v2', 1], ['v1', PAPERS.length - 1]])
    expect(inUse([first, second, third], PAPERS).map((entry) => entry.look.id)).toEqual(['v3'])
  })

  it('end when their last paper is taken, or when they are stopped', () => {
    expect(endOf(first, [first, second], PAPERS)).toBeNull()
    expect(endOf(first, [first, second, third], PAPERS)).toBe(at(8))
    expect(endOf(second, [first, second, third], PAPERS)).toBe(at(8))
    expect(endOf({ ...third, stoppedAt: at(9) }, [first, second], PAPERS)).toBe(at(9))
    expect(endOf(look('draft', { usedAt: null }), [first], PAPERS)).toBeNull()
  })
})

describe('a ready look', () => {
  it('is known as itself with the words a company wrote before, and with another colour; not once a place or a letter changed', () => {
    const template = { type: 'QUOTE' as const, language: 'it' as const, revision: 1, header: 'Parole inventate.', terms: null, footer: 'Grazie.', fieldsShown: [] }
    expect(readyOf(withTemplateWords(readyDesign('BAND'), [template]))).toBe('BAND')
    expect(readyOf({ ...readyDesign('CLEAR'), colour: '#c2410c' })).toBe('CLEAR')
    expect(readyOf({ ...readyDesign('CLEAR'), letters: 'BOOK' })).toBeNull()
    // The keys of a design come back from the database in another order.
    expect(readyOf(JSON.parse(JSON.stringify(readyDesign('LETTER'), Object.keys(readyDesign('LETTER')).sort().concat(['id', 'cells', 'at', 'span', 'thing', 'kind', 'height', 'align', 'perRow', 'band', 'thick', 'mine', 'lines', 'after', 'columns', 'key', 'width', 'stripes', 'count', 'sums', ...PAPERS]))))).toBe('LETTER')
  })
})
