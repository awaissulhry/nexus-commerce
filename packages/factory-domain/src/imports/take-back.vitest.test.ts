import { describe, expect, it } from 'vitest'
import { newId } from '../core/ids'
import { productLinesOf, type HistoryRow } from '../product/history/rules'
import { STYLE_CODE } from '../product/styles/rules'
import { awayCode, holdsParts, isAwayCode, STAYS_BECAUSE, staysBecause } from './take-back'

describe('what keeps a product when its import is taken back', () => {
  const free = { inUse: false, tables: [] as string[], addedByAnother: false }
  it('nothing points to it: it goes', () => expect(staysBecause(free)).toBeNull())
  it('one reason is said, the one a person looks for first', () => {
    expect(staysBecause({ ...free, tables: ['StyleImage', 'BomLine', 'SalesOrderLine'] })).toBe('ORDER')
    expect(staysBecause({ inUse: true, tables: ['SalesOrderLine'], addedByAnother: true })).toBe('IN_USE')
    expect(['PriceListEntry', 'WorkOrder', 'LabelTemplate', 'RoutingOperation', 'StoredFile', 'Thread'].map((table) => staysBecause({ ...free, tables: [table] }))).toEqual(['PRICE', 'WORK', 'PAPER', 'MATERIALS', 'PICTURE', 'NOTE'])
    expect(staysBecause({ ...free, addedByAnother: true })).toBe('ADDED')
  })
  it('what may name any size keeps all that was added to a product; a price, a material or a picture only what it names', () => {
    expect(STAYS_BECAUSE.filter(holdsParts)).toEqual(['IN_USE', 'ORDER', 'WORK', 'PAPER', 'OTHER'])
    expect(holdsParts(null)).toBe(false)
  })
  it('a table nobody thought of keeps it too', () => expect(staysBecause({ ...free, tables: ['SomethingNew'] })).toBe('OTHER'))
})

describe('the code of a record that was put away', () => {
  it('leaves its own code free, is a code by the same rule, and is told from any other', () => {
    for (const code of ['A', 'JKT-01', 'A234567890123456-8901234', 'ABCDEFGHIJKLMNO-.QRSTUVW']) {
      const [one, two] = [newId(), newId()]
      const away = awayCode(code, one, 24)
      expect(away).toMatch(STYLE_CODE)
      expect(away).not.toBe(code)
      expect([isAwayCode(away, one), isAwayCode(away, two), isAwayCode(code, one)]).toEqual([true, false, false])
      expect(awayCode(code, two, 24)).not.toBe(away)
    }
  })
})

describe('the history of the product says it', () => {
  const row = (action: string, before: unknown, after: unknown) => ({ id: newId(), action, recordType: 'Style', recordId: newId(), before, after, reason: null, at: new Date(0), audience: 'OFFICE', actorId: newId() }) as unknown as HistoryRow
  const said = (action: string, before: unknown, after: unknown) => productLinesOf(row(action, before, after), () => null).map(({ code, from, to }) => ({ code, from, to }))
  it('put away and there again is its status; only some colours and sizes are its colours', () => {
    expect(said('imports.takeBack', { status: 'DRAFT', code: 'A' }, { status: 'ARCHIVED', code: 'A-1' })).toEqual([{ code: 'STATUS', from: 'DRAFT', to: 'ARCHIVED' }])
    expect(said('imports.bringBack', { status: 'ARCHIVED' }, { status: 'DRAFT' })).toEqual([{ code: 'STATUS', from: 'ARCHIVED', to: 'DRAFT' }])
    expect(said('imports.takeBack', { sizes: ['50', '52'] }, { sizes: ['50'] })).toMatchObject([{ code: 'COLOURWAYS' }])
  })
})
