import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { CustomerCatalogue } from './catalogue'
import { checkCustomLine, customLineFactsOf } from './people'

/**
 * PR-25 (fault found while filming: the office's New order offered every style, then refused a style of our range on save with only
 * "This row is not valid."). The Owner's R3 (WORKFLOW-MAP § 1; "in manufacturing, everything should be able to be overridden"): a style
 * the customer's catalogue does not offer is a BUSINESS check, so the office may name one of OUR open range — the line keeps
 * STYLE_NOT_SOLD, said as a warning on its Product cell, and the office's Confirm asks to go on anyway. The portal keeps its catalogue.
 * Another customer's own design stays refused at both doors (R1, the brand wall: never overridable). Every name and id is made up.
 * Written, not run (Owner rule: the end check runs it).
 */
const RANGE = '0194f0e2-1940-7000-8000-000000000021'
const BLACK = '0194f0e2-1940-7000-8000-000000000022'
const OLD = '0194f0e2-1940-7000-8000-000000000023'
const THEIRS = '0194f0e2-1940-7000-8000-000000000024'
const catalogue: CustomerCatalogue = {
  currency: 'EUR',
  chain: { levels: [] } as unknown as CustomerCatalogue['chain'],
  styles: new Map(),
  priced: new Set(),
  own: new Map(),
  factoryRange: new Map([[RANGE, { id: RANGE, code: 'TEAM-HOOD', range: ['S', 'M', 'L'], colourways: [{ id: BLACK, code: 'BLK', name: 'Black', available: true }, { id: OLD, code: 'OLD', name: 'Old grey', available: false }] }]]),
  codes: new Map([[RANGE, { code: 'TEAM-HOOD', name: 'Team hoodie' }], [THEIRS, { code: 'ST-0099', name: 'Another customer’s suit' }]]),
  colourways: new Map([[BLACK, { styleId: RANGE, code: 'BLK', name: 'Black' }], [OLD, { styleId: RANGE, code: 'OLD', name: 'Old grey' }]]),
}
const mtm = { open: true, garmentTypes: [] } as Parameters<typeof checkCustomLine>[2]
const row = (over: Partial<Parameters<typeof checkCustomLine>[0]>, door: 'portal' | 'office') => checkCustomLine({ kind: 'DESCRIBED', quantity: 2, ...over }, catalogue, mtm, 'body/rows/0', door)

describe('PR-25: a style of our range the customer’s catalogue does not offer', () => {
  it('the office names it (R3: a warning, not a stop), with no colour yet or an active colour of it', () => {
    expect(row({ styleId: RANGE }, 'office')).toEqual([])
    expect(row({ styleId: RANGE, colourwayId: BLACK }, 'office')).toEqual([])
    expect(checkCustomLine({ kind: 'MADE_TO_MEASURE', styleId: RANGE, byPerson: true }, catalogue, mtm, undefined, 'office')).toEqual([])
  })
  it('a colour of it that is not active is still refused at the office, by its cell', () => {
    expect(row({ styleId: RANGE, colourwayId: OLD }, 'office')).toEqual([{ path: 'body/rows/0/colourwayId', message: 'Not an available colour of TEAM-HOOD.', words: { en: 'Not an available colour of TEAM-HOOD.', it: 'Questo colore non c’è per TEAM-HOOD.' } }])
  })
  it('the portal keeps its catalogue: the customer cannot name it (the default door is the portal)', () => {
    expect(row({ styleId: RANGE }, 'portal')).toEqual([{ path: 'body/rows/0/styleId', message: 'Not a style of your catalogue.', words: { en: 'Not a style of your catalogue.', it: 'Questo modello non è nel vostro catalogo.' } }])
    expect(checkCustomLine({ kind: 'DESCRIBED', quantity: 2, styleId: RANGE }, catalogue, mtm)).toEqual([{ path: 'body/line/styleId', message: 'Not a style of your catalogue.', words: { en: 'Not a style of your catalogue.', it: 'Questo modello non è nel vostro catalogo.' } }])
  })
  it('WALL: another customer’s own design is refused at BOTH doors, in the same words as an unknown style', () => {
    const unknown = '0194f0e2-1940-7000-8000-0000000000ff'
    for (const door of ['portal', 'office'] as const) for (const styleId of [THEIRS, unknown]) expect(row({ styleId }, door)).toEqual([{ path: 'body/rows/0/styleId', message: 'Not a style of your catalogue.', words: { en: 'Not a style of your catalogue.', it: 'Questo modello non è nel vostro catalogo.' } }])
  })
  it('the line keeps STYLE_NOT_SOLD (the warning and the Confirm’s question), and its active colour is never "discontinued"', () => {
    const line = { id: 'l1', kind: 'DESCRIBED', quantity: 2, sizes: [], byPerson: false, styleId: RANGE, colourwayId: BLACK, garmentType: null } as unknown as Parameters<typeof customLineFactsOf>[0]
    expect(customLineFactsOf(line, [], new Set(), catalogue, mtm)).toMatchObject({ style: { code: 'TEAM-HOOD', sold: false }, colourway: { name: 'Black', active: true } })
    expect(customLineFactsOf({ ...line, colourwayId: OLD }, [], new Set(), catalogue, mtm)).toMatchObject({ colourway: { name: 'Old grey', active: false } })
  })
})

describe('PR-25: the wiring', () => {
  const src = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  it('every office write of a custom row passes its door; the catalogue reads our range from the rows it read (no other read), walled', () => {
    expect(src('./rows.ts')).toContain('checkCustomLine({ ...cells, kind }, facts.catalogue, facts.mtm, at, writer.door)')
    expect(src('./requests.ts').split('writer.door) // PR-25').length - 1).toBe(2)
    expect(src('./requests.ts')).toContain("checkCustomLine(next, catalogue, mtm, 'body', writer.door)")
    const read = src('./catalogue.ts')
    expect(read).toContain("row.brandPartyId === null && row.status !== 'ARCHIVED' && (row.companyId === null || row.companyId === input.companyId)")
    // the colours were walled before (never one made for another customer)
    expect(read.indexOf('row.colourways = row.colourways.filter((colourway) => colourway.brandPartyId === null || colourway.brandPartyId === input.partyId)')).toBeLessThan(read.indexOf('factoryRange: new Map('))
  })
  it('a refused row’s words name its reason (factory-domain invalidRowWords), never only "This row is not valid."', () => {
    const rows = src('./rows.ts')
    expect(rows).toContain('return refusedInvalid(asked.key, lineId, issues, writer.door)')
    expect(rows).not.toContain("refusal(asked.key, lineId, 'INVALID', issues)")
  })
})
