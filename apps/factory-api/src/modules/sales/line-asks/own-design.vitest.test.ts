import { describe, expect, it } from 'vitest'
import type { CustomerCatalogue } from '../portal-ordering/catalogue'
import { planRow, type WriteFacts } from './portal'

/**
 * A new line asked after Confirm may name a design of the customer's OWN that its catalogue does not offer yet (New… makes one), by the
 * draft's own rule: a described or made-to-measure ask, never a catalogue one. Every name and id is made up.
 */
const OWN = '0194f0e2-1940-7000-8000-000000000001'
const RED = '0194f0e2-1940-7000-8000-000000000002'
/** A colour of it made for another customer: the catalogue read never holds it (own-designs.ts). */
const THEIRS = '0194f0e2-1940-7000-8000-000000000003'
const OTHER = '0194f0e2-1940-7000-8000-000000000004'
const catalogue: CustomerCatalogue = {
  currency: 'EUR',
  chain: { levels: [] } as unknown as CustomerCatalogue['chain'],
  styles: new Map(),
  priced: new Set(),
  own: new Map([[OWN, { id: OWN, code: 'ST-0011', range: [], colourways: [{ id: RED, code: 'RED', name: 'Red', available: true }] }]]),
  codes: new Map([[OWN, { code: 'ST-0011', name: 'Race suit No. 27' }], [OTHER, { code: 'ST-0099', name: 'Another customer’s suit' }]]),
  colourways: new Map([[RED, { styleId: OWN, code: 'RED', name: 'Red' }]]),
}
const facts: WriteFacts = { byId: new Map(), byKey: new Map(), catalogue, mtm: { open: true, garmentTypes: [] }, addresses: new Map(), columns: new Map() }
const asked = (row: Partial<Parameters<typeof planRow>[1]>) => planRow(facts, { key: 'r-1', ...row }, 0, 'en')

describe('a new line asked with a design of the customer’s own', () => {
  it('is a described ask of that design, with no colour yet or one of its own', () => {
    expect(asked({ styleId: OWN, size: '52', pieces: 2 })).toMatchObject({ cells: { kind: 'DESCRIBED', styleId: OWN, colourwayId: null, size: '52', quantity: 2 } })
    expect(asked({ styleId: OWN, colourwayId: RED, size: '52', pieces: 2 })).toMatchObject({ cells: { kind: 'DESCRIBED', styleId: OWN, colourwayId: RED } })
  })
  it('may be made to measure', () => {
    expect(asked({ styleId: OWN, madeToMeasure: true })).toMatchObject({ cells: { kind: 'MADE_TO_MEASURE', styleId: OWN } })
  })
  it('made to measure after Confirm is one row for each person: 1 is asked, 3 is refused in words, never read as 1', () => {
    expect(asked({ styleId: OWN, madeToMeasure: true, pieces: 1 })).toMatchObject({ cells: { kind: 'MADE_TO_MEASURE', quantity: null } })
    expect(asked({ styleId: OWN, madeToMeasure: true, pieces: 3 })).toMatchObject({ ok: false, code: 'MTM_ONE_PERSON', words: { en: 'Made to measure, one row for each person: type 1 and add a row for each of the others.' } })
  })
  it('another customer’s design has the words of an unknown one, and a colour made for another customer is not its colour', () => {
    for (const styleId of [OTHER, '0194f0e2-1940-7000-8000-0000000000ff']) expect(asked({ styleId, size: '52', pieces: 2 })).toMatchObject({ ok: false, code: 'INVALID', issues: [{ path: 'body/rows/0/styleId', message: 'Not a style of your catalogue.' }] })
    expect(asked({ styleId: OWN, colourwayId: THEIRS, size: '52', pieces: 2 })).toMatchObject({ ok: false, code: 'INVALID', issues: [{ path: 'body/rows/0/colourwayId', message: 'Not an available colour of ST-0011.' }] })
  })
})
