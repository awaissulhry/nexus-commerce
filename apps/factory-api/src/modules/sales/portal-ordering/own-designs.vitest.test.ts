import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ownDesignInListOf } from './browse'
import { factsOf, namedStyleOf, type CustomerCatalogue } from './catalogue'
import { ownDesignsOf, type OwnDesign } from './own-designs'
import { checkCustomLine, customLineFactsOf } from './people'

/**
 * Session 2 PR 2 (N5, N14): a row may name a design of the customer's OWN that its catalogue does not offer (New… makes one), as a described
 * or made-to-measure line only; and a write whose rows are all refused writes nothing. Every name and id is made up.
 */
const PARTY = '0194f0e2-1940-7000-8000-00000000000a'
const COMPANY = '0194f0e2-1940-7000-8000-00000000000b'
const OWN = '0194f0e2-1940-7000-8000-000000000001'
const RED = '0194f0e2-1940-7000-8000-000000000002'
const GONE = '0194f0e2-1940-7000-8000-000000000003'
const OTHER = '0194f0e2-1940-7000-8000-000000000004'
const catalogue: CustomerCatalogue = {
  currency: 'EUR',
  chain: { levels: [] } as unknown as CustomerCatalogue['chain'],
  styles: new Map(),
  priced: new Set(),
  own: new Map([[OWN, { id: OWN, code: 'ST-0011', range: [], colourways: [{ id: RED, code: 'RED', name: 'Red', available: true }, { id: GONE, code: 'OLD-BLUE', name: 'Old blue', available: false }] }]]),
  codes: new Map([[OWN, { code: 'ST-0011', name: 'Race suit No. 27' }], [OTHER, { code: 'ST-0099', name: 'Another customer’s suit' }]]),
  colourways: new Map([[RED, { styleId: OWN, code: 'RED', name: 'Red' }]]),
}
const mtm = { open: true, garmentTypes: [] } as Parameters<typeof checkCustomLine>[2]
const asked = (over: Partial<Parameters<typeof checkCustomLine>[0]>) => checkCustomLine({ kind: 'DESCRIBED', quantity: 2, ...over }, catalogue, mtm)

describe('a row of the customer’s own design', () => {
  it('is allowed, described or made to measure, with no colour yet or an active one of the design', () => {
    expect(asked({ styleId: OWN })).toEqual([])
    expect(asked({ styleId: OWN, colourwayId: RED })).toEqual([])
    expect(checkCustomLine({ kind: 'MADE_TO_MEASURE', styleId: OWN, byPerson: true }, catalogue, mtm)).toEqual([])
  })
  it('a colour that is gone, or is not the design’s, is refused in words', () => {
    for (const colourwayId of [GONE, OTHER]) expect(asked({ styleId: OWN, colourwayId })).toEqual([{ path: 'body/line/colourwayId', message: 'Not an available colour of ST-0011.', words: { en: 'Not an available colour of ST-0011.', it: 'Questo colore non c’è per ST-0011.' } }])
  })
  it('any other style has the same words, whether it exists or not (another customer’s, an archived one, one of our drafts)', () => {
    const unknown = '0194f0e2-1940-7000-8000-0000000000ff'
    for (const styleId of [OTHER, unknown]) expect(asked({ styleId })).toEqual([{ path: 'body/line/styleId', message: 'Not a style of your catalogue.', words: { en: 'Not a style of your catalogue.', it: 'Questo modello non è nel vostro catalogo.' } }])
    expect(namedStyleOf(catalogue, OTHER)).toBeUndefined()
  })
  it('is never sold from the catalogue: no offered size, no price, so never a CATALOGUE line', () => {
    expect(factsOf(catalogue, OWN, RED)).toMatchObject({ sold: false, offered: [], priceNow: null })
  })
  it('says its size range in the list (the grid’s Size chips), and still that the factory works on it', () => {
    const design = { id: OWN, code: 'ST-0011', name: 'Race suit No. 27', nameI18n: null, productType: 'SUIT', season: null, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null, description: null, baseSize: null, sizes: ['50', '52'], colourways: [] } as unknown as OwnDesign
    const facts = { last: new Map(), orders: new Map([[OWN, 2]]), agreed: new Map() }
    expect(ownDesignInListOf(design, facts)).toMatchObject({ sizes: ['50', '52'], range: '', colours: [], worksOnIt: true, orders: 2, last: null })
    // It waits for its design while it is a draft, for its price when it is released and none is agreed, and for nothing once one is.
    const released = { ...design, status: 'ACTIVE' as const }
    expect(ownDesignInListOf({ ...design, status: 'DRAFT' }, facts)).toMatchObject({ waitsFor: 'DESIGN' })
    expect(ownDesignInListOf(released, facts)).toMatchObject({ waitsFor: 'PRICE' })
    expect(ownDesignInListOf(released, { ...facts, agreed: new Map([[OWN, { low: '265.00', high: '265.00' }]]) })).not.toHaveProperty('waitsFor')
  })
  it('has no "no longer sold" in the draft’s problems (Send, the office’s draft)', () => {
    const line = { id: 'l1', kind: 'DESCRIBED', quantity: 2, sizes: [], byPerson: false, styleId: OWN, colourwayId: RED, garmentType: null } as unknown as Parameters<typeof customLineFactsOf>[0]
    expect(customLineFactsOf(line, [], new Set(), catalogue, mtm)).toMatchObject({ style: { code: 'ST-0011', sold: true }, colourway: { name: 'Red', active: true } })
    expect(customLineFactsOf({ ...line, styleId: OTHER, colourwayId: null }, [], new Set(), catalogue, mtm)).toMatchObject({ style: { code: 'ST-0099', sold: false } })
  })
})

describe('the wall of the own designs', () => {
  it('reads only the customer’s own, not archived, of this company or every company, and only the styles asked for', async () => {
    const reads: unknown[] = []
    const db = { style: { findMany: async (query: { where: unknown }) => (reads.push(query.where), []) } } as unknown as Parameters<typeof ownDesignsOf>[0]
    await ownDesignsOf(db, { companyId: COMPANY, partyId: PARTY, offered: [], styleIds: [OWN, OTHER] })
    await ownDesignsOf(db, { companyId: COMPANY, partyId: PARTY, offered: [RED] })
    const wall = { brandPartyId: PARTY, status: { not: 'ARCHIVED' }, OR: [{ companyId: null }, { companyId: COMPANY }] }
    expect(reads).toEqual([{ ...wall, id: { in: [OWN, OTHER], notIn: [] } }, { ...wall, id: { notIn: [RED] } }])
  })
  it('reads only the colours everyone may have and those made for this customer, never one made for another', async () => {
    let select: { colourways?: { where?: unknown } } = {}
    const db = { style: { findMany: async (query: { select: typeof select }) => ((select = query.select), []) } } as unknown as Parameters<typeof ownDesignsOf>[0]
    await ownDesignsOf(db, { companyId: COMPANY, partyId: PARTY, offered: [], styleIds: [OWN] })
    expect(select.colourways?.where).toEqual({ OR: [{ brandPartyId: null }, { brandPartyId: PARTY }] })
  })
})

describe('a write whose rows are all refused', () => {
  it('starts no command: the version is checked, then the request is answered with each row’s reason', () => {
    const rows = readFileSync(new URL('./rows.ts', import.meta.url), 'utf8')
    const stop = rows.indexOf('if (plans.length === 0 && body.lineLayout === undefined) {')
    expect(stop).toBeGreaterThan(0)
    expect(stop).toBeLessThan(rows.indexOf("draft: 'portalOrdering.saveRows'"))
    expect(rows.slice(stop, stop + 400)).toContain('if (row.version !== body.version) throw await staleDraftError(writer, row.id)')
  })
})
