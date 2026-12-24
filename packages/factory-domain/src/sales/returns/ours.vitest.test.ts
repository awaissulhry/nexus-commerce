import { describe, expect, it } from 'vitest'
import { oursAnswer, oursWords, OURS_REFUSALS, type NumberFacts, type OursFacts } from './ours'

const garment = (over: Partial<NumberFacts> = {}): NumberFacts => ({ number: 'SN-1', state: 'RELEASED', sample: false, sent: null, packed: null, waits: null, inStock: true, ...over })
const facts = (over: Partial<OursFacts> = {}): OursFacts => ({ pieces: 1, byNumber: garment(), counted: null, onShelves: 3, elsewhere: 0, hasItemCode: true, ...over })
const by = (over: Partial<NumberFacts>, rest: Partial<OursFacts> = {}) => {
  const answer = oursAnswer(facts({ byNumber: garment(over), ...rest }))
  return answer.refusal ?? (answer.forWorkOrder ? `${answer.way} of its work order` : answer.way)
}

describe('"It is ours": where is this garment now', () => {
  it('sold to them, or to somebody else: it is not ours', () => {
    expect(by({ state: 'SHIPPED', sent: { toThem: true, order: 'SO-1' } })).toBe('SOLD_TO_THEM')
    expect(by({ state: 'SHIPPED', sent: { toThem: false, order: null } })).toBe('SOLD_TO_OTHER')
    // Nobody knows where it went: never "sold to them".
    expect(by({ state: 'SHIPPED', sent: null })).toBe('SOLD_TO_OTHER')
  })

  it('the stock counts it: no new piece', () => {
    expect(by({})).toBe('SHELF')
    // Somebody corrected the count since: the shelf has none, so this one is missing in the books.
    expect(by({}, { onShelves: 0 })).toBe('NEW')
    // None here, some at another site: the person says if it is one of those. No: a count here took it off when it was missing.
    expect([null, true, false].map((counted) => by({}, { onShelves: 0, elsewhere: 2, counted }))).toEqual(['COUNTED', 'OTHER_SITE', 'NEW'])
    expect(oursAnswer(facts({ onShelves: 0, elsewhere: 2 })).asks).toBe(true)
    expect(oursAnswer(facts()).asks).toBeUndefined()
    // Released, and nobody reported it finished into stock: the shelf holds garments of another work order.
    expect(by({ inStock: false })).toBe('NEW of its work order')
  })

  it('never passed, or a void number: into quarantine', () => {
    expect([by({ state: 'MADE', inStock: false }), by({ state: 'MADE' }), by({ state: 'VOID', inStock: false })]).toEqual(['NEW of its work order', 'NEW of its work order', 'NEW'])
  })

  it('one number is one garment, once', () => {
    expect(by({}, { pieces: 5 })).toBe('ONE_NUMBER')
    expect(by({ waits: { returnNumber: 'R-1' } })).toBe('TAKEN')
    expect(by({ packed: { shipment: 'SH-1' } })).toBe('PACKED')
    expect(by({ sample: true, state: 'MADE' })).toBe('SAMPLE')
    expect(by({}, { hasItemCode: false })).toBe('NO_ITEM')
  })

  it('only a code: the person says if the stock counts it', () => {
    const code = (over: Partial<OursFacts>) => {
      const answer = oursAnswer(facts({ byNumber: null, ...over }))
      return answer.refusal ?? answer.way
    }
    expect([code({}), code({ counted: false }), code({ counted: true, pieces: 3 }), code({ counted: true, pieces: 4 }), code({ hasItemCode: false })]).toEqual(['COUNTED', 'NEW', 'SHELF', 'NOT_ON_SHELF', 'NO_ITEM'])
  })

  it('every refusal says what to do, and names an order, a shipment or a return only when it is given', () => {
    const names = { label: 'SN-1', pieces: 5, onShelves: 2, order: null, shipment: null, returnNumber: null }
    for (const refusal of OURS_REFUSALS) expect(oursWords(refusal, names), refusal).toMatch(/[.]$/)
    expect(oursWords('SOLD_TO_OTHER', names)).toBe('SN-1 went to another customer: it is theirs, not ours. It goes to its owner by hand; decide "Scrap" here: no money moves.')
    expect(oursWords('SOLD_TO_THEM', { ...names, order: 'SO-7' })).toBe('SN-1 was sold to them on order SO-7: link this row to that order.')
  })
})
