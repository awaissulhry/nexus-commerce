import { describe, expect, it } from 'vitest'
import { invalidRowWords } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { CustomerCatalogue } from '../portal-ordering/catalogue'
import { planRow, type WriteFacts } from './portal'

/**
 * FR-2 (fix round 2026-12-21, R1 PR-25 b): a new line the customer asks after Confirm that is not valid said only "This row is not
 * valid" — the order grid's rows name their first issue since PR-25 (../portal-ordering/rows.ts refusedInvalid). The ask's rows do the
 * same now: the product, its colour, its garment type in the portal's words, in both languages. Pure (planRow); every name and id is
 * made up. WRITTEN, NOT RUN (Owner rule: tests at the end).
 */
const OWN = '0194f0e2-1940-7000-8000-000000000011'
const RED = '0194f0e2-1940-7000-8000-000000000012'
const OTHER = '0194f0e2-1940-7000-8000-000000000014'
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

describe('FR-2 (PR-25 b) — an ask row that is not valid names its first issue, as the grid\'s rows do', () => {
  it('a product not in the catalogue: the portal\'s product words, in both languages', () => {
    const verdict = asked({ styleId: OTHER, size: '52', pieces: 2 })
    expect(verdict).toMatchObject({ ok: false, code: 'INVALID', issues: [{ path: 'body/rows/0/styleId' }] })
    expect((verdict as { words: unknown }).words).toEqual({
      it: 'Questo prodotto non è nel vostro catalogo: sceglietene uno dall’elenco, o scrivetelo con parole vostre.',
      en: 'This product is not in your catalogue: pick one from the list, or write it in your own words.',
    })
  })

  it('a colour that is not the product\'s: the colour words; a garment type not made to measure: the garment words', () => {
    const colour = asked({ styleId: OWN, colourwayId: OTHER, size: '52', pieces: 2 })
    expect(colour).toMatchObject({ ok: false, code: 'INVALID', words: invalidRowWords({ path: 'body/rows/0/colourwayId', message: '' }, 'portal') })
    expect((colour as { words: { en: string } }).words.en).toBe('This colour is not available for this product: pick another, or write the colour in words.')
    const garment = asked({ styleId: OWN, madeToMeasure: true, garmentType: 'Spacesuit (made up)' })
    expect(garment).toMatchObject({ ok: false, code: 'INVALID', issues: [{ path: 'body/rows/0/garmentType' }] })
    expect((garment as { words: { it: string } }).words.it).toBe('La fabbrica non fa questo tipo di capo: sceglietene uno dall’elenco.')
  })

  it('never the bare "not valid" words when the issue says more', () => {
    for (const verdict of [asked({ styleId: OTHER, size: '52', pieces: 2 }), asked({ styleId: OWN, colourwayId: OTHER, size: '52', pieces: 2 })]) {
      expect((verdict as { words: { en: string } }).words.en).not.toMatch(/^This row is not valid\.?$/)
    }
  })
})
