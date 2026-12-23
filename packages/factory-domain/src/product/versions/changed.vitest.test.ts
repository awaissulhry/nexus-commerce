import { describe, expect, it } from 'vitest'
import type { BomLineFacts, SpecSnapshot } from './compare'
import { thingsChanged } from './changed'

const line = (over: Partial<BomLineFacts>): BomLineFacts => ({
  id: 'l1', seq: 10, itemId: 'i1', item: 'LEA-1 Cowhide', placement: null, colourwayId: null, colourway: null, qty: '2.4', uom: 'M2', wastagePct: '10', sizeDependent: false, sizes: {}, colourDependent: false, colours: [],
  itemColour: 'BLK', supplier: null, section: null, parentSeq: null, subAssembly: null, customerSupplied: null, issueToSubcontract: false, sourceKey: null, option: null, routingSeq: 10, mtm: null, alternates: [], note: null, ...over,
})
const version = (over: Partial<SpecSnapshot>): SpecSnapshot => ({
  revision: { id: 'r', revision: 1, status: 'RELEASED', labelTemplate: null, plannedHideYieldPct: null, outputQuantity: 1, outputUom: 'PCS', releasedColourways: [], releasedSizes: [], minutesPerGarment: '0' },
  bom: [line({})], routing: [], measurements: null, protectors: [], pieces: [], ...over,
})
const names = (after: SpecSnapshot, eye: 'CUSTOMER' | 'PIECE', before = version({})) => thingsChanged(before, after, eye).map((one) => one.en)

describe('what is different for the customer', () => {
  it('a copy is the same product, whatever the factory keeps on it: ids, places, waste, notes, amounts written another way', () => {
    const copy = version({ bom: [line({ id: 'l9', seq: 20, wastagePct: '12', note: 'Made up', supplier: 'Made up', routingSeq: 30, qty: '2.4000' })], routing: [] })
    expect(names(copy, 'CUSTOMER')).toEqual([])
    expect(names(copy, 'PIECE')).toEqual([])
  })

  it('an amount: not on a design, but on the piece in their hands', () => {
    const more = version({ bom: [line({ qty: '3' })] })
    expect(names(more, 'CUSTOMER')).toEqual([])
    expect(names(more, 'PIECE')).toEqual(['LEA-1 Cowhide'])
    const sizes = version({ bom: [line({ sizeDependent: true, sizes: { 50: '2.4', 52: '2.5' } })] })
    expect(names(version({ bom: [line({ sizeDependent: true, sizes: { 52: '2.50', 50: '2.4' } })] }), 'PIECE', sizes)).toEqual([])
  })

  it('a material in, out or in another colour is named, each once', () => {
    expect(names(version({ bom: [line({}), line({ id: 'l2', itemId: 'i2', item: 'ZIP-9 Zip' })] }), 'CUSTOMER')).toEqual(['ZIP-9 Zip'])
    expect(names(version({ bom: [] }), 'CUSTOMER')).toEqual(['LEA-1 Cowhide'])
    expect(names(version({ bom: [line({ itemColour: 'RED' })] }), 'CUSTOMER')).toEqual(['LEA-1 Cowhide'])
  })

  it('the measures and the pattern in the reader’s language', () => {
    const measured = (nominal: string) => version({ measurements: { status: 'APPROVED', baseSize: '50', gradeRule: null, points: [{ pointId: 'p', point: 'CHEST', uom: 'CM', seq: 1, values: { 50: { nominal, minus: '1', plus: '1' } } }] } })
    expect(thingsChanged(measured('54'), measured('55'), 'CUSTOMER')).toEqual([{ en: 'the measures', it: 'le misure' }])
    const piece = { id: 'x', seq: 1, name: 'Back', quantity: 1, line: null, minGrade: null, grain: 'NONE', sizes: [], note: null }
    expect(names(version({ pieces: [piece] }), 'CUSTOMER')).toEqual([])
    expect(names(version({ pieces: [piece] }), 'PIECE')).toEqual(['the pattern'])
  })
})
