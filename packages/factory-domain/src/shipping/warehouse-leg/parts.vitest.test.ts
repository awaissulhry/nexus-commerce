import { describe, expect, it } from 'vitest'
import { draftSourceDdt, SOURCE_DDT_REASONS, sourceIssueStateProblems } from '../ddt/sources'
import { PART_REFUSALS, PART_WORDS, partBackHeld, partHeld, partPieces, partRemark, partWeightKg, piecesLeft, serialsLeft, type PartLine, type PartState } from './parts'

const line = (id: string, more: Partial<PartLine> = {}): PartLine => ({ shipmentLineId: id, quantity: 3, sent: 0, serials: [], sentSerials: [], ...more })
const there: PartState = { shipmentStatus: 'SHIPPED', leg: { arrived: true, forwarded: false }, liveNote: 'TRANSFER', inPackage: false, left: 3 }

describe('when a piece may go out on its own', () => {
  it('while it lies in our warehouse, and nothing took the whole', () => {
    expect(partHeld(there)).toBeNull()
    expect(partHeld({ ...there, liveNote: null })).toBeNull()
    expect(partHeld({ ...there, leg: null })).toBe('NO_LEG')
    expect(partHeld({ ...there, leg: { arrived: false, forwarded: false } })).toBe('NOT_THERE')
    expect(partHeld({ ...there, shipmentStatus: 'DELIVERED' })).toBe('NOT_THERE')
    expect(partHeld({ ...there, leg: { arrived: true, forwarded: true } })).toBe('ALL_GONE')
    expect(partHeld({ ...there, left: 0 })).toBe('ALL_GONE')
    expect(partHeld({ ...there, liveNote: 'SALE' })).toBe('WHOLE_NOTE')
    expect(partHeld({ ...there, inPackage: true })).toBe('IN_PACKAGE')
  })
})

describe('which pieces go', () => {
  it('never more than are still there, each line once', () => {
    const lines = [line('a', { sent: 2 }), line('b')]
    expect(piecesLeft(lines)).toBe(4)
    expect(partPieces(lines, [])).toEqual({ refusal: 'NOTHING_CHOSEN' })
    expect(partPieces(lines, [{ shipmentLineId: 'a', quantity: 2 }])).toEqual({ refusal: 'TOO_MANY', shipmentLineId: 'a' })
    expect(partPieces(lines, [{ shipmentLineId: 'x', quantity: 1 }])).toEqual({ refusal: 'NOT_ON_IT', shipmentLineId: 'x' })
    expect(partPieces(lines, [{ shipmentLineId: 'b', quantity: 1 }, { shipmentLineId: 'b', quantity: 1 }])).toEqual({ refusal: 'NOT_ON_IT', shipmentLineId: 'b' })
    expect(partPieces(lines, [{ shipmentLineId: 'a', quantity: 1 }, { shipmentLineId: 'b', quantity: 0 }])).toEqual({ refusal: null, pieces: [{ shipmentLineId: 'a', quantity: 1, serials: [] }] })
  })
  it('garments with a number: which one, unless there is no choice', () => {
    const numbered = line('a', { quantity: 2, sent: 0, serials: ['S-2', 'S-1'] })
    expect(serialsLeft(numbered)).toEqual(['S-1', 'S-2'])
    expect(partPieces([numbered], [{ shipmentLineId: 'a', quantity: 1 }])).toMatchObject({ refusal: 'WHICH_NUMBERS' })
    expect(partPieces([numbered], [{ shipmentLineId: 'a', quantity: 1, serials: ['S-9'] }])).toMatchObject({ refusal: 'WHICH_NUMBERS' })
    expect(partPieces([numbered], [{ shipmentLineId: 'a', quantity: 1, serials: ['S-2'] }])).toMatchObject({ refusal: null, pieces: [{ serials: ['S-2'] }] })
    expect(partPieces([numbered], [{ shipmentLineId: 'a', quantity: 2 }])).toMatchObject({ refusal: null, pieces: [{ serials: ['S-1', 'S-2'] }] })
    expect(partPieces([{ ...numbered, sent: 1, sentSerials: ['S-1'] }], [{ shipmentLineId: 'a', quantity: 1 }])).toMatchObject({ refusal: null, pieces: [{ serials: ['S-2'] }] })
  })
})

describe('back, weight and words', () => {
  it('is taken back once, and never after the shipment arrived', () => {
    expect(partBackHeld({ takenBack: false, arrived: false }, 'SHIPPED')).toBeNull()
    expect(partBackHeld({ takenBack: true, arrived: false }, 'SHIPPED')).toBe('TAKEN_BACK')
    expect(partBackHeld({ takenBack: false, arrived: false }, 'DELIVERED')).toBe('OVER')
  })
  it('its share of the weight, rounded up to a tenth', () => {
    expect(partWeightKg(24_000, 12, 1)).toBe('2.0')
    expect(partWeightKg(10_100, 4, 1)).toBe('2.6')
    expect(partWeightKg(100, 12, 1)).toBe('0.1')
    expect(partWeightKg(null, 12, 1)).toBeNull()
  })
  it('every refusal has words in both languages; the paper says where it starts', () => {
    for (const code of PART_REFUSALS) for (const locale of ['en', 'it'] as const) expect(PART_WORDS[code][locale].length, code).toBeGreaterThan(10)
    expect(partRemark({ name: 'Seedport warehouse', city: 'Seedport' }, 'en')).toBe('It leaves from our warehouse Seedport warehouse, Seedport')
  })
})

describe('its delivery note', () => {
  const facts = {
    source: { type: 'ShipmentWarehousePart' as const, id: 'p', number: 'SH-1 / 1', state: 'SENT' },
    company: { name: 'Seed Factory', legalName: 'Seed Factory S.r.l.', address: { line1: 'Via Seme 1', postalCode: '20100', city: 'Milano', country: 'IT' }, vatNumber: 'IT00000000000', fiscalCode: null } as never,
    recipient: { name: 'Seed Racing', address: { line1: 'Seed Street 1', postalCode: '80331', city: 'Munich', country: 'DE' } },
    defaultDestination: { name: 'Made-up Rider', line1: 'Demo Lane 2', postalCode: '10115', city: 'Berlin', country: 'DE' },
    defaultAppearance: 'cardboard box',
    goods: [{ sourceLineId: 'l', seq: 1, code: 'DEMO', description: 'Suit, black, size 52', quantity: '1', uom: 'PCS', batchNumber: null, serials: [], held: null }],
    liveDdts: [],
    cancelledDdts: [],
    references: [],
    language: 'en' as const,
  }
  it('is a sale, to the address of the part, with its pieces only', () => {
    expect(SOURCE_DDT_REASONS.ShipmentWarehousePart).toEqual(['SALE'])
    expect(sourceIssueStateProblems(facts)).toEqual([])
    expect(sourceIssueStateProblems({ ...facts, source: { ...facts.source, state: 'TAKEN_BACK' } })).toHaveLength(1)
    const { draft } = draftSourceDdt(facts, { transportBy: 'CARRIER', carrier: { name: 'Seed Courier' }, packages: 1, grossWeightKg: '2.0' }, new Date('2026-12-22T10:00:00.000Z'))
    expect(draft).toMatchObject({ reason: 'SALE', destination: { name: 'Made-up Rider', city: 'Berlin' }, lines: [{ quantity: '1', sourceLineId: 'l' }] })
  })
})
