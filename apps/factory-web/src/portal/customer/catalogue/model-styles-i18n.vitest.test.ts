import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { draftGridLinesOf } from '../../../lib/lines-grid/draft/model'
import type { ModelStyle } from '../../../lib/order-lines/model'
import { kindsRecord } from '../neworder/design-data'
import { catalogueSchema, type StyleCard } from './api'
import { readModelStyles } from './model-styles'

/**
 * FR-7 (fix round 2026-12-21, R1 l.107 + found 4): the New order window's Product list said the base name of a product the Products page
 * says in Italian (model-styles.ts read `style.name`; the page reads `styleName(style, locale)`), and a row picked from it then said the
 * API's base name (the draft line's). Now the list says the reader's name and a picked row keeps the list's name; the office, whose list
 * holds the same base names as its lines, reads as before. Every name and number is made up.
 */

const card = (id: string, over: Partial<StyleCard> = {}): StyleCard => ({
  id,
  code: `RS-${id}`,
  name: 'Race suit one-piece',
  nameI18n: { it: 'Tuta intera da corsa', en: 'One-piece race suit' },
  productType: 'SUIT',
  season: null,
  ownLabel: true,
  colours: [{ id: `${id}-blk`, code: 'BLK', name: 'Nero' }],
  sizes: ['48', '50'],
  range: 'OWN_LABEL',
  ppe: { category: 'NOT_PPE', standard: null, class: null },
  ...over,
})
const READ = {
  styles: [card('a'), card('b', { name: 'Jacket base', nameI18n: null }), card('c', { name: 'Gloves base', nameI18n: { it: '   ' } })],
  count: 3,
  total: 3,
  facets: { categories: [], seasons: [], ppe: [], ownLabel: 3, openRange: 0 },
  currency: 'EUR',
  asOf: '2026-12-21T09:00:00.000Z',
  seesPrices: true,
}
/** The portal's GET /portal/catalogue, as the client answers it (its schema parses the body). */
const api = { get: async (_path: string, options: { schema: typeof catalogueSchema }) => options.schema.parse(READ) } as unknown as ApiClient
const namesIn = async (locale: 'it' | 'en') => (await readModelStyles(api, locale)).styles.map((style) => style.name)

describe('the portal’s Product list says each product’s name in the reader’s language (FR-7)', () => {
  it('Italian reader: the Italian name; English reader: the English one; none (or blank) in that language: the base name', async () => {
    expect(await namesIn('it')).toEqual(['Tuta intera da corsa', 'Jacket base', 'Gloves base'])
    expect(await namesIn('en')).toEqual(['One-piece race suit', 'Jacket base', 'Gloves base'])
  })
  it('everything else of the list is as before (id, code, own label, colours, sizes, kind)', async () => {
    const [first] = (await readModelStyles(api, 'it')).styles
    expect(first).toEqual({ id: 'a', code: 'RS-a', name: 'Tuta intera da corsa', ownLabel: true, colours: [{ id: 'a-blk', name: 'Nero' }], sizes: ['48', '50'], productType: 'SUIT' })
  })
})

describe('a picked row keeps the name it was picked by (R1 found 4)', () => {
  const request = kindsRecord().request
  const line = request.lines[0]!
  const only = { ...request, lines: [line], customLines: [] }
  const listed = (name: string): ModelStyle[] => [{ id: line.style.id, code: line.style.code, name, ownLabel: true }]

  it('the portal: the list’s name in the reader’s language, never the API’s base name of the line', () => {
    expect(line.style.name).not.toBe('Tuta intera da corsa')
    const [row] = draftGridLinesOf(only, listed('Tuta intera da corsa'), 'it')
    expect(row!.product).toMatchObject({ id: line.style.id, name: 'Tuta intera da corsa', code: line.style.code })
  })
  it('the office: its list says the base names of its lines, so its rows read as before; a product not in the list keeps the line’s name', () => {
    const [same] = draftGridLinesOf(only, listed(line.style.name), 'en')
    expect(same!.product!.name).toBe(line.style.name.trim() || line.style.code)
    const [unlisted] = draftGridLinesOf(only, [], 'en')
    expect(unlisted!.product!.name).toBe(line.style.name.trim() || line.style.code)
    const [blank] = draftGridLinesOf(only, listed('  '), 'en')
    expect(blank!.product!.name).toBe(line.style.name.trim() || line.style.code)
  })
})
